// 果农：主脑手机里的第二位，存在 settings.brain。聊天走普通私聊，资料页没写人设时用 farmer_persona 那条。
import { renderTemplate, resolvePrompt } from '../memory/prompts.js';
import { EMPTY_DOSSIER } from '../memory/dossier-source.js';
import { safeImageSrc } from '../media/sanitize.js';
import { createContact, createThread } from '../storage/schema.js';
import { replayFaces, setFace } from './avatar/state.js';
import { LiveError } from './errors.js';

export const FARMER = 'farmer';
const NAME = '果农';
const namesOf = contacts => ({ farmerName: contacts?.[FARMER]?.name ?? NAME, brainName: contacts?.brain?.name ?? '主脑' });
const textOf = (settings, id, vars) => renderTemplate(resolvePrompt(id, settings).text, vars);

/** 主脑那部手机里给果农安个位置；移走了就不再安。 */
export function seatFarmer(phone) {
    if (phone.farmerAway) { delete phone.contacts[FARMER]; return; }
    phone.contacts[FARMER] ??= createContact({ id: FARMER, name: NAME, isFarmer: true, source: FARMER, personaSource: 'phone', worldMode: 'parallel' });
    phone.threads[FARMER] ??= createThread(FARMER);
    // 互相认识，朋友圈里才看得到对方的评论
    for (const [from, to] of [[FARMER, 'brain'], ['brain', FARMER]]) {
        const relationships = phone.contacts[from].relationships ??= { toUser: '', toOthers: {} };
        (relationships.toOthers ??= {})[to] ??= '老朋友，也是同行';
    }
}
export const farmerMissing = phone => !phone.farmerAway && !phone.contacts?.[FARMER];

/** 请求用的那份：补上默认人设和「和主脑是什么关系」。只改视图，不进存档。 */
export function dressFarmer(view, settings) {
    const contact = view.contacts[FARMER];
    if (!contact) return view;
    const names = namesOf(view.contacts);
    contact.personaCard = contact.personaCard?.trim() || textOf(settings, 'farmer_persona', names);
    contact.dossier = { ...EMPTY_DOSSIER, relations: textOf(settings, 'farmer_bond', names), ready: true };
    return view;
}

export function createFarmer(ctx, { scope, ensure, changed }) {
    const { store, kernel, clock, bus, getSettings } = ctx;
    const defaultPersona = contacts => textOf(getSettings(), 'farmer_persona', namesOf(contacts));
    const get = () => {
        const phone = scope.getPhoneState(), contact = phone?.contacts[FARMER], thread = contact && phone.threads[FARMER];
        return { id: FARMER, isFarmer: true, here: !phone?.farmerAway, name: contact?.name ?? phone?.farmerAway?.contact?.name ?? NAME,
            avatar: contact ? replayFaces({ [FARMER]: { ...contact } }, phone.threads)[FARMER].avatar ?? '' : '',
            persona: contact?.personaCard?.trim() || defaultPersona(phone?.contacts), voice: contact?.chatVoice ?? '', unread: thread?.unreadCount ?? 0 };
    };
    const tell = extra => { bus.emit('contact:changed', { contactId: FARMER, ...extra }); changed(); };
    const api = {
        get,
        async update({ name, avatar, persona, voice } = {}) {
            kernel.guard();
            const before = defaultPersona(scope.getPhoneState()?.contacts), face = get().avatar;
            await store.mutateSettings(settings => {
                const contact = ensure(settings).contacts[FARMER];
                if (!contact) throw new LiveError('rejected', '果农不在这部手机里');
                contact.profileUpdatedAt = clock.now();
                if (typeof name === 'string' && name.trim()) contact.name = name.trim().slice(0, 40);
                // 没动过的默认人设不存，后台改了词条照样跟上
                if (typeof persona === 'string') contact.personaCard = persona.trim() === before.trim() ? '' : persona.trim();
                if (typeof voice === 'string') contact.chatVoice = voice;
                if (typeof avatar === 'string' && avatar !== face) setFace(contact, safeImageSrc(avatar), clock.now());
            });
            tell();
            return get();
        },
        /** 移走：聊天和设定收着，请回来时原样还在。 */
        async remove() {
            kernel.guard();
            await ctx.cadence.drop(FARMER, new Error('果农已移走'));
            await store.mutateSettings(settings => {
                const phone = ensure(settings), contact = phone.contacts[FARMER];
                if (!contact) return;
                phone.farmerAway = { at: clock.now(), contact };
                delete phone.contacts[FARMER];
                phone.threads[FARMER].unreadCount = 0;
            });
            tell({ deleted: true });
        },
        async invite() {
            kernel.guard();
            await store.mutateSettings(settings => {
                const phone = ensure(settings), away = phone.farmerAway;
                if (!away) return;
                delete phone.farmerAway;
                if (away.contact) phone.contacts[FARMER] = away.contact;
                seatFarmer(phone);
            });
            tell();
            return get();
        },
    };
    return {
        api,
        /** 主脑聊天里带的一句。 */
        note: tpl => scope.getPhoneState()?.contacts[FARMER] && tpl('farmer_to_brain', namesOf(scope.getPhoneState().contacts)),
        /** 刷动态时带的一段；不在就是空的。view 里的人设已经补好。 */
        feedNote(view) {
            const contact = view.contacts[FARMER];
            return contact ? textOf(getSettings(), 'farmer_feed', { ...namesOf(view.contacts), persona: [contact.personaCard, contact.chatVoice].filter(Boolean).join('\n') }) : '';
        },
    };
}
