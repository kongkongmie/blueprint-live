import { rememberRows } from '../../../src/ui/patch-thread.js';
import { previewFace } from './avatar/box.js';
import { chatSearch } from './chat/search.js';
import { chatInfo } from './chat/chat-info.js';
import { contactProfile } from './contact-profile.js';
import { chatBondHandlers } from './bond/chat.js';
import { isBatching } from '../../../src/apps/chat-flow.js';
import { createChatController } from '../../../src/apps/chat-controller.js';
import { empty, go, heading } from '../parts.js';
import { callPage } from './call.js';
import { stayPage } from './stay.js';
import { createMessageSelect } from './message-select.js';
import { photoActions } from './draw.js';
import { openMeetSheet } from './meet-sheet.js';
import { wire } from './shared.js';
import { lifePage, watchWeather } from './life-meet.js';
import { agreementHandlers } from './chat/agreement-ledger.js';
import { headerHandlers } from './chat/chat-header.js';
import { composeHTML, mountComposer, createComposerFlow, composerHandlers, composerEvents } from './chat/composer.js';
import { createFeedAttachment } from './chat/feed-attachment.js';
import { meetingHandlers } from './chat/meeting-actions.js';
import { bindMessageActions, createRetractionObserver } from './chat/message-actions.js';
import { createThreadRenderer } from './chat/message-thread.js';
import { bindThreadRefresh } from './chat/thread-refresh.js';
import { eavesdrop } from './eavesdrop.js';

