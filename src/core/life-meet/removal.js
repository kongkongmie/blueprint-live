import { meetLife } from '../../storage/life-chats.js';
import { MARK, clean, lifeMeetError, sameChat } from './meet-shared.js';

function legacyPair(rows, { floor, userIndex, userText }, claimed) {
    if (!Number.isInteger(floor) || floor < 1 || userIndex !== floor - 1
        || claimed.has(floor) || claimed.has(userIndex) || typeof userText !== 'string') return false;
    const user = rows[userIndex], reply = rows[floor];
    const userMark = user?.extra?.[MARK], replyMark = reply?.extra?.[MARK];
    return user?.is_user === true && reply?.is_user === false
        && userMark?.role === 'user' && replyMark?.role === 'reply'
        && userMark.sessionId == null && replyMark.sessionId == null
        && !!userMark.id && userMark.id === replyMark.id
        && (user.extra.blueprintLiveMeetText ?? user.mes) === userText;
}

export function planMeetRemoval(rows, record, otherRecords = []) {
    const claimed = new Set(otherRecords.flatMap(other =>
        (other.segments ?? []).flatMap(({ floor, userIndex }) => [floor, userIndex])));
    const removed = [];
    rows.forEach((row, index) => {
        if (row.extra?.[MARK]?.sessionId === record.id) removed.push(index);
    });
    if (record.taggedRows) return { removed, mismatch: false };
    const tagged = new Set(removed);
    for (const segment of record.segments ?? []) {
        const { floor, userIndex } = segment;
        if (tagged.has(floor) && (tagged.has(userIndex) || !rows[userIndex]?.is_user)) continue;
        if (!legacyPair(rows, segment, claimed)) return { removed: [], mismatch: true };
        removed.push(userIndex, floor);
    }
    return { removed: [...new Set(removed)].sort((a, b) => a - b), mismatch: false };
}

export function shiftMeetFloors(record, removed) {
    function shift(floor) {
        if (!Number.isInteger(floor)) return floor;
        if (removed.includes(floor)) return null;
        return floor - removed.filter(index => index < floor).length;
    }
    const candidates = entries => entries.map(entry => ({ ...entry, floor: shift(entry.floor) }));
    if (record.segments) {
        record.segments = candidates(record.segments).map(segment => ({
            ...segment, userIndex: shift(segment.userIndex),
        }));
    }
    if (record.capsule) {
        const capsule = record.capsule;
        capsule.firstFloor = shift(capsule.firstFloor);
        capsule.lastFloor = shift(capsule.lastFloor);
        if (capsule.candidates) capsule.candidates = candidates(capsule.candidates);
    }
}

function recordChat(life, record) {
    if (record.chatKey !== undefined) return record.chatKey;
    if (Array.isArray(record.rows)) return null;
    const alternatives = Object.values(life.alternateMeetChats?.[record.contactId] ?? {});
    return alternatives.length ? undefined : life.dedicatedChats?.[record.contactId];
}

function matchingRecords(settings, key, sessionId) {
    if (!key) return [];
    return [...Object.keys(settings.lives ?? {}), 'brain'].flatMap(lifeId => {
        const life = meetLife(settings, lifeId);
        return Object.values(life?.meets ?? {}).filter(record =>
            record.id !== sessionId && sameChat(recordChat(life, record), key))
            .map(record => ({ life, record }));
    });
}

const meetNoteText = record => record.summary?.slice(0, 240).trim() ?? '';

function meetThreads(life, contactId) {
    const phone = life?.phone;
    return [phone?.threads?.[contactId], ...(phone?.chatBranches?.[contactId]?.list ?? []).map(branch => branch.thread)]
        .filter(Boolean);
}

