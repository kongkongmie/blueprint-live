// 人生里的群聊。群存在 phone.groups[id]，聊天记录是 kind:'group' 的线程；组合视图把它当成一位「联系人」交给界面和提示词。
// 正文同层手机的群跟着楼层走，在 api-floor.js；两边共用 floor-groups.js 的名单与解析。
import { removeGroup } from '../storage/contact-saves.js';
import { createDefaultMeetingSession, createThread, makeId } from '../storage/schema.js';
import { clockText } from '../memory/relative-time.js';
import { fillNames } from '../memory/macros.js';
import { resolveContactProfile } from '../memory/card-cleaner.js';
import { dossierFor, groupDossier } from '../memory/dossier-source.js';
import { labeled } from '../memory/prompts.js';
import { LiveError } from './errors.js';
import { groupRoster } from './floor-groups.js';

export const MIN_MEMBERS = 2;
export const MAX_MEMBERS = 10;
/** 加人移人后群里的提示。人生和同层共用；people 记着提到了谁，界面按它换成昵称。 */
export function memberNotes(contacts, before, after) {
    const known = ids => ids.filter(id => contacts[id]?.name);
    const names = ids => ids.map(id => contacts[id].name).join('、');
    const joined = known(after.filter(id => !before.includes(id))), left = known(before.filter(id => !after.includes(id)));
    return [
        joined.length && { text: `你邀请${names(joined)}进了群`, people: joined },
        left.length && { text: `你把${names(left)}移出了群`, people: left },
    ].filter(Boolean);
}
export const isLifeGroup = contact => contact?.source === 'life_group';

export const groupContact = group => ({
    ...structuredClone(group), kind: 'group', source: 'life_group', personaSource: 'phone', presence: 'online', initial: '群', aliases: [], remark: '',
    homeChat: null, meetingSession: createDefaultMeetingSession(), relationships: { toUser: '', toOthers: {} },
});

/** 一位成员交给模型的那一份：人设、对用户、经历、打字习惯。人生和同层共用，公共资料另放，不在这里重复。 */
export function memberFile(c, { settings, userLabel, persona, dossier, relation = '', others = '', doing = '' }) {
    const fill = text => fillNames(String(text ?? '').trim(), { charName: c.name, userName: userLabel });
    const line = (label, text) => text && labeled(settings, label, fill(text));
    const toUser = [...new Set([c.relationships?.toUser, relation, dossier.toUser].map(text => String(text ?? '').trim()).filter(Boolean))].join('；');
    return [fill(persona), others, line('memberToUser', toUser), line('memberPast', dossier.past), line('memberVoice', c.chatVoice), line('memberDoing', doing)]
        .filter(Boolean).join('\n');
}

/** 群聊请求里的「联系人」：成员各一份，世界观、关系图、总览一张关系网只带一遍。 */
export function groupBrief(group, view, settings, userLabel) {
    const members = new Set(group.participantIds);
    const dossiers = new Map(group.participantIds.filter(id => view.contacts[id]).map(id => [id, dossierFor(view, view.contacts[id])]));
    const fileOf = c => memberFile(c, { settings, userLabel, dossier: dossiers.get(c.id), persona: resolveContactProfile(c).persona,
        relation: view.threads[c.id]?.relationNow?.text, doing: c.doing,
        others: Object.entries(c.relationships?.toOthers ?? {}).filter(([id, text]) => members.has(id) && id !== c.id && view.contacts[id] && text)
            .map(([id, text]) => `${view.contacts[id].name}：${text}`).join('；') });
    return {
        contact: { ...view.contacts[group.id], personaCard: groupRoster(group, view.contacts, fileOf), profileDeck: null, dossier: groupDossier(view, [...dossiers].map(([id, dossier]) => ({ contact: view.contacts[id], dossier })), settings) },
        task: { name: group.name, roster: groupRoster(group, view.contacts, () => '') },
    };
}