function createChatScreen() {
    const clearedPosts = new WeakSet();
    const pending = new WeakMap();
    const lastRead = new WeakMap();
    return function chat(el, ctx, route) {
        const { data, ui } = ctx;
        const id = route.contact;
        if (data.getContact(id)?.withUser === false) return eavesdrop(el,ctx,{path:"eavesdrop/"+id});
        if (data.floor?.status?.().unsupportedGroup) {
            el.innerHTML = heading({ back: 'list', title: '群聊', mode: ctx.theme.mode })
                + empty({ title: '同层手机暂不支持酒馆原生群聊', desc: '请在单人正文的手机通讯录中发起群聊。' });
            wire(el, {});
            return;
        }
        const life = data.context?.get?.().type === 'life' && data.lifeMeet;
        if (route.path?.endsWith('/profile') && id) return contactProfile(el, ctx, id);
        const cards = new Map();
        const page = { el, ctx, route, data, ui, id, life, cards, lastRead, meeting: undefined, refreshBody: () => {}, experiences: [] };
        const path = 'chat/' + id;
        const returnToChat = intent => {
            pending.set(data, intent);
            try { ui.navigate(path); } finally { pending.delete(data); }
        };
        if (route.path?.endsWith('/search') && id) return chatSearch(page, (msgId, shards) => returnToChat({ msgId, shards }));
        if (route.path?.endsWith('/info') && id) {
            page.startSelection = () => returnToChat({ select:true });
            page.ctl = createChatController(data, id);
            ui.onLeave(() => { page.gone = true; page.ctl.dispose(); });
            page.select = createMessageSelect(ctx, { el, id, refresh: () => page.refreshBody() });
            page.editable = () => !!data.chatEdit?.available(id);
            ui.onRefresh(() => page.refreshBody());
            return chatInfo(page);
        }
        if (life && id) {
            const [, , sub, ref] = (route.path || '').split('/');
            if (sub === 'pages') {
                wire(el, {});
                const saved = lastRead.get(data);
                const card = ref && (data.getMessages(id).find(m => m.id === ref) ??
                    (saved?.lifeId === data.context.get().lifeId && saved.contact === id ? saved.card : null));
                if (ref && (card?.id !== ref || !card.capsule?.candidates)) {
                    const record = data.lifeMeet.listMeets({ lifeId: data.context.get().lifeId, contactId: id })
                        .find(entry => entry.sessionId === ref);
                    if (!record) return ui.navigate('chat/' + id);
                    return lifePage(el, ctx, id, { id: ref, createdAt: record.at, capsule: { excerpt: true, text: record.summary } });
                }
                return lifePage(el, ctx, id, card);
            }
            if (sub === 'call' && data.isEnabled()) return callPage(el, ctx, id);
            if (sub === 'stay' && data.isEnabled()) return stayPage(el, ctx, id);
            watchWeather(el, ctx);
            let gone = false;
            ui.onLeave(() => { gone = true; });
            data.lifeMeet.status().then(status => {
                if (gone || !status.sessionId || status.contactId !== id || status.lifeId !== data.context.get().lifeId) return;
                page.meeting = status;
                compose.hidden = true;
                compose.inert = true;
                const label = status.phase === 'recovery' ? '上次有一段没写完，点这里处理' : '正在线下，点这里接着写';
                const button = el.ownerDocument.createElement('button');
                button.type = 'button';
                button.className = 'lv-compose lv-meet-compose';
                button.dataset.act = 'resume-meet';
                button.setAttribute('aria-label', label);
                const placeholder = el.ownerDocument.createElement('span');
                placeholder.textContent = label;
                button.append(placeholder);
                compose.after(button);
                page.refreshBody();
            }).catch(() => {});
        }
        const locked = () => {
            if (page.meeting) return true;
            const f = data.floor?.status?.();
            return f?.unsupportedGroup || f?.historical || (f?.gated && f.readOnly);
        };
        if (!id) {
            el.innerHTML = `${heading({ back: 'list', title: '单聊', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll">${empty({ title: '还没有聊天对象', desc: '先在通讯录加一位朋友。', actionHTML: go('contacts', '打开通讯录', 'lv-paperbtn') })}</div>`;
            wire(el, {});
            return;
        }
        const attachment = createFeedAttachment(page, clearedPosts);
        const { chatData, clearPost } = attachment;
        const memory = ui.pageMemory?.(path) ?? {};
        const intent = pending.get(data);
        if (intent?.shards) memory.shards = intent.shards;
        const loadedShards = memory.shards ??= new Map();
        const valid = new Set(data.getArchiveShards?.(id).map(s => s.seq));
        for (const seq of loadedShards.keys()) if (!valid.has(seq)) loadedShards.delete(seq);
        const ctl = createChatController(chatData, id, { loadedShards, onChange: why => ui.refreshChat?.(why) });
        ui.onLeave(() => ctl.dispose());
        const batching = () => isBatching(data);
        if (!locked() && data.isEnabled() && !data.floor?.status?.().generating) ctl.act('read');
        const select = createMessageSelect(ctx, { el, id, refresh: () => page.refreshBody() });
        const scrollDown = () => { const t = el.querySelector('.lv-thread'); if (t) t.scrollTop = t.scrollHeight; };
        const editable = () => !!data.chatEdit?.available(id);
        Object.assign(page, { ctl, batching, select, locked, scrollDown, editable });
        const bodyHTML = createThreadRenderer(page);
        const v0 = ctl.view(), body0 = bodyHTML(v0);
        el.innerHTML = composeHTML(page, v0, body0);
        page.bodyEl = el.querySelector('[data-region=body]');
        rememberRows(page.bodyEl, '.lv-thread');
        const composer = mountComposer(page, v0, attachment);
        const { compose } = composer;
        bindThreadRefresh(page, v0, bodyHTML, composer, createRetractionObserver(page));

        const meetSheet = () => openMeetSheet(ctx, ctl, id);
        const messageActions = bindMessageActions(page, composer);
        page.flow = createComposerFlow(page, composer);
        const handlers = {
            ...chatBondHandlers(page),
            ...photoActions(ctx),
            'face-view': msgId => previewFace(ctx, ctl.view().items.find(it => it.msg?.id === msgId)?.msg),
            ...messageActions,
            ...headerHandlers(page),
            ...select.handlers,
            ...composerHandlers(page, composer, clearPost),
            'load-more': () => ctl.act('loadMore'),
            ...agreementHandlers(page),
            ...meetingHandlers(page, meetSheet),
        };
        const readActions = new Set(['face-view', 'jump', 'open-mail', 'open-diary', 'round', 'resume-meet', 'reread', 'profile', 'chat-more', 'person', 'experience', 'floor-latest', 'visit', 'review-retraction', 'recap', 'load-more', 'ledger', 'open-share', 'stay-record']);
        wire(el, Object.fromEntries(Object.entries(handlers).map(([key, run]) =>
            [key, (...args) => { if (readActions.has(key) || !locked()) return run(...args); }])), composerEvents(page, composer));
        if (intent?.msgId) handlers.jump(intent.msgId);
        if (intent?.select) select.enter();
        if (route.id === 'meet') ui.afterRender = meetSheet;
    };
}

export const chat = createChatScreen();
