// 空明手札 · 聊天整理：透视键、主脑的破墙开关、清空重来、聊天分支。
import { btn, esc, icon } from '../parts.js';
import { confirmMeetDelete, meetRecords, removeMeetRecords } from './chat/meet-records.js';
import { showError, splitTime, wire } from './shared.js';

export async function togglePerspective(ctx, id) {
    const on = ctx.data.getContact(id)?.perspective !== true;
    try {
        await ctx.data.setPerspective(id, on);
        ctx.ui.toast(on ? '透视开了，下一次回信会带上心声' : '透视关了');
    } catch (error) { showError(ctx, error); }
}

const tokenText = n => (n >= 10000 ? `${(n / 10000).toFixed(1)} 万` : String(n)) + ' token';
/** 破墙按钮和它的说明。独立版没有酒馆，不出现。 */
export function wallKey(w) {
    if (!w?.supported) return '';
    const live = w.on && w.ready;
    const note = live ? `正在看《${esc(w.title || '这段故事')}》${w.floors} 楼 · 约 ${tokenText(w.tokens)}`
        : w.on ? '酒馆里没有打开的故事，先照常聊' : w.ready ? '和 TA 聊聊你正在玩的故事' : '先在酒馆里打开一段故事';
    return `${btn('wall', icon('wall', 16) + '<span>破墙模式</span>', 'lv-wallkey').replace('<button ', `<button aria-pressed="${w.on}" ${w.ready || w.on ? '' : 'disabled '}`)}<small role="status">${note}</small>`;
}
/** 主脑输入框下面那一条；聊天还空着时，按钮在欢迎页正中，这里不重复。 */
export function wallBar(ctx, welcome) {
    const w = ctx.data.brain?.wall?.();
    return w?.supported && !welcome ? `<div class="lv-wall" data-on="${w.on && w.ready}">${wallKey(w)}</div>` : '';
}
export async function toggleWall(ctx, done) {
    const { data, ui } = ctx;
    const w = data.brain.wall();
    const set = async on => {
        try { await data.brain.setWall(on); done(); if (!on) ui.toast('已关闭破墙，TA 不再看正文'); }
        catch (error) { showError(ctx, error); }
    };
    if (w.on || w.tokens <= 20000) return set(!w.on);
    ui.sheet(`<h2>把整段故事给主脑看？</h2><p class="lv-note">《${esc(w.title || '这段故事')}》共 ${w.floors} 楼，约 ${tokenText(w.tokens)}。开着的时候，每次回信都会从头带上，花的是手机那条线路的额度；模型装不下时会报错，换个上下文更长的就好。</p>
        <div class="lv-sheetactions">${btn('close', '先不了', 'lv-paperbtn')}${btn('wall-on', '破墙', 'lv-primary')}</div>`, {
        ariaLabel: '确认破墙', wire: (sheet, close) => wire(sheet, { 'wall-on': () => { close(); return set(true); } }),
    });
}

export function openClearChat(ctx, id) {
    const { data, ui } = ctx;
    const brain = id === 'brain';
    const records = meetRecords(ctx, id);
    ui.sheet(`<h2>清空聊天，重新开始</h2><p class="lv-note">当前分支的消息、草稿、聊天小结、约定和纪事都会清掉。${brain ? '主脑的提醒也会清掉。' : '联系人会保留。'}</p>
        <label class="lv-check"><input type="checkbox" name="keep" checked><span><b>先把现在的聊天存成一条分支</b><small>之后可以在「聊天分支」里切回来</small></span></label>
        ${records.length ? '<label class="lv-check"><input type="checkbox" name="offline" disabled><span><b>线下模式写的也删掉</b><small>连同酒馆里的原文一起删，无法撤销</small></span></label>' : ''}
        <label class="lv-check"><input type="checkbox" name="notebook"><span><b>${brain ? '小本本也清空' : '连你们的关系和小本本一起忘掉'}</b><small>${brain ? '资料里的关系会留着，信件和交换日记也会清掉' : '勾选后，信件和交换日记也会清掉'}</small></span></label>
        <div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}${btn('clear-go', '清空', 'lv-primary lv-life-danger')}</div>`, {
        ariaLabel: '清空聊天', wire: sheet => {
            const keep = sheet.querySelector('[name=keep]');
            const offline = sheet.querySelector('[name=offline]');
            keep.addEventListener('change', () => {
                if (!offline) return;
                offline.disabled = keep.checked;
                if (keep.checked) offline.checked = false;
            });
            wire(sheet, {
                'clear-go': async (_, button) => {
                    const options = { confirm: true, keep: keep.checked, notebook: sheet.querySelector('[name=notebook]').checked };
                    const clear = async () => {
                        await data.chatEdit.clear(id, options);
                        ui.closeSheet();
                        ui.navigate('chat/' + id);
                    };
                    if (!options.keep && offline?.checked) {
                        return confirmMeetDelete(ctx, {
                            count: records.length,
                            detail: '当前聊天也会清空。',
                            together: async () => {
                                const warnings = await removeMeetRecords(ctx, records.map(record => record.sessionId));
                                await clear();
                                ui.toast(warnings.join('；') || '聊天已清空');
                            },
                        });
                    }
                    button.disabled = true;
                    try { await clear(); ui.toast('聊天已清空'); }
                    catch (error) { showError(ctx, error); button.disabled = false; }
                },
            });
        },
    });
}

