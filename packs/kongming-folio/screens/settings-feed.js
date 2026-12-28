// 空明手札 · 设置 / 动态、表情包与真实网页。
import { btn, esc } from '../parts.js';
import { feedLabel } from '../../../src/apps/feed-view.js';
import { appNameRows, editAppName } from './feed-names.js';
import { showError, sub, sw, wire } from './shared.js';

const segment = (label, act, rows, current) => `<div class="lv-npc-level" role="group" aria-label="${label}">${rows.map(([key, text]) => btn(`${act}:${key}`, text, current === key ? 'lv-primary lv-selected' : 'lv-paperbtn')).join('')}</div>`;

export function feedSettings(env) {
    const { ctx, v, local, saveSection } = env, { data, ui } = ctx;
    const { feed } = data.getSettings(), weibo = feedLabel(data, 'weibo'), moments = feedLabel(data, 'moments');
    const limit = (name, title, min, max) => `<label class="lv-field">${title}<select name="${name}">${name === 'every' ? '' : `<option value="" ${feed[name] == null ? 'selected' : ''}>不限</option>`}${Array.from({ length: max - min + 1 }, (_, i) => {
        const n = min + i;
        return `<option value="${n}" ${feed[name] === n ? 'selected' : ''}>${name === 'every' ? (n === 1 ? '每轮' : `每 ${n} 轮`) : `${n} 条`}</option>`;
    }).join('')}</select></label>`;
    const stPacks = v.stickers?.globalPacks ?? [];
    const stickerPackList = stPacks.map((p, idx) => {
        const orderBtns = `${idx > 0 ? btn(`st-up:${p.id}`, '↑', 'lv-paperbtn', '上移') : ''}${idx < stPacks.length - 1 ? btn(`st-down:${p.id}`, '↓', 'lv-paperbtn', '下移') : ''}`;
        const exportBtn = p.canExport ? btn(`st-export:${p.id}`, '导出', 'lv-paperbtn') : '';
        const removeBtn = p.canDelete ? btn(`st-remove:${p.id}`, '删除', 'lv-paperbtn') : '';
        return `<div class="lv-packrow"><div><b>${esc(p.name)}</b><small>${p.count} 个${p.builtin ? ' · 内置' : ' · 自装'}${p.enabled ? '' : ' · 已停用'}</small></div><div class="lv-options">${orderBtns}${btn(`st-toggle:${p.id}`, p.enabled ? '停用' : '启用', p.enabled ? 'lv-paperbtn' : 'lv-smallprimary')}${exportBtn}${removeBtn}</div></div>`;
    }).join('');

    const sr = v.search ?? { enabled: false, consent: false, used: 0, limit: 10, remaining: 10, notice: '', available: false };
    const searchOn = !!(sr.enabled && sr.consent);
    return {
        pages: {
            feed: { title: '动态', note: `${moments}和${weibo}多久更新、叫什么名字`, html: () => `<section class="lv-feed-settings">${sw('toggle-feed', '聊天时顺便刷新动态', '随回信一起更新，每次会多花一点 token；你刚发帖或评论时下一轮就会有人接', feed.enabled)}
                <div>${limit('every', '刷新频率', 1, 3)}${limit('maxPosts', '新帖上限', 0, 3)}${limit('maxComments', '评论上限', 0, 5)}</div>
                ${sw('toggle-alts', `角色会有${weibo}小号`, '角色会用小号发真心话，看不出是谁，可以猜', feed.alts)}
                <h4>路人多不多</h4><p>${esc(moments)}里也会出现熟人和路人发的内容。</p>${segment('路人多不多', 'feed-npc', [['few', '少'], ['normal', '适中'], ['many', '多']], feed.npcLevel ?? 'normal')}</section>`
                + (data.feed?.names && data.isEnabled() && data.feed.snapshot() ? sub('名字') + appNameRows(data) : '')
                + (local ? '' : sub('真实网页') + `<h4>${esc(weibo)}里放真热点</h4><p>手动刷新${esc(weibo)}时混进几条真实热榜，要先打开下面的「TA 会转真实网页」。「看情况」是和故事世界对不上就不放。</p>${segment(`${esc(weibo)}里放真热点`, 'feed-real', [['auto', '看情况'], ['always', '总是放'], ['never', '不放']], feed.realNews ?? 'auto')}`
                    + sw('toggle-read-links', '读我发的链接', '你把链接发给 TA 时，酒馆会打开那个网页，做成卡片，也让 TA 看到内容。关掉后 TA 只看得到网址', data.getSettings().share?.readLinks !== false)
                    + sw('toggle-search-consent', 'TA 会转真实网页', searchOn ? '已开启。好友会偶尔转知乎、豆瓣、贴吧等网站的真实内容给你，可在好友资料里单独关' : '打开后，酒馆会定时读取公开榜单，好友从中挑内容转给你。不开也能收到 AI 编的分享', searchOn)
                    + `<label class="lv-field">每天最多读几次 <output data-search-budget>${sr.limit} 次（今日已用 ${sr.used} 次 · 剩余 ${sr.remaining} 次）</output><input type="range" min="0" max="50" value="${sr.limit}" name="searchLimit" data-setting></label>`
                    + (!sr.available ? '<p class="lv-note">当前环境不能访问网页，只会收到 AI 编的分享。</p>' : '')) },
            stickers: { title: '表情包', note: '导入、排序、停用', html: () => btn('import-sticker-pack', '导入表情包', 'lv-paperbtn')
                + sw('toggle-same-name-random', '同名表情随机换图', '开启后每次发同名表情会随机挑一个画风；默认按包顺序取第一个', !!v.stickers?.sameNameRandom)
                + sw('toggle-sticker-nsfw', '显示 NSFW 分类表情', '关闭后不在列表和抽样里出现 NSFW 标签的表情', v.stickers?.includeNsfw !== false)
                + `<div class="lv-packlist">${stickerPackList}</div>` },
        },
        handlers: {
            'toggle-feed': () => saveSection({ feed: { enabled: !feed.enabled } }),
            'toggle-read-links': () => saveSection({ share: { readLinks: data.getSettings().share?.readLinks === false } }),
            'toggle-alts': () => saveSection({ feed: { alts: !feed.alts } }),
            'app-name': app => editAppName(ctx, app, () => ui.refresh()),
            'feed-npc': npcLevel => saveSection({ feed: { npcLevel } }),
            'feed-real': realNews => saveSection({ feed: { realNews } }),
            'toggle-search-consent': async () => {
                try {
                    if (searchOn) {
                        await data.consentRealSearch(false);
                        ui.toast('已关闭，TA 不再转真实网页');
                        ui.refresh();
                        return;
                    }
                    ui.sheet(
                        `<h2>让 TA 转真实网页给你？</h2>`
                        + `<p class="lv-note">${esc(sr.notice || '开启后，酒馆会定时读取知乎热榜、豆瓣小组、贴吧、虎扑等公开榜单，角色会挑几条转给你。聊天内容不会发出去。')}</p>`
                        + `<div class="lv-sheetactions">${btn('close', '暂不开启', 'lv-paperbtn')}${btn('consent-search-ok', '同意并开启', 'lv-primary')}</div>`,
                        {
                            ariaLabel: '真实网页说明',
                            wire: (s, close) => wire(s, {
                                'consent-search-ok': async () => {
                                    await data.consentRealSearch(true);
                                    close();
                                    ui.toast('已打开，TA 之后会转真实网页');
                                    ui.refresh();
                                },
                            }),
                        },
                    );
                } catch (e) { showError(ctx, e); }
            },
            'toggle-same-name-random': async () => {
                try { await data.updateSettings({ stickers: { sameNameRandom: !v.stickers?.sameNameRandom } }); ui.refresh(); }
                catch (e) { showError(ctx, e); }
            },
            'toggle-sticker-nsfw': async () => {
                try { await data.updateSettings({ stickers: { includeNsfw: !(v.stickers?.includeNsfw !== false) } }); ui.refresh(); }
                catch (e) { showError(ctx, e); }
            },
            'st-toggle': async pid => {
                try {
                    const disabled = new Set(v.stickers?.disabledPackIds ?? []);
                    if (disabled.has(pid)) disabled.delete(pid); else disabled.add(pid);
                    await data.setStickerPackOrder(stPacks.map(p => p.id), { disabled: [...disabled] });
                    ui.refresh();
                } catch (e) { showError(ctx, e); }
            },
            'st-up': async pid => {
                const ids = stPacks.map(p => p.id);
                const i = ids.indexOf(pid);
                if (i <= 0) return;
                [ids[i - 1], ids[i]] = [ids[i], ids[i - 1]];
                try { await data.setStickerPackOrder(ids, { disabled: v.stickers?.disabledPackIds }); ui.refresh(); }
                catch (e) { showError(ctx, e); }
            },
            'st-down': async pid => {
                const ids = stPacks.map(p => p.id);
                const i = ids.indexOf(pid);
                if (i < 0 || i >= ids.length - 1) return;
                [ids[i], ids[i + 1]] = [ids[i + 1], ids[i]];
                try { await data.setStickerPackOrder(ids, { disabled: v.stickers?.disabledPackIds }); ui.refresh(); }
                catch (e) { showError(ctx, e); }
            },
            'st-remove': async pid => {
                try { await data.removeStickerPack(pid); ui.toast('已删去自装表情包'); ui.refresh(); }
                catch (e) { showError(ctx, e); }
            },
            'st-export': pid => {
                try {
                    const bundle = data.exportStickerPack(pid);
                    ui.sheet(`<h2>导出表情包 JSON</h2><p class="lv-note">可用于备份或分享给其他手札用户导入。</p><textarea readonly rows="8" class="lv-textarea" data-export-sticker>${esc(JSON.stringify(bundle, null, 2))}</textarea><div class="lv-sheetactions">${btn('close', '关闭', 'lv-primary')}</div>`, { ariaLabel: '导出表情包' });
                } catch (e) { showError(ctx, e); }
            },
            'import-sticker-pack': () => {
                ui.sheet(
                    `<h2>导入表情包</h2>`
                    + `<p class="lv-note">粘贴 <code>blueprint-live-sticker-pack</code> 格式 JSON；支持站内本地图片路径、HTTPS 图片或 base64 位图。</p>`
                    + `<form class="lv-formstack" data-form="import-sticker-pack"><textarea name="bundle" rows="7" class="lv-textarea" placeholder='{"kind":"blueprint-live-sticker-pack","id":"my-pack","name":"我的表情","baseUrl":"","items":[{"name":"开心","file":"happy.gif","category":"日常"}]}'></textarea><div class="lv-sheetactions">${btn('close', '取消')}<button class="lv-primary">导入表情包</button></div></form>`,
                    {
                        ariaLabel: '导入表情包',
                        wire: (s, close) => wire(s, {}, {
                            submit: async e => {
                                const raw = String(e.target?.elements?.bundle?.value ?? '').trim();
                                if (!raw) { showError(ctx, '请先粘贴表情包 JSON'); return; }
                                let bundle;
                                try { bundle = JSON.parse(raw); } catch { showError(ctx, 'JSON 格式有误'); return; }
                                try {
                                    const installed = await data.importStickerPack(bundle);
                                    ui.toast(`已导入表情包：${installed.name}`);
                                    close();
                                    ui.refresh();
                                } catch (err) { showError(ctx, err); }
                            },
                        }),
                    },
                );
            },
        },
        input: { searchLimit: (value, find) => { find('[data-search-budget]', `${value} 次（今日已用 ${sr.used} 次 · 剩余 ${Math.max(0, Number(value) - sr.used)} 次）`); } },
        change: {
            ...Object.fromEntries(['every', 'maxPosts', 'maxComments'].map(name => [name, value => data.updateSettings({ feed: { [name]: name !== 'every' && value === '' ? null : Number(value) } })])),
            searchLimit: value => data.updateSettings({ share: { dailySearchLimit: Number(value) } }),
        },
    };
}