export function createLifeGroups(ctx) {
    const { store, kernel, bus, clock, offsetMinutes } = ctx;
    const available = () => kernel.isEnabled() && store.getLifeId() != null && store.getLifeId() !== 'brain';
    function scope() {
        kernel.guard();
        if (!available()) throw new LiveError('rejected', '请先进入一段人生再建群');
        if (ctx.lifeMeet?.paused?.(store.getLifeId())) throw new LiveError('rejected', '线下模式进行中，散场之后再来群里');
        return store.scoped(store.getLifeId());
    }
    const need = (phone, id) => {
        const group = phone.groups?.[id];
        if (!group) throw new LiveError('unknown', '找不到这个群');
        return group;
    };
    const cleanName = name => [...String(name ?? '').replace(/\s+/g, ' ').trim()].slice(0, 24).join('');
    function cleanMembers(phone, ids) {
        const visible = ctx.getComposedState().contacts;
        const members = [...new Set(Array.isArray(ids) ? ids : [])].filter(id => visible[id] && phone.contacts[id] && !phone.contacts[id].isBrain);
        if (members.length < MIN_MEMBERS) throw new LiveError('rejected', '群里至少要有两位好友');
        if (members.length > MAX_MEMBERS) throw new LiveError('rejected', `一个群最多 ${MAX_MEMBERS} 位好友`);
        return members;
    }
    const nameList = (phone, ids) => ids.map(id => phone.contacts[id]?.name).filter(Boolean).join('、');
    const note = ({ text, people }) => {
        const now = clock.now();
        return { id: makeId('msg', now), from: 'me', kind: 'system_note', text, people, createdAt: now, displayTime: clockText(now, offsetMinutes),
            deliveryState: 'sent', visibility: 'group', markedForStory: false, origin: 'live' };
    };
    const changed = id => bus.emit('contact:changed', { contactId: id, group: true });

    const api = {
        available,
        /** 能拉进群的好友。 */
        options: () => (available() ? Object.values(ctx.getComposedState().contacts).filter(c => !c.isBrain && c.kind !== 'group')
            .map(({ id, name, remark }) => ({ id, name, remark })) : []),
        limits: { min: MIN_MEMBERS, max: MAX_MEMBERS },
        async create({ name, memberIds, withUser = true, reason = "" } = {}) {
            const target = scope();
            const id = makeId('life-group', clock.now());
            const group = await target.mutatePhone(p => {
                const participantIds = cleanMembers(p, memberIds);
                const record = { id, name: cleanName(name) || cleanName(nameList(p, participantIds)), kind: 'group', participantIds, addedAt: clock.now(), withUser: withUser !== false, reason: String(reason).slice(0,200) };
                (p.groups ??= {})[id] = record;
                p.threads[id] = { ...createThread(id, 'group'), visibility: 'group', name: record.name, participantIds: [...participantIds] };
                return structuredClone(record);
            });
            changed(id);
            return group;
        },
        async update(id, { name, memberIds } = {}) {
            const target = scope();
            if (memberIds || name !== undefined) await ctx.eavesdrop?.drop(id);
            if (memberIds) await ctx.cadence.drop(id, new Error('群成员变了'));
            await target.mutatePhone(p => {
                const group = need(p, id), thread = p.threads[id];
                if (memberIds) {
                    const next = cleanMembers(p, memberIds);
                    thread.hotMessages.push(...memberNotes(p.contacts, group.participantIds, next).map(item => note(group.withUser === false ? { ...item,text:item.text.replace(/^你邀请/,"邀请").replace(/^你把/,"移除：") } : item)));
                    group.participantIds = next;
                    thread.participantIds = [...next];
                }
                if (name !== undefined) {
                    const label = cleanName(name);
                    if (!label) throw new LiveError('rejected', '群名不能空着');
                    group.name = thread.name = label;
                }
            });
            changed(id);
        },
        async remove(id, { confirm = false } = {}) {
            if (confirm !== true) throw new LiveError('rejected', '解散群聊需要明确确认');
            const target = scope();
            need(target.getPhoneState(), id);
            await ctx.cadence.drop(id, new Error('群已解散'));
            await ctx.eavesdrop?.drop(id);
            await target.mutatePhone(p => removeGroup(p, id));
            bus.emit('contact:changed', { contactId: id, deleted: true, group: true });
        },
        /** 你不说话，看他们自己聊几句。 */
        nudge(id) {
            const target = scope();
            if (need(target.getPhoneState(), id).withUser === false) throw new LiveError("rejected", "请在偷窥入口查看");
            return ctx.cadence.submitBatch(id, [], { poke: true });
        },
    };
    return { api };
}
