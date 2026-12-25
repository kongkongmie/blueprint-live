import { newId } from './uuid.js';
import { stripThinking } from '../memory/line-protocol.js';
import { buildTask } from '../memory/request.js';
import { resolveContactProfile } from '../memory/card-cleaner.js';
import { cleanMeetText, lifeMeetError } from './life-meet.js';
import { stageText } from '../memory/stage-format.js';
import { messageLine } from '../memory/message-format.js';
import { labeled } from '../memory/prompts.js';

const publicText = value => stageText(cleanMeetText(value), { self: true }).mes;
const fieldsOf = (value, fallback = '') => ({
    name: String(value?.name ?? fallback).trim().slice(0, 100),
    description: String(value?.description ?? '').trim().slice(0, 12000),
    personality: String(value?.personality ?? '').trim().slice(0, 4000),
    scenario: String(value?.scenario ?? '').trim().slice(0, 4000),
    firstMessage: String(value?.firstMessage ?? '').trim().slice(0, 6000),
});

export function createLifeCard({ me, host, kernel, store, subApi, bus }) {
    function lookup(lifeId, contactId) {
        kernel.guard();
        const life = store.getSettings().lives?.[lifeId];
        const contact = Object.hasOwn(life?.phone.contacts ?? {}, contactId) && life.phone.contacts[contactId];
        if (!contact) throw lifeMeetError('CONTACT_MISSING', '找不到这段人生的联系人');
        return { life, contact };
    }

    async function draft({ lifeId, contactId, signal }) {
        const { life, contact } = lookup(lifeId, contactId);
        if (!subApi.status({ manual: false }).configured) throw lifeMeetError('SUBAPI_UNCONFIGURED', '做角色卡要先接好模型');
        signal?.throwIfAborted();
        const deck = resolveContactProfile(contact);
        const thread = life.phone.threads[contactId];
        const settings = store.getSettings(), userName = me(lifeId).name;
        // 设定和聊天各有份额，设定再长也留得下最近的聊天
        const part = (label, items, max) => {
            const text = items.map(publicText).filter(Boolean).join('\n');
            return text && labeled(settings, label, max < 0 ? text.slice(max) : text.slice(0, max), '\n');
        };
        const material = ['名字：' + contact.name,
            part('persona', [deck.persona], 6000), part('world', [deck.world], 2000), part('history', [deck.history], 2000), part('relations', [deck.relations], 800),
            part('extraCards', [...deck.loreEntries, ...deck.customCards].map(card => card.content), 3000),
            part('relationText', [thread?.relationNow?.text], 400),
            part('softSummaries', (thread?.softSummaries ?? []).slice(-8).map(summary => summary.diaryText), -2400),
            part('transcript', (thread?.hotMessages ?? []).filter(m => !['pending', 'failed'].includes(m.deliveryState)).slice(-24)
                .map(m => messageLine(m, contact.name, userName || undefined)), -4000),
        ].filter(Boolean).join('\n');
        const { messages } = buildLifeCardRequest(settings, { material, charName: contact.name, userName });
        const result = await subApi.request({ manual: false, purpose: 'life-card', priority: 'interactive', signal, messages });
        signal?.throwIfAborted();
        lookup(lifeId, contactId);
        let parsed;
        try { parsed = readLifeCardObject(result.text); }
        catch { throw lifeMeetError('CARD_DRAFT_INVALID', '模型没写出能用的角色卡，再试一次'); }
        const fields = fieldsOf(parsed, contact.name);
        if (!fields.name || !fields.description) throw lifeMeetError('CARD_DRAFT_INVALID', '角色卡草稿缺少名字或描述');
        return { draftId: newId(host.window.crypto), fields };
    }

    async function save({ lifeId, contactId, draftId, fields, confirm = false }) {
        if (confirm !== true) throw lifeMeetError('CARD_CONFIRM', '存卡需要明确确认');
        if (typeof draftId !== 'string' || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(draftId)) {
            throw lifeMeetError('CARD_DRAFT_INVALID', '缺少草稿编号');
        }
        lookup(lifeId, contactId);
        const card = fieldsOf(fields);
        if (!card.name || !card.description) throw lifeMeetError('CARD_DRAFT_INVALID', '角色卡缺少名字或描述');
        if (host.cards) {
            const avatar = 'Live-' + draftId + '.png';
            await store.mutateSettings(settings => {
                const target = settings.lives?.[lifeId]?.phone.contacts[contactId];
                if (!target) throw lifeMeetError('CONTACT_MISSING', '找不到这段人生的联系人');
                const cards = settings.localCards ??= {};
                if (target.cardAvatar === avatar && cards[avatar]) return;
                if (cards[target.cardAvatar]) throw lifeMeetError('CARD_ALREADY_BOUND', '这个联系人已有角色卡');
                if (cards[avatar]) throw lifeMeetError('CARD_DRAFT_INVALID', '草稿编号已使用');
                cards[avatar] = { ...card, first_mes: card.firstMessage, avatar, avatarUrl: '' };
                target.cardAvatar = avatar;
            });
            bus.emit('lives:changed', { lifeId });
            return { cardAvatar: avatar };
        }
        const locks = host.window?.navigator?.locks;
        if (!locks || !host.lifeMeet?.saveCard) throw lifeMeetError('HOST_ONLY', '请在酒馆宿主页存卡');
        // 同一联系人跨标签页排队。断线后带同一草稿编号重试，由宿主确认该文件属于本次操作。
        return locks.request('blueprint-live-card:' + lifeId + ':' + contactId, {}, async () => {
            const { contact } = lookup(lifeId, contactId);
            const expected = 'Live-' + draftId + '.png';
            if (contact.cardAvatar === expected) return { cardAvatar: expected };
            if (contact.cardAvatar && host.lifeMeet.hasCard(contact.cardAvatar)) throw lifeMeetError('CARD_ALREADY_BOUND', '这个联系人已有角色卡');
            const avatar = await locks.request('blueprint-live-card-file:' + draftId, {}, () =>
                host.lifeMeet.saveCard({ draftId, marker: JSON.stringify([lifeId, contactId, draftId]), card }));
            await store.scoped(lifeId).mutatePhone(phone => {
                const target = phone.contacts[contactId];
                if (!target || target.cardAvatar !== contact.cardAvatar) throw lifeMeetError('CONTACT_CHANGED', '存卡期间联系人资料已变化');
                target.cardAvatar = avatar;
            });
            bus.emit('lives:changed', { lifeId });
            return { cardAvatar: avatar };
        });
    }

    return { draft, save };
}

export function buildLifeCardRequest(settings, { material, ...names }) {
    return buildTask(settings, 'card', { source: () => material, task: tpl => tpl('life_card_draft') }, names);
}

export function readLifeCardObject(raw) {
    const text = stripThinking(raw);
    for (let start = text.indexOf('{'); start >= 0; start = text.indexOf('{', start + 1)) {
        let quoted = false, escaped = false, depth = 0;
        for (let i = start; i < text.length; i++) {
            const ch = text[i];
            if (quoted) {
                if (escaped) escaped = false;
                else if (ch === '\\') escaped = true;
                else if (ch === '"') quoted = false;
            } else if (ch === '"') quoted = true;
            else if (ch === '{') depth++;
            else if (ch === '}' && --depth === 0) {
                try {
                    const value = JSON.parse(text.slice(start, i + 1));
                    if (typeof value.description === 'string') return value;
                } catch { /* 继续查找完整的草稿对象 */ }
                break;
            }
        }
    }
    throw new Error('缺少角色卡对象');
}
