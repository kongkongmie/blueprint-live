// 果农：和主脑同住一部手机。这里画入口行、资料页，和主脑资料里那一行（移走后从那儿请回来）。
import { avatarBox } from './avatar/box.js';
import { btn, esc, icon, portrait } from '../parts.js';
import { openNotebook } from './notebook.js';
import { openOwn } from './own/box.js';
import { openBrain, readAvatarFile, showError, wire } from './shared.js';

const text = (title, desc) => `<span class="lv-bp-text"><b>${title}</b><small>${desc}</small></span>`;
const row = (act, title) => btn(act, `<b>${title}</b>${icon('right', 16)}`, 'lv-bp-own');

/** 主脑资料「朋友」一栏。 */
export function farmerCard(ctx) {
    const p = ctx.data.brain.farmer?.get();
    if (!p) return '';
    return `<h3>朋友</h3><div class="lv-bp-card" data-farmer><div class="lv-bp-row">${portrait(p)}${text(esc(p.name), p.here ? '来自 PARADISE 的同行，和主脑互相串门' : '现在不在这部手机里')}
        ${btn(p.here ? 'farmer-chat' : 'farmer-back', p.here ? '去聊聊' : '请回来', 'lv-bp-line')}</div></div>`;
}

export const farmerCardHandlers = (ctx, sheet) => ({
    'farmer-chat': () => { ctx.ui.closeSheet(); return openBrain(ctx, 'list', 'farmer'); },
    'farmer-back': async (_, b) => {
        b.disabled = true;
        try {
            const p = await ctx.data.brain.farmer.invite();
            const card = sheet.querySelector('[data-farmer]');
            if (card) card.outerHTML = farmerCard(ctx).replace('<h3>朋友</h3>', '');
            ctx.ui.toast(`${p.name}回来了`);
        } catch (error) { showError(ctx, error); b.disabled = false; }
    },
});

export function farmerProfile(ctx) {
    const { data, ui } = ctx, { farmer } = data.brain, p = farmer.get();
    if (!p.here || !ctx.isEnabled()) return;
    const again = () => farmerProfile(ctx);
    const face = () => portrait(p);
    const sheet = ui.sheet(`<div class="lv-brain lv-bp">
        <header><div><h2>${esc(p.name)}的资料</h2></div>${btn('close', '取消', 'lv-link')}${btn('save-farmer', '保存', 'lv-primary')}</header>
        <div role="tabpanel" aria-label="果农资料">
        <div class="lv-bp-card lv-bp-id">${btn(data.avatarBox ? 'faces' : 'face', `<span data-face>${face()}</span><i>${icon('image', 14)}</i>`, '', '更换头像')}<input type="file" accept="image/png,image/jpeg,image/webp,image/gif" hidden>
        <div><label>名字<span><input name="name" maxlength="40" value="${esc(p.name)}">${icon('edit', 17)}</span></label>
        <p>${btn('face', '更换头像', 'lv-link')}${btn('reset-face', '恢复头像', 'lv-link')}</p></div></div>
        <h3>人设与口吻</h3>
        <label>TA 是谁<textarea rows="9" name="persona">${esc(p.persona)}</textarea></label>
        <p class="lv-bp-hint">清空后保存，就恢复原来的人设。</p>
        <label>怎么说话<textarea rows="2" name="voice" placeholder="比如，句子短，爱用省略号">${esc(p.voice)}</textarea></label>
        <h3>你们之间</h3>
        <div class="lv-bp-card">${data.getNotebook ? row('book', '关系和小本本') : ''}${data.own ? row('own:mood', '状态') + row('own:pat', '拍一拍') : ''}</div>
        <h3>移走</h3>
        <p class="lv-bp-hint">移走后，TA 不再出现在消息和动态里。聊天和设定都留着，去主脑资料能请回来。</p>
        ${btn('farmer-away', `${icon('bin', 18)}<span>移走${esc(p.name)}</span>`, 'lv-bp-danger')}
        </div></div>`, { ariaLabel: '果农资料' });
    if (!sheet) return;
    const find = selector => sheet.querySelector(selector);
    const setFace = src => { p.avatar = src; find('[data-face]').innerHTML = face(); };
    wire(sheet, {
        faces: () => avatarBox(ctx, 'farmer', sheet, setFace),
        face: () => find('[type=file]').click(),
        'reset-face': () => setFace(''),
        own: key => openOwn(ctx, 'farmer', key, { parent: sheet }),
        book: () => openNotebook(ctx, 'farmer', 'relation', again),
        'save-farmer': async (_, b) => {
            const name = find('[name=name]');
            if (!name.value.trim()) { name.focus(); return ui.toast('请写下名字'); }
            b.disabled = true;
            try {
                await farmer.update({ name: name.value, avatar: p.avatar, persona: find('[name=persona]').value, voice: find('[name=voice]').value });
                if (sheet.isConnected) { ui.closeSheet(); ui.toast('资料已保存'); }
            } catch (error) { showError(ctx, error); b.disabled = false; }
        },
        // 能请回来，不用再确认一遍
        'farmer-away': async (_, b) => {
            b.disabled = true;
            try { await farmer.remove(); ui.closeSheet(); ui.navigate('chat/brain'); ui.toast(`${p.name}先走了，去主脑资料能请回来`); }
            catch (error) { showError(ctx, error); b.disabled = false; }
        },
    }, {
        change: async e => {
            if (!e.target.files?.length) return;
            find('[data-act=save-farmer]').disabled = true;
            try { setFace(await readAvatarFile(e.target.files[0])); }
            catch (error) { showError(ctx, error); }
            finally { e.target.value = ''; find('[data-act=save-farmer]').disabled = false; }
        },
    });
}
