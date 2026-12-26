import { STYLES, guessSex, shownName } from '../../../src/apps/kit.js';
import { btn, esc, portrait } from '../parts.js';
import { wire } from './shared.js';

export function npcPicker(ctx, c, priority, back) {
    const { data, ui } = ctx;
    if (!ctx.isEnabled() || ctx.theme.prefs.onlineAssets === false || globalThis.navigator?.onLine === false) return ui.toast('请联网并在外观中开启在线美化素材');
    const state = data.npcFace(c.name, guessSex(c.personaCard));
    if (!state?.on) return ui.toast('正文头像已停用，仍可在资料卡上传本地头像');
    const face = style => portrait({ name: c.name, personaCard: c.personaCard }, '', '', style);
    const action = (act, label, selected) => btn(act, label, 'lv-choice' + (selected ? ' lv-selected' : ''));
    const styles = [['mix', '跟随主题'], ...STYLES];
    const selected = styles.find(([key]) => state.style === key);
    const sheet = ui.sheet(`<div class="lv-npc-picker"><div class="lv-face-title">${face('')}<div><h2>${esc(shownName(c))} · 默认头像</h2><p>${priority ? '自定义或角色卡头像优先' : '与当前正文聊天同步'}</p></div></div>
        <div class="lv-options">${action('reroll','换一张')}${action('sex:f','女',state.sex === 'f')}${action('sex:m','男',state.sex === 'm')}${action('hide',state.hidden ? '显示' : '隐藏')}${action('reset','还原')}</div>
        <h3>所有人的画风</h3><p>DiceBear · ${selected[2] ? selected[2] + ' · ' + selected[3] : '随正文主题自动选择'}</p>
        <div class="lv-style-grid">${styles.map(([key,label,author,license]) => btn('style:' + key,face(key) + label, key === state.style ? 'lv-selected' : '', [label,author,license].filter(Boolean).join(' · '))).join('')}</div>
        <div class="lv-sheetactions">${btn('return-card','返回资料卡','lv-primary')}</div></div>`, { ariaLabel: '默认头像与画风' });
    async function change(action, value) {
        const y = sheet.scrollTop;
        try {
            await data.changeNpc(c.name, state.chat, action, value);
            if (!sheet.isConnected) return;
            const next = npcPicker(ctx, c, priority, back);
            if (next) next.scrollTop = y;
        } catch (e) { ui.toast(e.message); }
    }
    wire(sheet, { 'return-card': back, ...Object.fromEntries(['style', 'sex', 'hide', 'reroll', 'reset'].map(k => [k, value => change(k, value)])) });
    return sheet;
}
