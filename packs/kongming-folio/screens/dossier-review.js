// 首次整理结果的联系人/群聊选择与更新清洗的逐项确认：只在用户点击后执行操作。
import { btn, esc } from '../parts.js';
import { groupDesk } from './groups.js';
import { showError, sub, wire } from './shared.js';
const paper = (a, t) => btn(a, t, 'lv-paperbtn');
const primary = (a, t) => btn(a, t, 'lv-smallprimary');
const note = t => '<p class="lv-note">' + esc(t) + '</p>';
const key = s => String(s ?? '').normalize('NFKC').trim().toLowerCase();
const contextStamp = data => { const c = data.context?.get?.() ?? {}; return JSON.stringify([c.type, c.lifeId, c.chatId, data.floor?.status?.()?.chatId]); };
const groupsOf = (data, net) => data.getDossier?.(net)?.dossier?.groups ?? [];
const personKeys = p => [p.name, p.remark, ...(p.aliases ?? [])].filter(Boolean).map(key);
export function suggestGroupMembers(group, people) {
    return group.members.filter(name => !(group.withUser && key(name) === '用户')).map(name => {
        const matches = people.filter(p => p.kind !== 'group' && personKeys(p).includes(key(name)));
        return matches.length === 1 ? matches[0].id : null;
    });
}
export const defaultUpdateIds = changes => changes.filter(c => !c.touched).map(c => c.id);

export function openCleanReview(ctx, result, done = () => {}) {
    const { data, ui } = ctx;
    const stamp = contextStamp(data);
    let status = '', busy = false;
    const selectedPeople = new Set(), selectedGroups = new Set();
    function finish(close) {
        close();
        if (result.netMatches?.length && data.context?.get?.().type === 'life') {
            void import('./networks.js').then(m => {
                if (!m.offerNetMatches(ctx, result.netId, result.netMatches, { onClose: done })) done();
            }).catch(done);
        } else done();
    }
    function paint() {
        const candidates = (data.getPendingFriends?.() ?? []).filter(p => data.context?.get?.().type !== 'life' || !result.netId || p.netId === result.netId);
        const wanted = Array.isArray(result.people) ? result.people.map(p => key(p.name)) : [];
        const people = candidates.filter(p => Array.isArray(result.people) ? wanted.includes(key(p.name)) : p.cardPerson || p.npc);
        if (!selectedPeople.size) people.forEach(p => selectedPeople.add(p.id));
        const groups = groupsOf(data, result.netId).filter(g => g.state === 'new');
        const row = (checked, attr, title, detail) => '<label class="lv-lore-entry"><input type="checkbox" ' + attr + (checked ? ' checked' : '') + '><span><b>' + esc(title) + '</b>' + note(detail) + '</span></label>';
        const available = [...(data.getContacts?.() ?? []), ...people.filter(p => selectedPeople.has(p.id))];
        ui.sheet('<div class="lv-dossier"><h2>整理结果</h2>' + note('资料已保存，联系人与群聊由你选择添加。不选也保留建议，不会再次调用模型。')
            + (result.missing?.length ? '<div class="lv-deck-intro lv-deck-pending">' + note('有些资料没写完，可回到整理页补全剩余部分。') + '</div>' : '')
            + (status ? '<div role="status" class="lv-deck-intro">' + esc(status) + '</div>' : '')
            + sub('联系人 · ' + people.length) + (people.map((p, i) => row(selectedPeople.has(p.id), 'data-person="' + i + '"', p.name, p.brief || '从资料中认出')).join('') || note('没有新的联系人。'))
            + sub('群聊建议 · ' + groups.length) + (groups.map((g, i) => {
                const complete = suggestGroupMembers(g, available).every(Boolean);
                return row(selectedGroups.has(g.name), 'data-group="' + i + '"', g.name, g.members.join('、') + ' · ' + (g.withUser ? '有用户' : '你不在群里') + (complete ? '' : ' · 请先添加缺少的成员') + (g.reason ? ' · ' + g.reason : ''));
            }).join('') || note('没有待添加的群聊。')) + '<div class="lv-sheetactions">' + paper('later', '稍后') + primary('add', '添加所选') + '</div></div>', {
            ariaLabel: '整理结果', wire: (sheet, close) => wire(sheet, {
                later: () => { if (!busy) finish(close); },
                add: async () => {
                    if (busy) return;
                    if (stamp !== contextStamp(data)) return showError(ctx, '开局已切换，请重新打开资料');
                    busy = true;
                    for (const control of sheet.querySelectorAll('input,button')) control.disabled = true;
                    const errors = [];
                    try {
                        const picked = people.filter(p => selectedPeople.has(p.id));
                        if (picked.length && data.addContactsFromPending) {
                            try {
                                const out = await data.addContactsFromPending(picked.map(p => p.id));
                                const failed = new Set(out.failed.map(p => p.id));
                                picked.filter(p => !failed.has(p.id)).forEach(p => selectedPeople.delete(p.id));
                                out.failed.forEach(p => errors.push(p.name + '：' + p.message));
                            } catch (e) { errors.push(e.message); }
                        } else for (const p of picked) {
                            try { await data.addContactFromPending(p.id); selectedPeople.delete(p.id); }
                            catch (e) { errors.push(p.name + '：' + e.message); }
                        }
                        if (stamp !== contextStamp(data)) return showError(ctx, '开局已切换');
                        for (const group of groups.filter(g => selectedGroups.has(g.name))) {
                            try {
                                if (stamp !== contextStamp(data)) throw Error('开局已切换');
                                const desk = groupDesk(ctx);
                                if (!desk) throw Error('现在只能看，稍后再建群');
                                const ids = suggestGroupMembers(group, desk.people.map(p => ({ ...p, ...data.getContact?.(p.id) })).filter(p => !desk.life || !result.netId || p.netId === result.netId));
                                if (!ids.every(Boolean) || new Set(ids).size < 2) throw Error('还有成员未添加或名字不唯一');
                                const existing = data.getContacts?.().find(c => c.kind === 'group' && key(c.name) === key(group.name) && (c.withUser !== false) === (group.withUser !== false) && [...(c.participantIds ?? [])].sort().join('|') === [...ids].sort().join('|'));
                                if (!existing) await desk.create({ name: group.name, memberIds: ids, withUser: group.withUser, reason: group.reason });
                                await data.updateDossier(result.netId, 'groups.' + group.name + '.state', 'added');
                                selectedGroups.delete(group.name);
                            } catch (e) { errors.push(group.name + '：' + e.message); }
                        }
                        if (sheet.isConnected === false) return;
                        if (!errors.length) finish(close);
                        else { status = errors.join('；'); paint(); }
                    } finally { busy = false; }
                },
            }, { change: e => {
                if (e.target.hasAttribute('data-person')) {
                    const p = people[Number(e.target.dataset.person)]; if (p) e.target.checked ? selectedPeople.add(p.id) : selectedPeople.delete(p.id);
                }
                if (e.target.hasAttribute('data-group')) {
                    const g = groups[Number(e.target.dataset.group)]; if (g) e.target.checked ? selectedGroups.add(g.name) : selectedGroups.delete(g.name);
                }
            } }),
        });
    }
    paint();
}