export async function branchFrom(ctx, id, msgId) {
    try {
        await ctx.data.chatEdit.branch(id, msgId);
        ctx.ui.navigate('chat/' + id);
        ctx.ui.toast('已从这句分出一条新的，原来的收在「聊天分支」里');
    } catch (error) { showError(ctx, error); }
}

export function openBranches(ctx, id) {
    const { data, ui } = ctx;
    const back = () => openBranches(ctx, id);
    const { name, list } = data.chatEdit.list(id);
    const when = at => { const { date, clock } = splitTime('', at); return `${date.replace(/ /g, '')} ${clock}`; };
    const rename = (branchId, old) => ui.sheet(`<form class="lv-richform"><h2>给这条起个名字</h2><label class="lv-field">名字<input name="name" maxlength="24" required value="${esc(old)}"></label>
        <div class="lv-sheetactions">${btn('back', '取消', 'lv-paperbtn')}<button type="submit" class="lv-btn lv-primary">保存</button></div></form>`, {
        ariaLabel: '分支改名', wire: sheet => wire(sheet, { back }, { submit: async e => {
            try { await data.chatEdit.rename(id, branchId, e.target.elements.name.value); back(); } catch (error) { showError(ctx, error); }
        } }),
    });
    ui.sheet(`<h2>聊天分支</h2><section class="lv-branch" data-now><small>正在聊</small><b>${esc(name)}</b><div>${btn('rename-now', '改名', 'lv-link')}</div></section>
        ${list.map((b, i) => `<section class="lv-branch"><small>${b.count} 条 · 存于 ${esc(when(b.savedAt))}</small><b>${esc(b.name)}</b>${b.last ? `<p>${esc(b.last)}</p>` : ''}
            <div>${btn('switch:' + i, '切到这条', 'lv-paperbtn')}${btn('rename:' + i, '改名', 'lv-link')}${btn('drop:' + i, '删除', 'lv-link')}</div></section>`).join('')
            || '<p class="lv-note">还没有别的分支。长按一条消息（电脑上点右键），选「从这里分支」，就能从那句重新聊。</p>'}
        ${btn('close', '完成', 'lv-primary')}`, {
        ariaLabel: '聊天分支', wire: sheet => wire(sheet, {
            'rename-now': () => rename('', name),
            rename: i => rename(list[i].id, list[i].name),
            switch: async (i, button) => {
                button.disabled = true;
                try { await data.chatEdit.switchTo(id, list[i].id); ui.closeSheet(); ui.navigate('chat/' + id); ui.toast(`已切到「${list[i].name}」`); }
                catch (error) { showError(ctx, error); button.disabled = false; }
            },
            drop: i => ui.sheet(`<h2>删除「${esc(list[i].name)}」？</h2><p class="lv-note">这条里的 ${list[i].count} 条聊天会一起删掉，无法恢复。</p>
                <div class="lv-sheetactions">${btn('back', '留着', 'lv-paperbtn')}${btn('drop-go', '删除', 'lv-primary lv-life-danger')}</div>`, {
                ariaLabel: '删除分支', wire: box => wire(box, { back, 'drop-go': async () => {
                    try { await data.chatEdit.remove(id, list[i].id, { confirm: true }); back(); } catch (error) { showError(ctx, error); }
                } }),
            }),
        }),
    });
}

/** 蓝图编号：一行入口 + 弹层。 */
export const accountRow = data => {
    const { id, owner } = data.account.get(), title = data.feats?.summary().title;
    return btn('account', `<span>蓝图编号</span><b>${id || '点开领取'}</b>${owner ? '<i>创造者</i>' : ''}${title ? `<i class="lv-idtitle">${esc(title)}</i>` : ''}${icon('right', 15)}`, 'lv-idrow', '蓝图编号');
};
export async function openAccount(ctx, done = () => {}) {
    const { data, ui } = ctx;
    let me;
    try { me = await data.account.ensure(); } catch (error) { return showError(ctx, error); }
    done();
    ui.sheet(`<h2>蓝图编号</h2><p class="lv-idcard" ${me.owner ? 'data-owner' : ''}><small>${me.owner ? '创造者' : 'Blueprint No.'}</small><b>${me.id}</b></p>
        <p class="lv-note">${me.owner ? '主脑认得你。' : '随机领到的，只存在你自己这里。'}</p>
        <details class="lv-idkey"><summary>${me.owner ? '收回这台设备上的钥匙' : '我有创造者钥匙'}</summary>
        ${me.owner ? btn('key-drop', '收回', 'lv-paperbtn') : `<form class="lv-inlineform"><input type="password" name="key" autocomplete="off" aria-label="创造者钥匙" placeholder="粘贴钥匙"><button class="lv-paperbtn">认领 000001</button></form>`}</details>
        ${btn('close', '完成', 'lv-primary')}`, {
        ariaLabel: '蓝图编号', wire: sheet => {
            const claim = async key => {
                try { await data.account.claim(key); await openAccount(ctx, done); ui.toast(key ? '欢迎回来，KKM' : '已换回随机编号'); } catch (error) { showError(ctx, error); }
            };
            wire(sheet, { 'key-drop': () => claim('') }, { submit: e => {
                const key = e.target.elements.key.value.trim();
                return key ? claim(key) : ui.toast('先粘贴钥匙');
            } });
        },
    });
}
