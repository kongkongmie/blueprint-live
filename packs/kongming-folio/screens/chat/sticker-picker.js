// 聊天里的表情面板：默认「全部」，分批往下加载；换包、换分类、搜索只换里面的内容，弹层不重开。
import { btn, esc, icon, sticker } from '../../parts.js';
import { openContactStickerPacksSheet } from '../contact-profile.js';
import { run, wire } from '../shared.js';
import { openWordSticker } from './word-sticker.js';

const ALL = ''; // 「全部」的包编号
const BATCH = 60;

/** 放进待发送，没选「攒几句」就接着发。sticker 是编号，或一张文字表情。 */
export async function sendSticker({ ctx, ctl, flow }, sticker) {
    const from = flow.place();
    const queued = await run(ctx, ctl.act('queueSticker', sticker));
    if (queued?.ok !== false) await flow.sendQueued(from);
    return queued;
}

export function openStickerPicker(page) {
    const { ctx, id, ui, data, refreshBody } = page;
    const packs = data.listStickerPacks?.(id)
        ?? [{ id: 'pack-art', name: '手绘表情', items: data.listStickers().map(n => ({ stickerId: `pack-art/${n}`, packId: 'pack-art', name: n, category: '手绘', src: '' })) }];
    const everything = packs.flatMap(p => p.items);
    let packId = ALL, cat = '全部', keyword = '', found = [], shown = 0;

    const scope = () => packId === ALL ? everything : packs.find(p => p.id === packId)?.items ?? [];
    const cats = () => ['全部', ...new Set(scope().map(it => it.category || '其他').filter(c => c !== '全部'))];
    const chip = (act, text, on) => btn(act, text, `lv-choice ${on ? 'lv-selected' : ''}`);
    const packRow = () => chip('st-pack:', `全部（${everything.length}）`, packId === ALL)
        + packs.map(p => chip(`st-pack:${p.id}`, `${esc(p.name)}（${p.items.length}）`, p.id === packId)).join('');
    const catRow = () => cats().map(c => chip(`st-cat:${c}`, esc(c), c === cat)).join('');
    const cell = it => btn(`pick-sticker:${it.stickerId}`, `${sticker(it)}<small>${esc(it.name)}</small>`, 'lv-paperbtn');
    const nextBatch = () => { const more = found.slice(shown, shown + BATCH); shown += more.length; return more.map(cell).join(''); };
    function filter() {
        const kw = keyword.trim().toLowerCase();
        found = scope().filter(it => (cat === '全部' || (it.category || '其他') === cat) && (!kw || `${it.name}${it.category}`.toLowerCase().includes(kw)));
        shown = 0;
        return found.length ? `<div class="lv-stickergrid">${nextBatch()}</div>` : '<p class="lv-note">这里没有匹配的表情。</p>';
    }

    ui.sheet(
        `<div class="lv-sheethead"><h2>表情</h2><span>${btn('word-sticker', '文字表情', 'lv-link')}${btn('manage-stickers', '管理此人表情包', 'lv-link')}</span></div>`
        + (packs.length
            ? `<div class="lv-options lv-stickerrow" data-pack-row>${packRow()}</div>
               <div class="lv-options lv-stickerrow" data-cat-row ${cats().length > 2 ? '' : 'hidden'}>${catRow()}</div>`
            : '<p class="lv-note">当前联系人未启用任何表情包，请点右上角管理启用。</p>')
        + `<label class="lv-search">${icon('search', 15)}<input type="search" data-sticker-search aria-label="搜索表情" placeholder="输入表情名字或分类"></label>`
        + `<div class="lv-stickerscroll" data-sticker-body>${filter()}</div>`,
        {
            ariaLabel: '表情',
            wire: (s, close) => {
                const body = s.querySelector('[data-sticker-body]');
                const repaint = () => { body.innerHTML = filter(); body.scrollTop = 0; };
                // 只改选中态，横向滑到哪儿就留在哪儿。
                const select = (row, act) => s.querySelectorAll(`${row} button`).forEach(b => b.classList.toggle('lv-selected', b.dataset.act === act));
                body.onscroll = () => {
                    if (shown < found.length && body.scrollTop + body.clientHeight >= body.scrollHeight - 240) body.querySelector('.lv-stickergrid').insertAdjacentHTML('beforeend', nextBatch());
                };
                wire(s, {
                    'st-pack': next => {
                        packId = next;
                        cat = '全部';
                        select('[data-pack-row]', 'st-pack:' + next);
                        const row = s.querySelector('[data-cat-row]');
                        row.innerHTML = catRow();
                        row.hidden = cats().length <= 2;
                        row.scrollLeft = 0;
                        repaint();
                    },
                    'st-cat': next => { cat = next; select('[data-cat-row]', 'st-cat:' + next); repaint(); },
                    'word-sticker': () => openWordSticker(page),
                    'manage-stickers': () => openContactStickerPacksSheet(ctx, id, {
                        onBack: () => openStickerPicker(page),
                        onUpdated: () => refreshBody(),
                    }),
                    'pick-sticker': async sid => {
                        close();
                        await sendSticker(page, sid);
                    },
                }, {
                    input: e => {
                        if (!e.target?.matches?.('[data-sticker-search]')) return;
                        keyword = e.target.value;
                        repaint();
                    },
                });
            },
        },
    );
}
