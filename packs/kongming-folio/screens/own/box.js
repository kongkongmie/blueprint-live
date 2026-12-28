// 状态和拍一拍：替 TA 写一句、清掉，或者不让 TA 自己改。资料页、头像盒、主脑资料和我的信息共用。
import { shownName } from '../../../../src/apps/kit.js';
import { btn, esc } from '../../parts.js';
import { sheetLeaf } from '../sheet-leaf.js';
import { showError, sw, wire } from '../shared.js';

const ITEMS = {
    mood: { title: '状态', auto: '让 TA 自己改状态', max: 24, hint: '熬夜中，勿扰' },
    pat: { title: '拍一拍', auto: '让 TA 自己改拍一拍', max: 62, hint: '的脑袋，掉出一大捧金币' },
};

/** 开关一行；放在「让 TA 自己换头像」旁边。toggle 返回新的开关状态。 */
export function ownSwitches({ data }, id, keys = Object.keys(ITEMS)) {
    const now = data.own.inspect(id);
    return keys.map(key => sw('own-auto:' + key, ITEMS[key].auto, '', now[key].auto, now.readOnly)).join('');
}
export async function toggleOwn(ctx, id, key, button) {
    const { target, [key]: { auto } } = ctx.data.own.inspect(id);
    try {
        await ctx.data.own.change(id, target, key, { auto: !auto });
        button?.setAttribute('aria-pressed', String(!auto));
    } catch (error) { showError(ctx, error); }
}

export function openOwn(ctx, id, key, { parent = null, onDone } = {}) {
    const { data } = ctx, item = ITEMS[key], now = data.own.inspect(id), { text } = now[key];
    const leaf = sheetLeaf(ctx, parent, item.title);
    if (!leaf) return;
    const { root, sheet, leave } = leaf;
    const close = () => { leave(); onDone?.(); };
    root.innerHTML = `<header><h2>${item.title}</h2>${btn('return-box', '返回', 'lv-link')}</header>
        <label class="lv-field">${id === 'me' ? '我的' : 'TA 的'}${item.title}<input name="own" maxlength="${item.max}" value="${esc(text)}" placeholder="${item.hint}" ${now.readOnly ? 'disabled' : ''}></label>
        ${key === 'pat' ? '<p class="lv-event" data-sample></p><p class="lv-note">最多三个，用 | 隔开，拍到时随机出一个。</p>' : ''}
        ${id === 'me' ? '' : ownSwitches(ctx, id, [key])}
        ${now.readOnly ? '' : `<div class="lv-sheetactions">${text ? btn('own-clear', '清掉', 'lv-paperbtn') : ''}${btn('own-save', '保存', 'lv-primary')}</div>`}`;
    const save = async value => {
        try { await data.own.change(id, now.target, key, { text: value }); close(); }
        catch (error) { showError(ctx, error); }
    };
    const input = root.querySelector('input');
    const sample = root.querySelector('[data-sample]'), name = id === 'me' ? '' : shownName(data.getContact(id)) || 'TA';
    const paint = () => {
        if (!sample) return;
        const all = input.value.split(/[｜|]/).map(part => part.trim()).filter(Boolean).slice(0, 3);
        sample.innerHTML = (all.length ? all : ['']).map(part => esc((id === 'me' ? 'TA 拍了拍你' : `你拍了拍${part ? `「${name}」` : name}`) + part)).join('<br>');
    };
    paint();
    wire(root, {
        'return-box': close, 'own-clear': () => save(''), 'own-save': () => save(input.value),
        'own-auto': (which, button) => toggleOwn(ctx, id, which, button),
    }, { input: paint });
    input.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); void save(input.value); } };
    sheet.scrollTop = 0;
}