export function openUpdateReview(ctx, args, done, back) {
    const { data, ui } = ctx, controller = new AbortController();
    const stamp = contextStamp(data);
    let pending, observer;
    ui.sheet('<h2>正在分析新剧情…</h2>' + note('此时只生成差异，不会修改资料。') + '<div class="lv-sheetactions">' + paper('abort', '取消分析') + '</div>', {
        ariaLabel: '分析更新', wire: s => {
            pending = s; wire(s, { abort: () => { controller.abort(); back(); } });
            if (s.parentElement?.parentElement && typeof MutationObserver !== 'undefined') {
                observer = new MutationObserver(() => { if (!s.isConnected) { observer.disconnect(); controller.abort(); } });
                observer.observe(s.parentElement.parentElement, { childList: true });
            }
        },
    });
    void (async () => {
        let plan;
        try { plan = await data.runUpdateClean({ ...args, signal: controller.signal }); }
        catch (e) { if (!controller.signal.aborted && pending?.isConnected !== false) { showError(ctx, e); back(); } return; }
        finally { observer?.disconnect(); }
        if (controller.signal.aborted || pending?.isConnected === false || stamp !== contextStamp(data)) return;
        if (plan.empty) { ui.toast(plan.message || '没有新剧情'); back(); return; }
        const changes = plan.changes ?? [], picked = new Set(defaultUpdateIds(changes));
        let busy = false;
        ui.sheet('<div class="lv-dossier"><h2>确认资料更新</h2>' + note(plan.message || '仅写入所选项目。手改项默认保留。') + (plan.truncated ? note('回复未完成；本次不会推进整理进度。') : '')
            + changes.map((c, i) => '<article class="lv-deck-card lv-dossier-diff"><label class="lv-lore-entry"><input type="checkbox" data-diff="' + i + '"' + (picked.has(c.id) ? ' checked' : '') + '><span><b>' + esc(c.title) + '</b>' + (c.touched ? note('你手改过 · 默认保留') : '') + '</span></label>'
                + '<div class="lv-dossier-before"><small>原来的资料</small><p>' + esc(c.before || '（空）') + '</p></div><div class="lv-dossier-after"><small>更新建议</small><p>' + esc(c.after || '（空）') + '</p></div></article>').join('')
            + '<div class="lv-sheetactions">' + paper('cancel', '取消 · 不写入') + primary('apply', '确认 ' + picked.size + ' 项') + '</div></div>', {
            ariaLabel: '确认资料更新', wire: s => wire(s, {
                cancel: () => { if (!busy) back(); },
                apply: async (_, button) => {
                    if (busy || stamp !== contextStamp(data)) return showError(ctx, '开局已切换，请重新打开');
                    busy = true; button.disabled = true;
                    try {
                        const out = await data.applyUpdateClean(plan, [...picked]);
                        if (s.isConnected !== false) { ui.toast('已更新 ' + out.applied.length + ' 项' + (out.skipped.length ? '；' + out.skipped.length + ' 项已变化，未覆盖' : '')); done(); }
                    } catch (e) { showError(ctx, e); button.disabled = false; }
                    finally { busy = false; }
                },
            }, { change: e => {
                if (!e.target.hasAttribute('data-diff')) return;
                const c = changes[Number(e.target.dataset.diff)]; if (!c) return;
                e.target.checked ? picked.add(c.id) : picked.delete(c.id);
                s.querySelector('[data-act=apply]').textContent = '确认 ' + picked.size + ' 项';
            } }),
        });
    })();
}