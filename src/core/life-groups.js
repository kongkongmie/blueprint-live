// 人生里的群聊。群存在 phone.groups[id]，聊天记录是 kind:'group' 的线程；组合视图把它当成一位「联系人」交给界面和提示词。
// 正文同层手机的群跟着楼层走，在 api-floor.js；两边共用 floor-groups.js 的名单与解析。
import { collectDeletableShardRefs } from '../storage/archive.js';
import { removeGroup } from '../storage/contact-saves.js';
import { createDefaultMeetingSession, createThread, makeId } from '../storage/schema.js';
import { clockText } from '../memory/relative-time.js';
import { fillNames } from '../memory/macros.js';
import { resolveContactProfile } from '../memory/card-cleaner.js';
import { labeled } from '../memory/prompts.js';
import { LiveError } from './errors.js';
import { groupRoster } from './floor-groups.js';

export const MIN_MEMBERS = 2;
export const MAX_MEMBERS = 10;
export const isLifeGroup = contact => contact?.source === 'life_group';

export const groupContact = group => ({
    ...structuredClone(group), kind: 'group', source: 'life_group', personaSource: 'phone', presence: 'online', initial: '群', aliases: [], remark: '',
    homeChat: null, meetingSession: createDefaultMeetingSession(), relationships: { toUser: '', toOthers: {} },
});

/** 群聊请求里的「联系人」：把每位成员的人设、口吻、和用户的关系拼成一份，世界观只留一遍。 */
export function groupBrief(group, view, settings, userLabel) {
    const members = new Set(group.participantIds);
    const worlds = new Map();
    const fileOf = c => {
        const deck = resolveContactProfile(c);
        const fill = text => fillNames(String(text ?? '').trim(), { charName: c.name, userName: userLabel });
        if (deck.world.trim()) worlds.set(deck.world.trim(), fill(deck.world));
        const others = Object.entries(c.relationships?.toOthers ?? {}).filter(([id, text]) => members.has(id) && id !== c.id && view.contacts[id] && text)
            .map(([id, text]) => `${view.contacts[id].name}：${text}`).join('；');
        const toUser = [c.relationships?.toUser, view.threads[c.id]?.relationNow?.text].filter(Boolean).join('；');
        return [fill(deck.persona), fill(deck.relations), others,
            c.chatVoice && labeled(settings, 'memberVoice', fill(c.chatVoice)),
            toUser && labeled(settings, 'memberToUser', toUser),
            c.doing && labeled(settings, 'memberDoing', c.doing)].filter(Boolean).join('\n');
    };
    const personaCard = groupRoster(group, view.contacts, fileOf);
    return {
        contact: { ...view.contacts[group.id], personaCard, profileDeck: worlds.size ? { cards: [
            { kind: 'persona', content: personaCard }, { kind: 'world', content: [...worlds.values()].join('\n\n') }] } : null },
        task: { name: group.name, roster: groupRoster(group, view.contacts, () => '') },
    };
}

export function createLifeGroups(ctx) {
    const { store, kernel, bus, clock, host, offsetMinutes } = ctx;
    const available = () => kernel.isEnabled() && store.getLifeId() != null && store.getLifeId() !== 'brain';
    function scope() {
        kernel.guard();
        if (!available()) throw new LiveError('rejected', '请先进入一段人生再建群');
        if (ctx.lifeMeet?.paused?.(store.getLifeId())) throw new LiveError('rejected', '正在见面，散场之后再来群里');
        return store.scoped(store.getLifeId());
    }
    const need = (phone, id) => {
        const group = phone.groups?.[id];
        if (!group) throw new LiveError('unknown', '找不到这个群');
        return group;
    };
    const cleanName = name => [...String(name ?? '').replace(/\s+/g, ' ').trim()].slice(0, 24).join('');
    function cleanMembers(phone, ids) {
        const members = [...new Set(Array.isArray(ids) ? ids : [])].filter(id => phone.contacts[id] && !phone.contacts[id].isBrain);
        if (members.length < MIN_MEMBERS) throw new LiveError('rejected', '群里至少要有两位好友');
        if (members.length > MAX_MEMBERS) throw new LiveError('rejected', `一个群最多 ${MAX_MEMBERS} 位好友`);
        return members;
    }
    const nameList = (phone, ids) => ids.map(id => phone.contacts[id]?.remark || phone.contacts[id]?.name).filter(Boolean).join('、');
    const note = text => {
        const now = clock.now();
        return { id: makeId('msg', now), from: 'me', kind: 'system_note', text, createdAt: now, displayTime: clockText(now, offsetMinutes),
            deliveryState: 'sent', visibility: 'group', markedForStory: false, origin: 'live' };
    };
    const changed = id => bus.emit('contact:changed', { contactId: id, group: true });

    const api = {
        available,
        /** 能拉进群的好友。 */
        options: () => (available() ? Object.values(store.getPhoneState().contacts).filter(c => !c.isBrain)
            .map(({ id, name, remark }) => ({ id, name, remark })) : []),
        limits: { min: MIN_MEMBERS, max: MAX_MEMBERS },
        async create({ name, memberIds } = {}) {
            const target = scope();
            const id = makeId('life-group', clock.now());
            const group = await target.mutatePhone(p => {
                const participantIds = cleanMembers(p, memberIds);
                const record = { id, name: cleanName(name) || cleanName(nameList(p, participantIds)), kind: 'group', participantIds, addedAt: clock.now() };
                (p.groups ??= {})[id] = record;
                p.threads[id] = { ...createThread(id, 'group'), visibility: 'group', name: record.name, participantIds: [...participantIds] };
                return structuredClone(record);
            });
            changed(id);
            return group;
        },
        async update(id, { name, memberIds } = {}) {
            const target = scope();
            if (memberIds) await ctx.cadence.drop(id, new Error('群成员变了'));
            await target.mutatePhone(p => {
                const group = need(p, id), thread = p.threads[id];
                if (memberIds) {
                    const next = cleanMembers(p, memberIds);
                    const joined = next.filter(key => !group.participantIds.includes(key)), left = group.participantIds.filter(key => !next.includes(key));
                    if (joined.length) thread.hotMessages.push(note(`你邀请${nameList(p, joined)}进了群`));
                    if (left.length) thread.hotMessages.push(note(`你把${nameList(p, left)}移出了群`));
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
            const refs = collectDeletableShardRefs(target.getPhoneState(), id);
            await ctx.cadence.drop(id, new Error('群已解散'));
            await target.mutatePhone(p => removeGroup(p, id));
            const rest = JSON.stringify(store.getSettings());
            for (const ref of refs.filter(ref => !rest.includes(ref))) {
                await host.deleteArchiveShard?.(ref)?.catch?.(error => ctx.logger?.warn?.('[蓝图Live] 归档清理失败', error));
            }
            bus.emit('contact:changed', { contactId: id, deleted: true, group: true });
        },
        /** 你不说话，看他们自己聊几句。 */
        nudge(id) {
            const target = scope();
            need(target.getPhoneState(), id);
            return ctx.cadence.submitBatch(id, [], { poke: true });
        },
    };
    return { api };
}