export function createMeetRemoval({ host, st, store, state, kernel, bus, clock }, controls) {
    function listMeets({ lifeId, contactId }) {
        const life = meetLife(store.getSettings(), lifeId);
        const messages = life?.phone?.threads?.[contactId]?.hotMessages ?? [];
        return Object.values(life?.meets ?? {}).filter(record => record.contactId === contactId).map(record => {
            const card = messages.find(message => message.id === record.id && message.capsule);
            return {
                sessionId: record.id, kind: record.kind, at: record.at ?? card?.createdAt,
                summary: record.summary || record.excerpt || record.segments?.at(-1)?.capsule || '',
                collected: Boolean(record.collected || card),
            };
        }).sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
    }

    async function removeLocked({ lifeId, sessionId }) {
        const settings = store.getSettings();
        const life = meetLife(settings, lifeId);
        const record = life && Object.hasOwn(life.meets ?? {}, sessionId) && life.meets[sessionId];
        if (!record) {
            await host.save?.flush?.();
            return { removed: false };
        }
        const key = recordChat(life, record);
        const verify = () => controls.verifyOwner(true);
        let result = { removed: [], mismatch: key === undefined && Boolean(record.segments?.length) };
        if (key) {
            const others = matchingRecords(settings, key, sessionId).map(entry => entry.record);
            try {
                result = await st.removeRows(key, sessionId, rows => planMeetRemoval(rows, record, others),
                    verify, () => host.saveChat());
            } catch (error) {
                if (error.code !== 'CHAT_MISSING') throw error;
            }
        }
        await verify();
        await store.mutateSettings(draft => {
            const target = meetLife(draft, lifeId);
            if (!Object.hasOwn(target?.meets ?? {}, sessionId)) return;
            for (const { life: owner, record: other } of matchingRecords(draft, key, sessionId)) {
                if (!result.removed.length) continue;
                shiftMeetFloors(other, result.removed);
                for (const thread of meetThreads(owner, other.contactId)) {
                    for (const card of thread.hotMessages.filter(message => message.id === other.id && message.capsule)) {
                        shiftMeetFloors(card, result.removed);
                    }
                }
            }
            for (const thread of meetThreads(target, record.contactId)) {
                const card = thread.hotMessages.find(message => message.id === sessionId && message.capsule);
                thread.hotMessages = thread.hotMessages.filter(message => message.id !== sessionId || !message.capsule);
                if (thread.notebook) {
                    const noteText = meetNoteText(record);
                    const shared = !card && Object.values(target.meets).some(other =>
                        other.id !== sessionId && other.contactId === record.contactId && meetNoteText(other) === noteText);
                    const legacy = noteText && !shared && thread.notebook.filter(note => !note.meetSessionId
                        && note.source === 'life-meet' && note.category === '经历' && note.text === noteText
                        && (!card || note.at === card.createdAt));
                    thread.notebook = thread.notebook.filter(note => note.meetSessionId !== sessionId &&
                        !(legacy?.length === 1 && note === legacy[0]));
                }
            }
            delete target.meets[sessionId];
        });
        await host.save?.flush?.();
        bus.emit('message:updated', { lifeId, threadId: record.contactId, messageId: sessionId });
        return { removed: true, warning: result.mismatch ? (key ? '酒馆里的原文对不上，只删了手机里的。「' + (key.fileName ?? key.chatId) + '」里的原文仍保留。' : '认不出这场对应的酒馆聊天，只删了手机里的。') : '' };
    }

    async function withMeetLock(task) {
        kernel.guard();
        if (state.opening || state.job || state.session) throw lifeMeetError('HOST_BUSY', '请先在恢复页处理正在进行的线下场次');
        state.opening = true;
        try {
            await controls.lock();
            await controls.verifyOwner(true);
            if (controls.read()) throw lifeMeetError('HOST_BUSY', '请先在恢复页处理正在进行的线下场次');
            if (!await st.idle()) throw lifeMeetError('HOST_BUSY', '酒馆正在生成');
            return await task();
        } finally {
            state.release?.();
            state.release = null;
            state.opening = false;
        }
    }

    async function collectLocked({ lifeId, sessionId }) {
        await controls.verifyOwner(true);
        const capsule = await store.mutateSettings(settings => {
            const life = meetLife(settings, lifeId);
            const record = life && Object.hasOwn(life.meets ?? {}, sessionId) && life.meets[sessionId];
            const thread = record && life.phone?.threads?.[record.contactId];
            if (!thread) throw lifeMeetError('MEET_MISSING', '找不到这一段');
            const prior = thread.hotMessages.find(message => message.id === sessionId && message.capsule);
            if (prior) return prior.capsule;
            const segments = record.segments ?? [];
            const last = segments.at(-1);
            const summary = record.summary || segments.map(segment => segment.capsule).filter(Boolean).join('\n');
            const excerpt = record.excerpt || clean(last?.display).match(/[^。！？!?\r\n]+[。！？!?]?/)?.[0].trim().slice(0, 100);
            const text = summary || excerpt;
            if (!text || !last) throw lifeMeetError('MEET_EMPTY', '这场还没有写好的段落');
            const capsule = { text, ...(!summary && { excerpt: true }), firstFloor: segments[0].userIndex,
                lastFloor: last.floor, candidates: segments.map(({ floor, swipeId }) => ({ floor, swipeId })) };
            thread.hotMessages.push({ id: sessionId, from: record.contactId, kind: 'text', text, capsule,
                createdAt: clock.now(), visibility: 'private', deliveryState: 'read', origin: 'live' });
            return capsule;
        });
        await host.save?.flush?.();
        bus.emit('message:added', { lifeId, messageId: sessionId });
        return capsule;
    }

    return {
        listMeets, removeLocked, collectLocked,
        removeMeet: args => withMeetLock(() => removeLocked(args)),
        collectMeet: args => withMeetLock(() => collectLocked(args)),
    };
}
