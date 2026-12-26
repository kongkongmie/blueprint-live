import { btn, esc, icon, sticker } from '../../parts.js';
import { openLocationPanel } from '../location-panel.js';
import { imageFields, imageGuide, previewPhoto, wireCamera } from '../image-panel.js';
import { openContactStickerPacksSheet } from '../contact-profile.js';
import { run, showError, wire } from '../shared.js';

const tools = { stickers: '表情', image: '图片', voice: '语音', transfer: '转账', redpacket: '红包', location: '位置', link: '链接', share: '分享卡片' };
export const panel = Object.entries(tools).map(([key, title]) =>
    btn(key === 'stickers' ? key : 'rich:' + key, icon(key === 'stickers' ? 'smile' : key, 23) + title, 'lv-tool')).join('');

export function openRichForm(ctx, id, kind, guided = false, batch = false) {
    if (kind === 'location') return openLocationPanel(ctx, id);
    if (kind === 'image' && !guided && imageGuide(ctx, () => openRichForm(ctx, id, kind, true, batch))) return;
    const field = (name, title, attrs = '') => `<label class="lv-field">${title}<input name="${name}" autocomplete="off" ${attrs}></label>`;
    const area = (name, title) => `<label class="lv-field">${title}<textarea name="${name}" rows="3" required></textarea></label>`;
    const amount = field('amount', '金额', 'inputmode="decimal" required');
    const forms = {
        image: kind === 'image' ? imageFields(ctx.data.imageDelivery()) : '',
        voice: area('text', '语音内容') + field('seconds', '秒数（留空按字数估算）', 'inputmode="numeric"'),
        transfer: amount + field('note', '备注', 'required'),
        redpacket: amount + field('note', '备注', 'required'),
        link: field('url', '网址（与标题至少填一项）', 'inputmode="url"') + field('title', '标题') + field('desc', '一句描述'),
        share: '<label class="lv-field">应用<select name="app"><option>小红书</option><option>微博</option><option>外卖</option><option>自定义</option></select></label>'
            + '<div data-custom hidden>' + field('custom', '应用名', 'maxlength="20"') + '</div>' + field('title', '标题', 'required') + area('body', '正文'),
    };
    const hint = ['transfer', 'redpacket'].includes(kind) ? '<p class="lv-note">仅作聊天记录，不影响钱包和正文余额。</p>' : '';
    ctx.ui.sheet(`<form class="lv-richform"><h2>${tools[kind]}</h2>${hint}${forms[kind]}<div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}<button type="submit" class="lv-btn lv-primary">${batch ? '加入待发送' : '发送'}</button></div></form>`, {
        ariaLabel: tools[kind],
        wire: (sheet, close) => {
            const form = sheet.querySelector('form');
            const submit = form.querySelector('[type=submit]');
            if (kind === 'image') wireCamera(form, form.elements.file);
            form.onchange = () => {
                if (kind === 'image') previewPhoto(form);
                if (kind === 'share') form.querySelector('[data-custom]').hidden = form.elements.app.value !== '自定义';
            };
            form.onkeydown = e => {
                if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.target.tagName === 'TEXTAREA') {
                    e.preventDefault();
                    form.requestSubmit();
                }
            };
            form.onsubmit = async e => {
                e.preventDefault();
                if (submit.disabled) return;
                const fields = Object.fromEntries(new FormData(form));
                if (fields.app === '自定义') fields.app = fields.custom;
                if (!fields.file?.size) delete fields.file;
                if (kind === 'image' && !fields.file && !fields.desc.trim()) return ctx.ui.toast('请选择图片或写一句描述');
                submit.disabled = true;
                try {
                    const draft = await ctx.data.queueDraft(id, { kind, ...fields });
                    if (sheet.isConnected) close();
                    if (fields.file && !draft.src) ctx.ui.toast('图片没传上去，先用文字描述代替');
                } catch (error) {
                    submit.disabled = false;
                    showError(ctx, error);
                }
            };
        },
    });
}

