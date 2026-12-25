import { renderPeekNotice, labeled } from '../memory/prompts.js';
import { LiveError } from '../core/errors.js';
import { readStoryForContact, isPhoneOnly } from '../core/contact-world.js';
import { effectiveState } from '../core/story-guard.js';
import { clockText } from '../memory/relative-time.js';
import { resolveContactProfile } from '../memory/card-cleaner.js';
import { describeMessagePlain, messageLine } from '../memory/message-format.js';
import { buildTask } from '../memory/request.js';
import { resolvePrompt } from '../memory/prompts.js';
import { createThread, makeId } from '../storage/schema.js';
import { readReplyMetadata } from '../transport/adapters/reply-metadata.js';
import { parsePeekOutput, PEEK_LABELS, PEEK_SECTIONS, visiblePeekSections } from './peek-protocol.js';

const reject = message => { throw new LiveError('rejected', message); };
const chatKey = contact => contact?.homeChat?.chatId ?? '';
const cacheAt = (contact, key = chatKey(contact)) => Object.hasOwn(contact?.peek ?? {}, key) ? contact.peek[key] : null;
const missingSections = sections => PEEK_SECTIONS.filter(key => !Object.hasOwn(sections, key));
const delivered = new Set(['sent', 'delivered_busy', 'delivered_asleep']);
const sentDM = (thread, contactId) => (thread?.hotMessages ?? []).filter(m =>
    (m.from === 'me' || m.from === contactId) && (delivered.has(m.deliveryState) || m.deliveryState == null)
    && !['sep', 'system_note'].includes(m.kind)).slice(-20);

