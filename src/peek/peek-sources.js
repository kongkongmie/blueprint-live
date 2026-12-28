// 写手机内容要带的资料：人设、正文、你们的私聊、约定和 TA 发过的动态。心声、没拆的信、没还的日记都不带。
import { brainFeaturePersona } from '../core/brain-feature.js';
import { dossierFor, ownStory, quietGroups } from '../memory/dossier-source.js';
import { labeled, renderTemplate, resolvePrompt } from '../memory/prompts.js';
import { readStoryForContact, isPhoneOnly } from '../core/contact-world.js';
import { effectiveState } from '../core/story-guard.js';
import { resolveContactProfile } from '../memory/card-cleaner.js';
import { messageLine } from '../memory/message-format.js';
import { appLabel } from '../social/feed-names.js';
import { resolveZoneParts } from '../realtime/clocks.js';

const delivered = new Set(['sent', 'delivered_busy', 'delivered_asleep']);
/** 真正发出去、对方看得到的私聊。 */
export const sentDM = (thread, contactId) => (thread?.hotMessages ?? []).filter(m =>
    (m.from === 'me' || m.from === contactId) && (delivered.has(m.deliveryState) || m.deliveryState == null)
    && !['sep', 'system_note'].includes(m.kind));

export async function readPeekSources(ctx, { contact, key, chatId, user, assertSame }) {
    const settings = ctx.getSettings(), view = ctx.getComposedState(chatId), contactId = contact.id;
    const { rows, story, inHome } = isPhoneOnly(contact) ? { rows: [], story: null, inHome: false }
        : await readStoryForContact(ctx.host, contact, settings.rules.storyHistory);
    assertSame();
    const effective = rows.length || inHome ? effectiveState(view, rows, { currentChatId: contact.homeChat?.chatId ?? chatId }) : view;
    const profile = resolveContactProfile(contact), dossier = dossierFor(view, contact);
    const recent = sentDM(effective.threads[contactId], contactId).slice(-20).map(m => messageLine(m, contact.name, user));
    const agreements = effective.agreements.filter(a => a.withContactId === contactId && a.state === 'active')
        .map(a => [a.text, a.whenText, a.whereText].filter(Boolean).join('｜'));
    const alt = p => p.author?.kind === 'alt' && p.author.key === contactId;
    const posts = (view.feed?.posts ?? []).filter(p => alt(p) || p.author?.kind === 'contact' && p.author.contactId === contactId)
        .slice(-12).map(p => [appLabel(view.feed, p.app) + (alt(p) ? '小号（别人不知道是 TA）' : ''), p.topic, p.text,
            ...(p.images ?? []).map(image => image.desc)].filter(Boolean).join('｜'));
    const block = (name, items) => labeled(settings, name, items.filter(Boolean).join('\n'), '\n');
    const now = resolveZoneParts(ctx.clock.now(), { offsetMinutes: ctx.offsetMinutes });
    return {
        clock: story?.time || `${now.dateStr} ${now.clock}`,
        archive: [
            `联系人：${contact.name}\n用户：${user}`,
            block('persona', [brainFeaturePersona(ctx, contact) || profile.persona]), block('world', [dossier.world]),
            block('history', [dossier.prior]), block('relations', [dossier.relations, contact.relationships?.toUser, ownStory(dossier)]),
            block('peekGroups', quietGroups(effective, contact)), block('transcript', recent), block('agreements', agreements),
            block('storyRecent', [story?.time, story?.plot || story?.scene, story?.megaTail,
                ...(story?.chatHistory ?? []).map(row => `${row.speaker}：${row.text}`)]),
            block('feed', posts),
            dossier.ifSetting && renderTemplate(resolvePrompt('if_setting', settings).text, { content: dossier.ifSetting }),
        ].filter(Boolean).join('\n\n'),
    };
}
