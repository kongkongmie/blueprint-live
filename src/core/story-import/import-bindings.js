import { FLOOR_KEY } from '../../storage/floor-replay.js';
import { pendingIdOf } from '../../memory/story-import.js';
import { requireWritableFloor } from '../api-contacts.js';
import { LiveError } from '../errors.js';

export function createImportBindings(context, { visibleIn, remember }) {
    const { ctx, host, store, bus, getComposedState } = context;

    const importsAt = index => (host.getChat()?.[index]?.extra?.[FLOOR_KEY]?.entries ?? [])
        .flatMap(e => e.id?.startsWith('story:r21-') || e.id === 'story:regex21' ? e.messages ?? [] : []);
    const bindingKey = m => pendingIdOf({ ...m.storyImportRef, peer: m.storyIdentity });
    function bindingsAt(st, view) {
        if (!st.gated || st.readOnly || st.generating) return [];
        const choices = Object.values(view.contacts).filter(c => c.kind !== 'group'
            && st.threadIds.includes(c.id) && visibleIn(st.chatId)(c))
            .map(({ id, name, remark }) => ({ id, name, remark }));
        const batches = new Map();
        for (const m of importsAt(st.floorIndex)) {
            if (m.visibility === 'group' || !m.storyIdentity || !m.storyImportRef) continue;
            const id = bindingKey(m);
            if (!batches.has(id)) batches.set(id, {
                id, status: 'bound', senderName: m.storyIdentity, boundContactId: m.threadId, floor: st.floorIndex,
                identityChoices: choices.filter(c => c.id !== m.threadId), messages: [],
            });
            batches.get(id).messages.push({ speaker: m.speaker, rawText: m.text, displayTime: m.displayTime, mine: m.from === 'me' });
        }
        return [...batches.values()];
    }

    async function correctBinding(id, contactId, previousId, expectedFloor) {
        const st = requireWritableFloor(ctx, expectedFloor);
        const view = getComposedState(st.chatId);
        const batch = bindingsAt(st, view).find(p => p.id === id && p.boundContactId === previousId);
        if (!batch?.identityChoices.some(c => c.id === contactId)) {
            throw new LiveError('rejected', '人物身份已变化，请重新选择当前聊天的联系人');
        }
        // 先记名字再挪：挪完到记下之间若有一次重扫，会按旧名单挪回去。没挪成就把名字还原。
        const before = view.appData?.storyNames?.[batch.senderName];
        await remember(st.chatId, batch.senderName, { as: 'nick', of: contactId }, expectedFloor);
        // 只挪本候选里来自正文的这一批，保留消息 ID、引用、私聊和群聊的其他记录。
        const items = importsAt(st.floorIndex).map(m => {
            if (m.threadId !== previousId || m.visibility === 'group' || bindingKey(m) !== id) return m;
            return { ...m, threadId: contactId, from: m.from === 'me' ? 'me' : contactId };
        });
        const moved = await ctx.floor.importStory(items)
            || importsAt(st.floorIndex).some(m => m.threadId === contactId && m.visibility !== 'group' && bindingKey(m) === id);
        if (!moved) {
            await store.mutateChat(s => {
                const names = { ...s.appData?.storyNames };
                if (before) names[batch.senderName] = before; else delete names[batch.senderName];
                s.appData = { ...s.appData, storyNames: names };
            }, st.chatId);
            throw new LiveError('rejected', '更正没有保存，请重新打开本楼核对');
        }
        bus.emit('story-import:changed', { pending: view.pendingStoryImports.filter(p => p.status === 'pending').length, notices: [] });
        return { contactId, imported: batch.messages.length };
    }

    return { importsAt, bindingKey, bindingsAt, correctBinding };
}
