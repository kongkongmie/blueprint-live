// 「自己写」的弹层：两格样式，边写边看，写错的行当场标出来。
import { cleanOwn, pickBubble, readShare, writeShare } from '../../../../src/apps/kit.js';
import { btn, esc } from '../../parts.js';
import { wire } from '../shared.js';
import { stage } from './picker.js';

const EXAMPLE = 'background: linear-gradient(#fff8e7, #f3e3c0);\ncolor: #4a3b28;\nborder: 1px dashed #b08d57;\nborder-radius: 14px 14px 14px 2px;';

export function openOwn(ctx, side, contact) {
    const { theme, ui } = ctx, prefs = theme.prefs;
    const text = { ...prefs.bubbleCss };
    const own = { ...ctx, theme: { ...theme, prefs: { ...prefs, bubbleMe: 'own', bubbleTa: 'own' } } };
    const supports = (prop, value) => globalThis.CSS?.supports?.(prop, value) ?? true;
    const sheet = ui.sheet(`<div class="lv-looks lv-ownlook"><h2>自己写气泡</h2>${stage(own, contact)}
        <div class="lv-looktabs" role="group" aria-label="写谁的">${[['me', '我的'], ['ta', 'TA 的']].map(([id, name]) => btn('side:' + id, name, 'lv-looktab')).join('')}</div>
        <div class="lv-ownedit"><ol aria-hidden="true"></ol><textarea name="own" rows="8" wrap="off" spellcheck="false" autocapitalize="off" autocomplete="off" aria-label="气泡样式" placeholder="${esc(EXAMPLE)}"></textarea></div>
        <div class="lv-ownbad" role="status"></div>
        <p class="lv-note">每行写一条「属性: 值」。<br>别人分享的整段可以直接贴进来。</p>
        <div class="lv-ownmore">${btn('copy', '复制分享', 'lv-paperbtn')}${btn('clear', '清空这一格', 'lv-paperbtn')}</div>
        <div class="lv-sheetactions">${btn('close', '取消')}${btn('save', '存好', 'lv-primary')}</div></div>`, { ariaLabel: '自己写气泡' });
    if (!sheet) return;
    const area = sheet.querySelector('textarea'), lines = sheet.querySelector('ol'), notes = sheet.querySelector('.lv-ownbad');
    const paint = () => {
        for (const [id, cls] of [['me', 'mine'], ['ta', 'theirs']]) {
            const { list } = cleanOwn(text[id], supports);
            for (const node of sheet.querySelectorAll(`.lv-lookstage .lv-${cls} .lv-skin`)) {
                node.style.cssText = '';
                for (const [prop, value] of list) node.style.setProperty(prop, value, 'important');
            }
        }
        const { bad } = cleanOwn(text[side], supports), wrong = n => bad.some(b => n >= b.from && n <= b.to);
        const total = Math.max(8, text[side].split('\n').length);
        lines.innerHTML = Array.from({ length: total }, (_, i) => `<li${wrong(i + 1) ? ' class="lv-bad"' : ''}>${i + 1}</li>`).join('');
        lines.scrollTop = area.scrollTop;
        notes.innerHTML = bad.slice(0, 6).map(b => `<p><b>第 ${b.from} 行</b>${esc(b.why)}</p>`).join('') + (bad.length > 6 ? `<p>另有 ${bad.length - 6} 处</p>` : '');
    };
    const show = id => {
        side = id;
        area.value = text[id];
        for (const tab of sheet.querySelectorAll('.lv-looktab')) {
            const on = tab.dataset.act === 'side:' + id;
            tab.classList.toggle('lv-selected', on);
            tab.setAttribute('aria-pressed', String(on));
        }
        paint();
    };
    area.addEventListener('scroll', () => { lines.scrollTop = area.scrollTop; });
    show(side);
    wire(sheet, {
        side: show,
        clear: () => { text[side] = ''; show(side); area.focus(); },
        copy: async () => {
            const share = writeShare(text);
            if (!share.includes('\n')) return ui.toast('还没写呢');
            try { await globalThis.navigator.clipboard.writeText(share); ui.toast('复制好了，贴给别人就能用'); }
            catch { area.value = text[side] = share; area.select(); ui.toast('这里不让自动复制，请手动复制选中的字'); }
        },
        save: async () => {
            const css = { me: cleanOwn(text.me, supports), ta: cleanOwn(text.ta, supports) }, dropped = css.me.bad.length + css.ta.bad.length;
            const next = { ...prefs, bubbleCss: { me: css.me.css, ta: css.ta.css } };
            for (const id of ['me', 'ta']) {
                const written = next.bubbleCss[id], was = prefs[id === 'me' ? 'bubbleMe' : 'bubbleTa'] === 'own';
                if (written && (id === side || written !== prefs.bubbleCss[id])) Object.assign(next, pickBubble(next, id, 'own'));
                else if (!written && was) Object.assign(next, pickBubble(next, id, 'soft'));
            }
            await theme.updateAppearance(Object.fromEntries(['bubble', 'bubbleMe', 'bubbleTa', 'bubbleCss'].map(k => [k, next[k]])));
            ui.closeSheet();
            if (dropped) ui.toast(`存好了，写错的 ${dropped} 处没收`);
        },
    }, {
        input: () => {
            const share = readShare(area.value);
            if (share) { Object.assign(text, share); show(share[side] || !share[side === 'me' ? 'ta' : 'me'] ? side : side === 'me' ? 'ta' : 'me'); return; }
            text[side] = area.value;
            paint();
        },
    });
}
