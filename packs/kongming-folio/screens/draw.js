// 空明手札 · 生图：设置页、画师串、单张照片的大图与重画、联系人的长相。
import { shownName } from '../../../src/apps/kit.js';
import { feedLabel } from '../../../src/apps/feed-view.js';
import { btn, esc, heading, icon } from '../parts.js';
import { dropBrokenThumbs, openSample, styleThumb } from './draw-sample.js';
import { saveImage, toPng } from './share-card/destinations.js';
import { showError, sub, sw, wire, withBusy } from './shared.js';

const option = (value, name, now) => `<option value="${esc(value)}" ${value === now ? 'selected' : ''}>${esc(name)}</option>`;
const SIZE_NAMES = { tall: '竖', wide: '横', square: '方' };
const NOTICE = '开着就会自动画。NovelAI 的接口文档写了每张图都该由人点一下再画，用不用自动由你决定。';

/** 点照片时的动作，挂进各页的 wire。 */
export const photoActions = ctx => ({ photo: arg => {
    const [place, contactId, desc] = arg.split(':').map(decodeURIComponent);
    return openPhoto(ctx, { place, contactId, desc });
} });

async function start(ctx, { desc, contactId, place }, rewrite = false) {
    try { await ctx.data.draw.make(desc, { contactId, place, rewrite }); return true; }
    catch (error) { showError(ctx, error); return false; }
}

export function openPhoto(ctx, photo) {
    const { data, ui } = ctx, { draw } = data, first = draw.of(photo.desc);
    if (!first.src && first.phase !== 'failed') return first.phase ? undefined : start(ctx, photo);
    let sheet, off;
    const paint = () => {
        const now = draw.of(photo.desc), kept = draw.detail(photo.desc), busy = !!now.phase && now.phase !== 'failed';
        const failed = now.phase === 'failed' ? `<p class="lv-warning" role="status">${esc(now.message)}</p>` : '';
        const versions = kept?.versions.length > 1 ? `<div class="lv-drawversions" role="group" aria-label="最近几版">${kept.versions.map((src, i) =>
            btn('version:' + i, `<img alt="第 ${i + 1} 版" src="${esc(src)}">`, src === kept.src ? 'lv-selected' : '', `换成第 ${i + 1} 版`)).join('')}</div>` : '';
        const actions = !now.on ? '' : busy ? `<p class="lv-note" role="status">${now.message ? `在排队，${esc(now.message)}` : '正在画，画好会自己换上'}</p>`
            : `<div class="lv-drawactions">${btn('again', icon('refresh', 16) + (kept ? '再画一张' : '再试一次'), 'lv-primary')}${kept ? btn('edit', icon('pen', 16) + '改画面', 'lv-paperbtn') : ''}</div>`;
        off?.();
        sheet = ui.sheet(`${now.src ? `<img class="lv-drawbig" alt="${esc(photo.desc)}" src="${esc(now.src)}">` : '<h2>这张没画成</h2>'}${failed}
            <p class="lv-drawdesc">${esc(photo.desc)}</p>${versions}${actions}
            ${now.src ? `<div class="lv-sc-photo-actions">${btn('save-photo', '存图', 'lv-paperbtn')}${btn('share-photo', '分享', 'lv-paperbtn lv-sc-open')}${kept?.sample ? btn('sample', kept.sample.set ? '去掉样图' : '设为样图', 'lv-paperbtn') : ''}</div>` : ''}
            <div class="lv-sheetactions">${kept && now.on ? btn('clear', '收回真图', 'lv-link') : ''}${btn('close', '关上', 'lv-link')}</div>`, {
            ariaLabel: '照片', onClose: () => off?.(), wire: (el, close) => wire(el, {
                'save-photo': (_, button) => sendPhoto(ctx, el, button, true),
                'share-photo': (_, button) => sendPhoto(ctx, el, button, false),
                sample: () => (kept.sample.set ? draw.styles.clearSample(kept.sample.id) : draw.useAsSample(photo.desc)).catch(error => showError(ctx, error)),
                again: () => start(ctx, photo),
                version: i => draw.use(photo.desc, kept.versions[Number(i)]).catch(error => showError(ctx, error)),
                edit: () => { off?.(); editPrompt(ctx, photo, kept); },
                clear: async () => { try { close(); await draw.clear(photo.desc); } catch (error) { showError(ctx, error); } },
            }),
        });
        off = data.on('draw:changed', () => { if (sheet?.isConnected) paint(); else off?.(); });
    };
    paint();
}