export function createPeekService(ctx, random = Math.random) {
    const { host, store, clock, bus, kernel, getSettings, getComposedState, subApi, offsetMinutes } = ctx;
    const requests = new Map();
    const userName = () => ctx.me().name || '用户';
    const emit = (op, contactId, key) => bus.emit('peek:changed', { op, contactId, chatId: key || null });
    // 同层接管的联系人，缓存跟当前楼层与候选走。
    const floorFor = contactId => (store.getLifeId() == null && ctx.floor?.peek.owns(contactId) ? ctx.floor.peek : null);

    function snapshot(contactId) {
        const phone = store.getPhoneState();
        const contact = phone.contacts[contactId];
        const layer = floorFor(contactId);
        const entry = layer ? layer.entry(contactId) : cacheAt(contact);
        if (!entry) return null;
        const user = userName();
        const sections = visiblePeekSections(entry.sections, user);
        const messages = sentDM((layer ? getComposedState() : phone).threads[contactId], contactId).map(msg => ({
            id: msg.id, from: msg.from, kind: msg.kind, text: describeMessagePlain(msg),
            at: msg.createdAt, time: msg.displayTime || msg.storyTime || (msg.createdAt != null ? clockText(msg.createdAt, offsetMinutes) : ''),
        }));
        return {
            at: entry.at, sections: structuredClone(sections), viewed: [...entry.viewed],
            missing: missingSections(entry.sections),
            realConversation: { name: sections.remarks?.user || user, messages },
        };
    }

    function target(contactId) {
        kernel.guard();
        const phone = store.getPhoneState();
        const contact = Object.hasOwn(phone.contacts, contactId) ? phone.contacts[contactId] : null;
        if (!contact || contact.isBrain || phone.threads[contactId]?.kind === 'group') reject('找不到可查手机的私聊联系人');
        return { contact, key: chatKey(contact) };
    }

    function mutate(contactId, key, fn) {
        return store.mutatePhone(phone => {
            kernel.guard();
            const contact = phone.contacts[contactId];
            if (!contact || chatKey(contact) !== key) reject('联系人的正文存档已变更');
            return fn(phone, contact, cacheAt(contact, key));
        });
    }

    async function request(op, contactId, contact, key, requested) {
        const layer = floorFor(contactId);
        layer?.assertWritable();
        const signature = layer?.signature();
        const chatId = host.getChatId?.();
        const settings = getSettings();
        const view = getComposedState(chatId);
        const { rows, story, inHome } = isPhoneOnly(contact) ? { rows: [], story: null, inHome: false }
            : await readStoryForContact(host, contact, settings.rules.storyHistory);
        const checkContext = () => {
            if (host.getChatId?.() !== chatId || target(contactId).key !== key) reject('聊天已切换，请重新打开查手机');
        };
        checkContext();
        const effective = rows.length || inHome ? effectiveState(view, rows, { currentChatId: key || chatId }) : view;
        const profile = resolveContactProfile(contact);
        const user = userName();
        const recent = sentDM(effective.threads[contactId], contactId).map(m => messageLine(m, contact.name, user));
        const agreements = effective.agreements.filter(a => a.withContactId === contactId && a.state === 'active')
            .map(a => [a.text, a.whenText, a.whereText].filter(Boolean).join('｜'));
        const alt = p => p.author?.kind === 'alt' && p.author.key === contactId;
        const posts = (view.feed?.posts ?? []).filter(p => alt(p) || p.author?.kind === 'contact' && p.author.contactId === contactId)
            .slice(-12).map(p => [alt(p) ? '微博小号（别人不知道是 TA）' : p.app === 'weibo' ? '微博' : '朋友圈', p.topic, p.text,
                ...(p.images ?? []).map(image => image.desc)].filter(Boolean).join('｜'));
        const block = (key, items) => labeled(settings, key, items.filter(Boolean).join('\n'), '\n');
        const archive = [
            `联系人：${contact.name}\n用户：${user}`,
            block('persona', [profile.persona]), block('world', [profile.world]),
            block('history', [profile.history]), block('relations', [profile.relations, contact.relationships?.toUser]),
            block('transcript', recent), block('agreements', agreements),
            block('storyRecent', [story?.time, story?.plot || story?.scene, story?.megaTail,
                ...(story?.chatHistory ?? []).map(row => `${row.speaker}：${row.text}`)]),
            block('feed', posts),
        ].filter(Boolean).join('\n\n');
        const { messages } = buildPeekRequest(settings, { requested, user, charName: contact.name, archive });
        const result = await subApi.request({ messages, purpose: 'peek', priority: 'interactive', manual: true });
        const truncated = /^(length|max_tokens)$/i.test(readReplyMetadata(result).finishReason ?? '');
        const sections = parsePeekOutput(result.text, { truncated, requested });
        const merge = previous => {
            const merged = { ...(op === 'complete' ? previous?.sections : null), ...sections };
            const visible = visiblePeekSections(merged, user);
            // 只缓存本轮落地的分区，模型冒写的用户会话连缓存也不留。
            for (const section of ['wechat', 'chats']) {
                if (Object.hasOwn(merged, section)) merged[section] = visible[section];
            }
            return merged;
        };
        if (layer) {
            checkContext();
            await layer.save(contactId, merge(layer.entry(contactId)), signature);
        } else await mutate(contactId, key, (_phone, current, previous) => {
            checkContext();
            const merged = merge(previous);
            current.peek = { ...current.peek, [key]: {
                at: clock.now(),
                sections: merged,
                viewed: previous?.viewed ?? [],
                returned: op === 'generate' ? false : previous?.returned ?? false,
                notices: previous?.notices ?? [],
            } };
        });
        emit(op, contactId, key);
        return snapshot(contactId);
    }

    async function generate(op, contactId) {
        const { contact, key } = target(contactId);
        const layer = floorFor(contactId);
        const id = JSON.stringify([contactId, key, layer?.signature()]);
        const pending = requests.get(id);
        if (pending) {
            if (op === pending.op) return pending.result;
            throw new LiveError('busy', '正在生成手机内容');
        }
        const cached = layer ? layer.entry(contactId) : cacheAt(contact, key);
        if (op === 'generate' && cached) {
            if (cached.returned && !layer) {
                await mutate(contactId, key, (_phone, _contact, entry) => { if (entry) entry.returned = false; });
                emit(op, contactId, key);
            }
            return snapshot(contactId);
        }
        const requested = op === 'complete' ? missingSections(cached?.sections ?? {}) : PEEK_SECTIONS;
        if (!requested.length) return snapshot(contactId);
        const result = request(op, contactId, contact, key, requested);
        requests.set(id, { op, result });
        try { return await result; }
        finally { requests.delete(id); }
    }

    return {
        api: {
            get: snapshot,
            generate: contactId => generate('generate', contactId),
            refresh: contactId => generate('refresh', contactId),
            complete: contactId => generate('complete', contactId),
            async markViewed(contactId, section) {
                const { key } = target(contactId);
                if (!PEEK_SECTIONS.includes(section)) reject('未知查手机分区');
                const layer = floorFor(contactId);
                if (layer) {
                    kernel.guard();
                    if (await layer.markViewed(contactId, section)) emit('view', contactId, key);
                    return snapshot(contactId);
                }
                const changed = await mutate(contactId, key, (_phone, _contact, entry) => {
                    if (!entry || entry.viewed.includes(section)) return false;
                    entry.viewed.push(section);
                    entry.returned = false;
                    return true;
                });
                if (changed) emit('view', contactId, key);
                return snapshot(contactId);
            },
            async putBack(contactId, { confess = false } = {}) {
                const { key } = target(contactId);
                const mode = getSettings().peek.notice;
                let roll;
                const layer = floorFor(contactId);
                if (layer) {
                    const done = await layer.putBack(contactId, { confess,
                        decide: () => mode === 'always' || (mode === 'sometimes' && random() < 0.5) });
                    if (done?.msgId) bus.emit('message:added', { threadId: contactId, msgId: done.msgId });
                    if (done) emit('putBack', contactId, key);
                    return done;
                }
                const now = clock.now();
                const actionId = makeId('peek', now);
                const result = await mutate(contactId, key, (phone, _contact, entry) => {
                    if (!entry || entry.returned) return null;
                    const viewed = entry.viewed;
                    const noticed = !confess && viewed.length > 0
                        && (mode === 'always' || (mode === 'sometimes' && (roll ??= random()) < 0.5));
                    let msgId = null;
                    if (noticed) entry.notices.push({ id: actionId, sections: viewed });
                    if (confess) {
                        msgId = actionId;
                        const thread = phone.threads[contactId] ??= createThread(contactId);
                        thread.hotMessages.push({
                            id: msgId, from: contactId, kind: 'system_note', text: '你告诉 TA 你看过 TA 的手机',
                            createdAt: now, displayTime: clockText(now, offsetMinutes), deliveryState: 'sent',
                            visibility: 'private', markedForStory: false, origin: 'live',
                        });
                    }
                    entry.viewed = [];
                    entry.returned = true;
                    return { noticed, confessed: !!msgId, msgId };
                });
                if (result?.msgId) bus.emit('message:added', { threadId: contactId, msgId: result.msgId });
                if (result) emit('putBack', contactId, key);
                return result;
            },
            onChange: handler => bus.on('peek:changed', handler),
        },
        readNotice(contact) {
            const pending = cacheAt(contact)?.notices ?? [];
            const sections = [...new Set(pending.flatMap(entry => entry.sections))].map(key => PEEK_LABELS[key]);
            return { key: chatKey(contact), ids: pending.map(entry => entry.id),
                text: renderPeekNotice(getSettings(), sections) };
        },
        consumeNotice(contact, notice) {
            const entry = cacheAt(contact, notice.key);
            if (entry) entry.notices = entry.notices.filter(item => !notice.ids.includes(item.id));
        },
    };
}

export function buildPeekRequest(settings, { requested = PEEK_SECTIONS, user, charName, archive }) {
    const sections = requested.map(section => resolvePrompt('peek_section_' + section, settings).text).join('\n');
    return buildTask(settings, 'peek', {
        source: () => archive,
        task: tpl => tpl('peek_phone', { sections }),
    }, { userName: user, charName });
}
