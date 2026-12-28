import { btn, esc, icon } from '../parts.js';
import { showError, wire } from './shared.js';

const label = net => net?.name || (net?.id ? '未命名关系网' : '未归网');
const note = text => '<p class="lv-note">' + esc(text) + '</p>';
const action = (id, text) => btn(id, text, 'lv-paperbtn');
const primary = (id, text) => btn(id, text, 'lv-primary');
const heading = (title, hint) => '<h2>' + esc(title) + '</h2>' + note(hint);
const end = (buttons) => '<div class="lv-sheetactions">' + buttons + '</div>';

function setup(ctx, onClose) {
    const { ui, data } = ctx;
    const sheet = ui.sheet('', { ariaLabel: '关系网管理', onClose });
    if (!sheet) return null;
    const nets = () => data.listNets();
    const read = id => nets().find(net => net.id === id);
    const contact = id => data.getContact(id);
    let busy = false;
    function bind(html, handlers) {
        sheet.innerHTML = '<i class="lv-handle"></i>' + html;
        wire(sheet, {
            ...handlers,
            close: () => ui.closeSheet(),
        });
        sheet.scrollTop = 0;
    }
    const write = fn => async (...args) => {
        if (busy) return;
        busy = true;
        try { await fn(...args); } catch (e) { showError(ctx, e); }
        finally { busy = false; }
    };
    return { sheet, data, nets, read, contact, bind, write };
}

/** 用户确认并网之前展示冲突，选项与并网在同一次存盘生效。缺省保留双方。 */
function conflictsHtml(conflicts) {
    return conflicts.length ? '<h3>资料冲突 · 选择保留的说法</h3>' + conflicts.map((c, i) =>
        '<section class="lv-pref"><h3>' + esc(c.title) + '</h3>'
        + '<p>' + esc(c.mine) + '</p>' + note('当前网')
        + '<p>' + esc(c.theirs) + '</p>' + note('移入网')
        + '<label class="lv-field">采用<select name="conflict-' + i + '"><option value="">两份都留</option><option value="mine">仅当前网</option><option value="theirs">仅移入网</option></select></label></section>').join('') : note('没有冲突。合并资料时保留两个关系网中不同的内容。');
}
function choicesOf(sheet, conflicts) {
    return Object.fromEntries(conflicts.map((c, i) => [c.id, sheet.querySelector('[name="conflict-' + i + '"]')?.value || '']));
}