async function sendPhoto(ctx, sheet, button, download) {
    if (button.disabled) return;
    button.disabled = true;
    try {
        const img = sheet.querySelector('.lv-drawbig');
        await img.decode();
        if (!sheet.isConnected) return;
        const canvas = sheet.ownerDocument.createElement('canvas');
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        canvas.getContext('2d').drawImage(img, 0, 0);
        const blob = await toPng(canvas);
        if (sheet.isConnected) saveImage(ctx.ui, blob, { filename: '蓝图Live-照片.png', download });
    } catch (error) { showError(ctx, error); }
    finally { button.disabled = false; }
}

function editPrompt(ctx, photo, { prompt }) {
    const { data, ui } = ctx;
    ui.sheet(`<h2>改画面</h2><form class="lv-formstack">
        <label class="lv-field">画面（英文）<textarea name="scene" rows="6" required>${esc(prompt.scene)}</textarea></label>
        <label class="lv-field">人物（英文，一人一行，没有就空着）<textarea name="people" rows="3">${esc(prompt.people.join('\n'))}</textarea></label>
        <label class="lv-field">尺寸<select name="size">${Object.entries(SIZE_NAMES).map(([value, name]) => option(value, name, prompt.size)).join('')}</select></label>
        ${btn('rewrite', '让 AI 重写画面，再画一张', 'lv-paperbtn')}
        <div class="lv-sheetactions">${btn('back', '返回', 'lv-link')}<button class="lv-primary">照这样画</button></div></form>`, {
        ariaLabel: '改画面', wire: (el, close) => wire(el, {
            back: () => openPhoto(ctx, photo),
            rewrite: async () => { close(); await start(ctx, photo, true); },
        }, { submit: async event => {
            const f = new FormData(event.target);
            try {
                await data.draw.setPrompt(photo.desc, { scene: f.get('scene'), people: f.get('people').split('\n'), size: f.get('size') });
                close();
                await start(ctx, photo);
            } catch (error) { showError(ctx, error); }
        } }),
    });
}

/** 联系人的长相和专用画风。 */
export function openLooks(ctx, contactId, { onBack }) {
    const { data, ui } = ctx, contact = data.getContact(contactId), { styles } = data.draw.settings();
    ui.sheet(`<h2>${esc(shownName(contact))}的长相</h2><form class="lv-formstack">
        <p class="lv-note">画到 TA 时照着这里画。空着的话，第一次画到 TA 会从人设里整理一份。</p>
        <label class="lv-field">长相<textarea name="looks" rows="4" placeholder="adult man, short black hair, grey eyes">${esc(contact.looks ?? '')}</textarea></label>
        <label class="lv-field">画 TA 用哪套画风<select name="style">${option('', '跟着生图设置', contact.drawStyle ?? '')}${styles.map(style => option(style.id, style.name, contact.drawStyle)).join('')}</select></label>
        <div class="lv-sheetactions">${btn('back', '返回', 'lv-link')}<button class="lv-primary">保存</button></div></form>`, {
        ariaLabel: '长相与画风', wire: el => wire(el, { back: () => onBack() }, { submit: async event => {
            const f = new FormData(event.target);
            try { await data.draw.setContact(contactId, { looks: f.get('looks'), style: f.get('style') }); ui.toast('记下了'); onBack(); }
            catch (error) { showError(ctx, error); }
        } }),
    });
}

