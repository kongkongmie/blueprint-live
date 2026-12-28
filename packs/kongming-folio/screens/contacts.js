// 空明手札 · 通讯录：首字母分组、「新的朋友」（正文卡）、新建纯手机好友、联系人档案（人设/口吻/提示词预览/城市）。
import { openNetworks } from './networks.js';
import { mountInbox } from './bond/inbox.js';
import { realNameLine, shownName } from '../../../src/apps/kit.js';
import { buildContactsView } from '../../../src/apps/contacts-view.js';
import { btn, empty, esc, heading, icon, portrait } from '../parts.js';
import { brainEntry } from './brain.js';
import { identityRow } from './identity.js';
import { openCreatePhoneContactSheet } from './contact-profile.js';
import { openStoryImportSheet, storyImportNote } from './story-import.js';
import { faceOf, openCreateGroup } from './groups.js';
import { pickMany } from './world-card-people.js';
import { openDossier } from './dossier.js';
import { offNote, openBrain, showError, socialNav, unreadOf, wire } from './shared.js';

export function contacts(el, ctx) {
    const { data, ui } = ctx;
    const floor = data.floor?.status?.();
    const locked = !ctx.isEnabled() || floor?.generating || floor?.historical || floor?.unsupportedGroup || (floor?.gated && floor.readOnly);
    const inLife = data.context?.get?.().type === 'life';
    let filter = '';
    const networkAvailable = inLife && data.context?.get?.().lifeId !== 'brain';
    let networks = new Map();
    const refreshNets = () => { if (networkAvailable) networks = new Map((data.listNets?.() ?? []).map(n => [n.id, n.name])); };
    const networkLabel = p => networkAvailable && p.netId && networks.get(p.netId);
    const netBadge = p => networkLabel(p) ? '<span class="lv-chip">' + esc(networkLabel(p)) + '</span>' : '';
    const badgeOf = p => (p.phoneOnly
        ? '<span class="lv-chip lv-chip-phone">纯手机</span>'
        : (!p.inCurrentChat && p.homeChatLabel ? `<span class="lv-chip">来自 ${esc(p.homeChatLabel)}</span>` : ''));
    const body = () => {
        refreshNets();
        const brain = brainEntry(ctx, filter);
        const needle = filter.trim().toLowerCase();
        const v = buildContactsView(data, floor?.gated ? '' : filter);
        if (floor?.gated && needle) {
            for (const group of v.groups) {
                group.people = group.people.filter(c => [c.name, c.remark, c.initial, ...(c.aliases ?? [])]
                    .some(value => value?.toLowerCase().includes(needle)));
            }
            v.groups = v.groups.filter(group => group.people.length);
            v.empty = !v.groups.length;
        }
        if (v.empty) return brain || empty({ title: filter ? '没有匹配的联系人' : '通讯录还空着', desc: filter ? '换一个名字或首字母。' : `点上面「${data.capabilities?.localTools ? '从角色卡添加' : '新的朋友'}」或「新建手机好友」。` });
        return brain + v.groups.map(g => `<section><h2 class="lv-section-label">${esc(g.initial)}</h2>${g.people.map(p => `<div class="lv-contactline">${btn(`go:chat/${p.id}${p.kind === 'group' ? '/info' : '/profile'}`, `${faceOf(data, p)}<span class="lv-rowtext"><b>${esc(shownName(p))}${p.city ? `<span class="lv-chip">${esc(p.city)}</span>` : ''}${badgeOf(p)}${netBadge(p)}</b>${realNameLine(p) ? `<small class="lv-realname">${esc(realNameLine(p))}</small>` : ''}${p.subtitle ? `<small>${esc(p.subtitle)}</small>` : ''}</span><span class="lv-rowtail">${icon('right', 15)}</span>`, 'lv-entry')}</div>`).join('')}</section>`).join('');
    };
    // 整理设定时认出来、还没加的人：灰头像，点开再决定
    const ghosts = () => {
        if (locked || filter.trim()) return '';
        const list = data.getPendingFriends();
        return list.length ? `<section class="lv-ghosts"><div class="lv-ghostbar"><h2 class="lv-section-label">还没加上</h2>${list.length > 1 ? btn('ghosts', '一次多加几位', 'lv-link') : ''}</div>${list.map((p, i) => btn('ghost:' + i, `${portrait(p, '', p.avatarUrl || '')}<span class="lv-rowtext"><b>${esc(p.name)}${netBadge(p)}</b><small>${esc(p.brief || '正文主角色')}</small></span><em>加好友</em>`, 'lv-entry')).join('')}</section>` : '';
    };
    const openGhost = i => {
        const p = data.getPendingFriends()[i];
        if (!p) return ui.refresh();
        const settle = async (task, done) => { try { await task(); ui.closeSheet(); ui.toast(done); ui.refresh(); } catch (e) { showError(ctx, e); } };
        ui.sheet(`<div class="lv-ghosthead">${portrait(p, '', p.avatarUrl || '')}<div><h2>${esc(p.name)}</h2>${p.brief ? `<p>${esc(p.brief)}</p>` : ''}</div></div>
            ${p.personaCard ? `<div class="lv-ghosttext">${esc(p.personaCard)}</div><p class="lv-note">${p.sources?.length ? '来自世界书「' + esc(p.sources[0].book) + '」，' : ''}加好友后就是 TA 的人设，能改。</p>` : '<p class="lv-note">还没有人设，加好友后可以自己写。</p>'}
            <div class="lv-sheetactions">${p.npc ? btn('ghost-drop', '不用了', 'lv-paperbtn') : btn('close', '再想想', 'lv-paperbtn')}${btn('ghost-add', '加好友', 'lv-primary')}</div>`, {
            ariaLabel: p.name, wire: sheet => wire(sheet, {
                'ghost-add': () => settle(() => data.addContactFromPending(p.id), `已添加 ${p.name}`),
                'ghost-drop': () => settle(() => data.dismissPendingFriend(p.id), '以后不再列出'),
            }),
        });
    };
    const pendingCount = () => data.getPendingFriends().filter(p => !p.npc).length; // 灰头像已列在下面，不重复计
    const inbox = mountInbox(ctx, el);
    const friends = () => {
        const v = buildContactsView(data);
        ui.sheet(`<h2>新的朋友</h2>${inbox.top ?? ''}${data.capabilities?.localTools ? '' : `${data.bond ? '<h3 class="lv-section-label">从正文添加</h3>' : ''}<p class="lv-note">${v.onlyMet ? '已开启：只能加正文里认识了的人。' : '已关闭正文出场限制。'}</p>${v.pending.map(p => `<div class="lv-appitem">${portrait(p.name, '', p.avatarUrl || '')}<div><b>${esc(p.name)}${netBadge(p)}</b><small>${esc(p.brief || '正文主角色')}</small></div>${btn(`addpending:${p.id}`, '通过', 'lv-paperbtn')}</div>`).join('') || (data.bond ? '' : empty({ title: '暂无申请', desc: '正文里认识的人都已经是好友了。' }))}<form class="lv-inlineform" data-form="addname"><input name="name" maxlength="24" aria-label="手动输入名字" placeholder="手动输入正文里出现过的名字"><button class="lv-paperbtn">添加</button></form>`}${inbox.bottom ?? ''}<div class="lv-sheetactions">${btn('close', '完成', 'lv-primary')}</div>`, {
            ariaLabel: '新的朋友',
            wire: (sheetEl, close) => { inbox.attach?.(sheetEl); wire(sheetEl, {
                addpending: async id => { try { const c = await data.addContactFromPending(id); ui.toast(`已添加 ${shownName(c)}`); close(); ctx.ui.refresh(); } catch (e) { showError(ctx, e); } },
            }, { submit: async e => { try { const c = await data.addContactByName(e.target.elements.name.value); ui.toast(`已添加 ${shownName(c)}`); close(); ctx.ui.refresh(); } catch (err) { showError(ctx, err); } } }); },
        });
    };
    const openProfile = id => ui.navigate('chat/' + id + '/profile');
    const openNewPhone = () => openCreatePhoneContactSheet(ctx, { onCreated: () => ctx.ui.refresh() });

    const canGroup = () => (inLife ? (data.groups?.options().length ?? 0) >= 2 : !locked && floor?.gated && !floor.readOnly && !floor.generating);

    el.innerHTML = `${heading({ title: '通讯录', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll"><label class="lv-search">${icon('search', 17)}<input type="search" data-contact-search aria-label="搜索联系人" placeholder="搜索联系人"></label>${data.getIdentity ? identityRow(data.getIdentity()) : ''}${locked ? '<p class="lv-note">通讯录只读</p>' : `<div class="lv-contact-actions">${data.bond ? btn('friends', '新的朋友 <span data-bond-count></span>', 'lv-invitations') : ''}${data.capabilities?.localTools ? '<button class="lv-btn lv-invitations" data-local-book="cards">从角色卡添加</button>' : data.bond ? '' : btn('friends', `新的朋友 <span>${pendingCount() ? `${pendingCount()} 位可添加` : '正文好友'} ${icon('right', 13)}</span>`, 'lv-invitations')}${btn('newphone', `<span>${icon('plus', 15)} 新建手机好友</span>`, 'lv-invitations')}</div>`}${data.getDossier && !['brain','none'].includes(data.context?.get?.().type) ? btn('dossier', '手机资料 · 世界与人物', 'lv-invitations') : ''}${networkAvailable && !locked && data.listNets ? btn('networks', '关系网管理', 'lv-invitations') : ''}${canGroup() ? btn('newgroup', '发起群聊', 'lv-invitations') : ''}${floor?.unsupportedGroup ? '<p class="lv-note">同层手机暂不支持酒馆原生群聊</p>' : ''}${offNote(ctx)}${data.capabilities?.localTools ? '' : storyImportNote(ctx)}<div data-contact-results>${body()}${ghosts()}</div></div>${socialNav('contacts', unreadOf(ctx))}`;
    inbox.refresh?.();
    wire(el, { brain: who => openBrain(ctx, 'contacts', who || 'brain'), identity: () => ui.navigate('my-info'), person: openProfile, storyimport: () => openStoryImportSheet(ctx), friends, dossier: () => openDossier(ctx), networks: () => openNetworks(ctx, {onClose: () => ui.refresh()}), newgroup: () => openCreateGroup(ctx), newphone: openNewPhone, ghost: openGhost, ghosts: () => pickMany(ctx, data.getPendingFriends(), { onDone: () => ui.refresh() }), profile: openProfile, editcity: openProfile }, { input: e => { if (e.target.matches('[data-contact-search]')) { filter = e.target.value; el.querySelector('[data-contact-results]').innerHTML = body() + ghosts(); } } });
    ui.onRefresh(() => {
        const next = data.floor?.status?.();
        if (['gated', 'historical', 'readOnly', 'generating', 'unsupportedGroup', 'chatId', 'floorIndex', 'swipeId']
            .some(k => next?.[k] !== floor?.[k])) return ui.refresh();
        el.querySelector('.lv-folionav').outerHTML = socialNav('contacts', unreadOf(ctx));
        el.querySelector('[data-contact-results]').innerHTML = body() + ghosts();
    });
}