export function openNetworks(ctx, { onClose, initialNetId = '', rows = [] } = {}) {
    const env = setup(ctx, onClose);
    if (!env) return false;
    const { data, nets, contact, read, bind, write, sheet } = env;
    function main() {
        const list = nets(), suggestions = list.flatMap(n => n.id ? (data.matchNets(n.id) ?? []).map(row => ({ ...row, source: n.id })) : []);
        bind(
            heading('关系网', '每张网是一段独立的世界。不同网不共享朋友圈和档案，微博公开。')
            + (suggestions.length ? '<section class="lv-pref"><h3>可能认识</h3>' + note('同名、别名或资料提到了对方。一定由你确认。')
                + suggestions.map((row, i) => action('suggest:' + i, esc(row.name) + ' · ' + esc(row.contactName))).join('') + '</section>' : '')
            + list.map(net => '<section class="lv-pref"><h3>' + esc(label(net)) + '</h3>'
                + note(net.contactIds.length + ' 位联系人' + (net.cardKeys.length ? ' · ' + net.cardKeys.length + ' 张卡' : ''))
                + (net.contactIds.length ? '<div class="lv-options">' + net.contactIds.map(id => action('move:' + id, esc(contact(id)?.name || '未命名') + ' ' + icon('right', 13))).join('') + '</div>' : note('暂无联系人'))
                + (net.id && list.filter(n => n.id).length > 1 ? action('join:' + net.id, '与另一张网合并') : '') + '</section>').join('')
            + (!list.length ? note('先导入一张角色卡或新增联系人。') : '')
            + end(primary('close', '完成')), {
                suggest: i => matches([suggestions[+i]], main),
                move: id => move(id),
                join: id => chooseJoin(id),
            });
    }
    function chooseJoin(id) {
        const others = nets().filter(n => n.id && n.id !== id);
        bind(heading('选择要并入的关系网', '保留「' + label(read(id)) + '」为合并后的网。')
            + others.map(net => action('pick:' + net.id, esc(label(net)) + ' · ' + net.contactIds.length + ' 人')).join('')
            + end(action('back', '返回')), { pick: other => confirmJoin(id, other, main), back: main });
    }
    function confirmJoin(id, other, back) {
        if (id === other || !read(id) || !read(other)) { main(); return; }
        let conflicts;
        try { conflicts = data.previewJoinNets(id, other); } catch (e) { showError(ctx, e); main(); return; }
        bind(heading('合并这两张关系网？', label(read(other)) + ' 将并入 ' + label(read(id)) + '。合并后两网的联系人互相认识。聊天记录仍各自保留。')
            + conflictsHtml(conflicts) + end(action('back', '不合并') + primary('commit', '确认合并')), {
                back,
                commit: write(async () => { await data.joinNets(id, other, choicesOf(sheet, conflicts)); main(); ctx.ui.toast('关系网已合并'); }),
            });
    }
    function move(id, explicitTarget) {
        const c = contact(id);
        if (!c) return main();
        const list = nets().filter(n => n.id && n.id !== c.netId);
        if (explicitTarget !== undefined) return confirmMove(id, explicitTarget, main);
        bind(heading('移动联系人', '把 ' + c.name + ' 移到另一张网，TA 和其他人的关系线留在旧网，自己的资料与对你的关系跟着走。')
            + list.map(n => action('pick:' + n.id, esc(label(n)))).join('')
            + action('new', '独立成一张新关系网') + end(action('back', '返回')), {
                pick: netId => confirmMove(id, netId, main), new: () => confirmMove(id, '', main), back: main,
            });
    }
    function confirmMove(id, netId, back) {
        let conflicts;
        try { conflicts = data.previewMoveContactToNet(id, netId); } catch(e) { showError(ctx,e); main(); return; }
        bind(heading('确认移动联系人', contact(id)?.name + ' → ' + (netId ? label(read(netId)) : '新的独立关系网'))
            + conflictsHtml(conflicts) + end(action('back', '取消') + primary('commit', '确认移动')), {
                back,
                commit: write(async () => { await data.moveContactToNet(id, netId, choicesOf(sheet, conflicts)); main(); ctx.ui.toast('已移动联系人'); }),
            });
    }
    function matches(list, back) {
        const row = list[0];
        if (!row) return back();
        const source = row.source || initialNetId;
        if (!source || !read(source) || row.netId === source) return matches(list.slice(1), back);
        const reason = { same:'名字或别名相同', mine:'已有资料提到了新人物', theirs:'新资料提到了旧人物' }[row.by] || '资料中可能认识';
        const destination = row.netId ? label(read(row.netId)) : '未归网';
        bind(heading('他们在同一张关系网里吗？', reason + '。同名不代表是同一个人。')
            + '<section class="lv-pref"><h3>' + esc(row.name) + '</h3>' + note(label(read(source))) + '<h3>' + esc(row.contactName) + '</h3>' + note(destination) + '</section>'
            + end(action('skip', '稍后') + action('deny', '不是，别再问') + primary('yes','是，查看并网')), {
                skip: () => matches(list.slice(1), back),
                deny: write(async () => { await data.denyNetMatch(row); matches(list.slice(1), back); }),
                yes: () => row.netId ? confirmJoin(source,row.netId, () => matches(list, back)) : confirmMove(row.contactId, source, () => matches(list, back)),
            });
    }
    if (rows.length) matches(rows.map(row => ({ ...row, source: initialNetId })), main); else main();
    return true;
}

export function offerNetMatches(ctx, netId, rows, { onClose } = {}) {
    if (!netId || !rows?.length) return false;
    return openNetworks(ctx, { initialNetId: netId, rows, onClose });
}