function editStyle(ctx, style = {}, done) {
    const { data, ui } = ctx, { draw } = data, own = !!style.id && !style.builtin;
    ui.sheet(`<h2>${own ? '改画师串' : '新画师串'}</h2><form class="lv-formstack">
        <label class="lv-field">名字<input name="name" maxlength="24" required value="${esc(own ? style.name : style.id ? style.name + ' 副本' : '')}"></label>
        <label class="lv-field">画师串与画质词<textarea name="positive" rows="6" required placeholder="artist:…, {画面}, very aesthetic">${esc(style.positive ?? '')}</textarea></label>
        <p class="lv-note">写上 {画面}，这张图的内容就放在那里；不写就接在最后。其余原样发送。</p>
        <label class="lv-field">不要出现的<textarea name="negative" rows="4">${esc(style.negative ?? '')}</textarea></label>
        <label class="lv-field">用哪代模型<select name="model">${option('', '跟着生图设置', style.model ?? '')}${draw.models.map(model => option(model.id, model.name, style.model)).join('')}</select></label>
        <div class="lv-drawnumbers"><label class="lv-field">贴合度<input type="number" name="scale" min="1" max="10" step="0.1" placeholder="5" value="${style.scale ?? ''}"></label>
        <label class="lv-field">柔化<input type="number" name="rescale" min="0" max="1" step="0.01" placeholder="0" value="${style.rescale ?? ''}"></label>
        <label class="lv-field">采样器<select name="sampler">${Object.entries(draw.samplers).map(([id, name]) => option(id, name, style.sampler ?? 'k_euler_ancestral')).join('')}</select></label>
        <label class="lv-field">噪声表<select name="scheduler">${Object.entries(draw.schedules).map(([id, name]) => option(id, name, style.scheduler ?? 'karras')).join('')}</select></label></div>
        <label class="lv-drawcheck"><input type="checkbox" name="variety" ${style.variety ? 'checked' : ''}><span>多样性（只对 V4.5 有用）</span></label>
        <div class="lv-sheetactions">${own ? btn('remove', '删掉', 'lv-link') : btn('close', '取消', 'lv-link')}<button class="lv-primary">保存</button></div></form>`, {
        ariaLabel: '画师串', wire: (el, close) => wire(el, {
            remove: async (_, button) => {
                if (!button.dataset.sure) { button.dataset.sure = '1'; button.textContent = '再点一次就删'; return; }
                try { await draw.styles.remove(style.id); close(); done(); } catch (error) { showError(ctx, error); }
            },
        }, { submit: async event => {
            try { await draw.styles.save({ ...Object.fromEntries(new FormData(event.target)), ...(own && { id: style.id }) }); close(); done(); }
            catch (error) { showError(ctx, error); }
        } }),
    });
}

function importSheet(ctx, done) {
    ctx.ui.sheet(`<h2>导入画师串</h2><p class="lv-note">这里导出的、喵喵文生图导出的（单个或整包）都行，可以一次选好几个文件。画质词和负面词档位会照喵喵的写法展开；步数和尺寸用免费的最高档。</p>
        <form class="lv-formstack"><label class="lv-primary lv-gallery-file">${icon('upload', 17)} 选文件<input type="file" name="files" accept=".json,application/json" multiple class="lv-filepick"></label>
        <label class="lv-field">或者把内容贴在这里<textarea name="json" rows="5"></textarea></label>
        <div class="lv-sheetactions">${btn('close', '取消', 'lv-link')}<button class="lv-paperbtn">导入贴的内容</button></div></form>`, {
        ariaLabel: '导入画师串', wire: (el, close) => {
            const take = async texts => {
                let count = 0;
                const bad = [], moved = [];
                for (const [name, read] of texts) {
                    try { const got = await ctx.data.draw.styles.import(await read()); count += got.count; bad.push(...got.bad); moved.push(...got.moved); }
                    catch (error) { bad.push(name ? `${name}（${error.message}）` : error.message); }
                }
                if (count) done();
                if (!bad.length && !moved.length) { close(); return ctx.ui.toast(`导入了 ${count} 套`); }
                ctx.ui.sheet(`<h2>${count ? `导入了 ${count} 套` : '没有导入'}</h2>${bad.length ? `<p class="lv-warning">没收：${esc(bad.join('、'))}</p>` : ''}${moved.length ? `<p class="lv-note">${esc(moved.join('、'))} 用的模型这里没有，改成跟着生图设置走。</p>` : ''}${btn('close', '知道了', 'lv-primary')}`, { ariaLabel: '导入结果', wire: sheet => wire(sheet, {}) });
            };
            wire(el, {}, {
                change: ({ target }) => target.name === 'files' && target.files.length && take([...target.files].map(file => [file.name, () => {
                    if (file.size > 20 * 1024 * 1024) throw new Error('文件太大');
                    return file.text();
                }])),
                submit: event => { const json = new FormData(event.target).get('json').trim(); return json ? take([['', () => json]]) : ctx.ui.toast('先选文件，或者把内容贴进来'); },
            });
        },
    });
}