export function openStickerPicker(page) {
    const { ctx, id, ui, data, ctl, refreshBody, flow } = page;
        const fallbackPacks = [{ id: 'pack-art', name: '手绘表情', items: data.listStickers().map(n => ({ stickerId: `pack-art/${n}`, packId: 'pack-art', name: n, category: '手绘', src: '' })) }];
        let activePackId = (data.listStickerPacks?.(id) ?? fallbackPacks)[0]?.id ?? '';
        let activeCat = '全部';
        let keyword = '';

        const renderGridBody = (allItems, cats) => {
            const kw = keyword.trim().toLowerCase();
            const catNow = cats.includes(activeCat) ? activeCat : '全部';
            const filtered = allItems.filter(it =>
                (catNow === '全部' || (it.category || '其他') === catNow)
                && (!kw || `${it.name}${it.category}`.toLowerCase().includes(kw)));
            const capped = !kw && catNow === '全部' && filtered.length > 60;
            const shown = capped ? filtered.slice(0, 60) : filtered;
            return shown.length
                ? `<div class="lv-stickergrid">${shown.map(it => btn(`pick-sticker:${it.stickerId}`, `${sticker(it)}<small>${esc(it.name)}</small>`, 'lv-paperbtn')).join('')}</div>${capped ? `<p class="lv-note">当前共 ${filtered.length} 个表情，先展示前 60 个，可点分类或搜索定位。</p>` : ''}`
                : '<p class="lv-note">这个分类下没有匹配的表情。</p>';
        };

        const paintPicker = () => {
            const curPacks = data.listStickerPacks?.(id) ?? fallbackPacks;
            const curPack = curPacks.find(p => p.id === activePackId) ?? curPacks[0] ?? null;
            if (curPack) activePackId = curPack.id;
            const allItems = curPack?.items ?? [];
            const cats = ['全部', ...new Set(allItems.map(it => it.category || '其他'))];
            if (!cats.includes(activeCat)) activeCat = '全部';

            const packTabs = curPacks.length
                ? `<div class="lv-options">${curPacks.map(p => btn(`st-pack:${p.id}`, `${esc(p.name)}（${p.items.length}）`, `lv-choice ${p.id === activePackId ? 'lv-selected' : ''}`)).join('')}</div>`
                : '<p class="lv-note">当前联系人未启用任何表情包，请点右上角管理启用。</p>';
            const catTabs = cats.length > 2
                ? `<div class="lv-options">${cats.map(c => btn(`st-cat:${c}`, esc(c), `lv-choice ${c === activeCat ? 'lv-selected' : ''}`)).join('')}</div>`
                : '';

            ui.sheet(
                `<div class="lv-sheethead"><h2>表情</h2>${btn('manage-stickers', '管理此人表情包', 'lv-link')}</div>`
                + packTabs
                + catTabs
                + `<label class="lv-search">${icon('search', 15)}<input type="search" data-sticker-search value="${esc(keyword)}" aria-label="搜索表情" placeholder="输入表情名字或分类"></label>`
                + `<div class="lv-stickerscroll" data-sticker-body>${renderGridBody(allItems, cats)}</div>`,
                {
                    ariaLabel: '表情',
                    wire: (s, close) => wire(s, {
                        'st-pack': pid => { activePackId = pid; activeCat = '全部'; paintPicker(); },
                        'st-cat': cat => { activeCat = cat; paintPicker(); },
                        'manage-stickers': () => openContactStickerPacksSheet(ctx, id, {
                            onBack: () => openStickerPicker(page),
                            onUpdated: () => refreshBody(),
                        }),
                        'pick-sticker': async sid => {
                            close();
                            const from = flow.place();
                            if ((await run(ctx, ctl.act('queueSticker', sid)))?.ok !== false) await flow.sendQueued(from);
                        },
                    }, {
                        input: e => {
                            if (!e.target?.matches?.('[data-sticker-search]')) return;
                            keyword = e.target.value;
                            const bodyBox = s.querySelector('[data-sticker-body]');
                            if (bodyBox && 'tagName' in bodyBox) bodyBox.innerHTML = renderGridBody(allItems, cats);
                            else paintPicker();
                        },
                    }),
                },
            );
        };
        paintPicker();
}