function syncResult(ctx, { added, updated, kept, bad, moved, full }) {
    const done = [added && `新加 ${added} 套`, updated && `更新 ${updated} 套`].filter(Boolean).join('，') || '都是最新的';
    if (!kept.length && !bad.length && !moved.length && !full) return ctx.ui.toast(done);
    const list = names => esc(names.join('、'));
    ctx.ui.sheet(`<h2>${done}</h2>${kept.length ? `<p class="lv-note">这几套你在手机里改过，没有动：${list(kept)}。想换成喵喵那边的，先删掉再同步。</p>` : ''}
        ${bad.length ? `<p class="lv-warning">没有画师串，没收：${list(bad)}</p>` : ''}${moved.length ? `<p class="lv-note">${list(moved)} 用的模型这里没有，改成跟着生图设置走。</p>` : ''}
        ${full ? `<p class="lv-warning">存满了，还有 ${full} 套没放下。</p>` : ''}${btn('close', '知道了', 'lv-primary')}`, { ariaLabel: '同步结果', wire: sheet => wire(sheet, {}) });
}

export function drawScreen(el, ctx) {
    const { data, ui } = ctx, { draw } = data;
    let gone = false, key = null;
    ui.onLeave(() => { gone = true; });
    ui.onRefresh(event => { if (event === 'enabled:changed') ui.refresh(); }); // 别冲掉正在填的排队地址
    if (!draw?.available || !ctx.isEnabled()) {
        el.innerHTML = `${heading({ back: 'settings/images', title: '生图', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll"><p class="lv-note">先打开蓝图 Live 总开关。</p></div>`;
        return wire(el, {});
    }
    const paint = () => {
        if (gone) return;
        const s = draw.settings(), top = el.querySelector('.lv-folio')?.scrollTop ?? 0;
        const ready = key && (key.device || key.tavern);
        const state = !key ? '正在看有没有填过 key…' : key.device ? '这台设备记着 key，直接连 NovelAI。' : key.tavern ? '酒馆里已经有 NovelAI 的 key，由酒馆代发，不用再填。' : '还没有 key。';
        const picks = now => s.styles.map(style => option(style.id, style.name, now)).join('');
        el.innerHTML = `${heading({ back: 'settings/images', title: '生图', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll lv-drawpage">`
            + sw('enabled', '把照片画出来', s.enabled ? 'TA 发来照片、明信片，就用 NovelAI 画出来' : '关着时不连 NovelAI', s.enabled)
            + (s.enabled ? `<p class="lv-note">${NOTICE}</p>` : '')
            + sub('NovelAI 的 key') + `<p class="${ready || !key ? 'lv-note' : 'lv-warning'}" role="status">${state}</p>${btn('go:settings/lines/draw', '去接口页改', 'lv-paperbtn')}`
            + (draw.relay && key?.device && key.tavern ? sw('relay', '让酒馆代发', '浏览器连不上 NovelAI 时打开，走酒馆的网络', s.relay) : '')
            + (s.enabled ? sub('怎么画')
                + `<label class="lv-field">模型<select name="model">${draw.models.map(model => option(model.id, model.name, s.model)).join('')}</select></label>
                <label class="lv-field">没有人的照片<select name="scene">${picks(s.scene)}</select></label>
                <label class="lv-field">有人的照片<select name="people">${picks(s.people)}</select></label>`
                + sw('feed', '动态的配图也画', `${feedLabel(ctx.data, 'moments')}和${feedLabel(ctx.data, 'weibo')}新刷出来的图`, s.feed)
                + `<p class="lv-note">今天画了 ${s.usedToday} 张。</p><label class="lv-field">每日张数上限（留空不限）<input type="number" name="daily" min="1" max="200" value="${s.daily ?? ''}"></label>
                <p class="lv-note">一张一张画，中间歇两三秒。Opus 会员画这个尺寸不扣点，其他会员每张大约二十点。</p>`
                + sw('cloudQueue', '和别人轮流画', '几个人合用一把 key，或者喵喵文生图也在画时打开', s.cloudQueue)
                + (s.cloudQueue ? `<label class="lv-field">排队地址（空着用下面这个）<input name="queueUrl" inputmode="url" autocomplete="off" spellcheck="false" value="${esc(s.queueUrl)}" placeholder="${esc(draw.queue.address())}"></label>
                <p class="lv-note">和喵喵文生图排同一条队。合用的人都要打开，地址也要一样。排队服务只收到 key 的指纹，收不到 key、画面和图片。</p>${btn('check-queue', '试试连不连得上', 'lv-paperbtn')}` : '')
                + sub('画师串', btn('new-style', icon('add', 14) + '新建', 'lv-link'))
                + `<div class="lv-drawstyles">${s.styles.map(style => `<div>${styleThumb(style)}${btn('style:' + style.id, `<span><b>${esc(style.name)}</b><small>${esc(style.builtin ? style.note : style.positive)}</small></span><i>${style.builtin ? '复制来改' : '改'}</i>`)}</div>`).join('')}</div>
                <div class="lv-options">${draw.styles.miaoCount() ? btn('sync-miao', '同步喵喵文生图', 'lv-paperbtn') : ''}${btn('import', '导入', 'lv-paperbtn')}${s.styles.some(style => !style.builtin) ? btn('export', '复制导出内容', 'lv-paperbtn') : ''}</div>` : '')
            + '</div>';
        el.querySelector('.lv-folio').scrollTop = top;
        dropBrokenThumbs(el);
    };
    const load = () => draw.key.status().then(now => { key = now; paint(); }).catch(() => { key = { device: false, tavern: false }; paint(); });
    const set = async patch => { try { await draw.update(patch); } catch (error) { showError(ctx, error); } paint(); };
    paint();
    void load();
    wire(el, {
        enabled: () => set({ enabled: !draw.settings().enabled }),
        relay: () => set({ relay: !draw.settings().relay }),
        feed: () => set({ feed: !draw.settings().feed }),
        cloudQueue: () => set({ cloudQueue: !draw.settings().cloudQueue }),
        'check-queue': async () => {
            try { await withBusy(ctx, '正在找排队服务…', () => draw.queue.check()); ui.toast('连得上，可以排队'); }
            catch (error) { showError(ctx, error); }
        },
        'sync-miao': async () => {
            try { const got = await draw.styles.syncMiao(); paint(); syncResult(ctx, got); }
            catch (error) { showError(ctx, error); }
        },
        'new-style': () => editStyle(ctx, {}, paint),
        sample: id => openSample(ctx, draw.settings().styles.find(style => style.id === id), paint),
        style: id => editStyle(ctx, draw.settings().styles.find(style => style.id === id), paint),
        import: () => importSheet(ctx, paint),
        export: async () => {
            const json = draw.styles.export();
            try { await el.ownerDocument.defaultView.navigator.clipboard.writeText(json); ui.toast('已复制'); }
            catch { ui.sheet(`<h2>导出画师串</h2><textarea class="lv-textarea" rows="9" readonly>${esc(json)}</textarea>${btn('close', '关上', 'lv-primary')}`, { ariaLabel: '导出画师串', wire: sheet => wire(sheet, {}) }); }
        },
    }, {
        change: ({ target }) => {
            if (['model', 'scene', 'people'].includes(target.name)) return set({ [target.name]: target.value });
            if (target.name === 'queueUrl') return set({ queueUrl: target.value.trim() });
            if (target.name === 'daily') return set({ daily: target.value === '' ? null : Number(target.value) });
        },
    });
}
