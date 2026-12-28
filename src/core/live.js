import { createBondApi } from './bond/api.js';
import { bondReason, publicBondPhone } from './bond/state.js';
import { PROMPT_LABELS } from '../../prompts/templates.js';
import { notebookOptions } from '../memory/notebook-ranking.js';
import { validateLayout } from '../memory/prompt-layout.js';
// 组合根：把内核、存储、记忆、传输、桥接接成一个 Live 实例，并给版式包 / App 一个 api（对应 界面\版式包接口草案 §5.3 的 P1 子集）。
// 版式包只拿 live.api：读用 get*，写用意图动作（全部校验、走串行写队列、发事件）。不要绕过它直改存档。
import { createPlaza } from '../plaza/client.js';
import { createBlueprintAdapter } from '../transport/adapters/blueprint-subapi.js';
import { createConnectionAdapter, createMainApiAdapter } from '../transport/adapters/connection-manager.js';
import { createSubApi } from '../transport/sub-api.js';
import { createBridge } from '../bridge/tavern-events.js';
import { readStoryContext } from '../memory/context-reader.js';
import { createAgreementLedger } from '../memory/agreements.js';
import { getUnsummarizedMessages, summarizeThread } from '../memory/soft-summary.js';
import { createScheduler } from '../realtime/scheduler.js';
import { createArrivals } from '../realtime/arrivals.js';
import { createMessageLocator } from './message-location.js';
import { createWeatherService } from '../realtime/weather.js';
import { createStore } from '../storage/store.js';
import { createRealClock } from './clock.js';
import { createKernel } from './lifecycle.js';
import { guardSessionHost, watchSaveSession } from './session-freeze.js';
import { createMeetFlow } from './meet.js';
import { createStoryGuard } from './story-guard.js';
import { composeState } from './state-view.js';
import { cardHolderIds, publicCardPhone, withoutCardHolders } from './card-contacts.js';
import { savesMoved } from '../storage/contact-saves.js';
import { createRegistry } from './registry.js';
import { createIdentity, createIdentityApi } from './identity.js';
import { createNotebookApi } from './api-notebook.js';
import { createFontApi } from './api-font.js';
import { createDressApi } from './dress/api.js';
import { createSavesApi } from './api-saves.js';
import { createContactsApi } from './api-contacts.js';
import { createDossierApi } from './dossier/api.js';
import { createContactLevelApi } from './contact-level.js';
import { createDraftsApi } from './api-drafts.js';
import { createStickersApi } from './api-stickers.js';
import { createShareApi } from './api-share.js';
import { createStickerLibrary } from '../stickers/library.js';
import { chatStickers } from '../stickers/sent.js';
import { createSearchService } from '../media/search.js';
import { createMessagesApi } from './api-messages.js';
import { createPaymentsApi } from './api-payments.js';
import { createFeedService } from '../social/feed-service.js';
import { createPeekService } from '../peek/peek-service.js';
import { createPromptsApi } from './api-prompts.js';
import { createProfileDeckApi } from './api-profile-deck.js';
import { createWorldApi } from './api-world.js';
import { createRetractions } from './retractions.js';
import { createCadenceModule } from './cadence-deps.js';
import { brainFeaturePersona } from './brain-feature.js';
import { BRAIN, createBrain } from './brain.js';
import { dressFarmer } from './farmer.js';
import { createAccount } from './account.js';
import { createFaceApi } from './face-api.js';
import { createFeats } from './feats.js';
import { createChatEdit } from './chat-edit.js';
import { createStoryRecordModule } from './api-story-record.js';
import { createStoryImportModule } from './api-story-import.js';
import { createArchiveModule } from './api-archive.js';
import { createLorePeople } from './lore-people.js';
import { prepareAvatar, prepareBackground, prepareBubbleSticker } from './avatar-upload.js';
import { BUBBLE_IMAGE } from '../ui/looks/bubble-recipe.js';
import { createVisionAdapter } from '../transport/adapters/vision.js';
import { createVisionApi, dropStaleKey } from './api-vision.js';
import { visibleSettings } from './visible-settings.js';
import { createVisionCaption } from './vision-caption.js';
import { createLinkCards } from './link-cards.js';
import { createFloorApi } from './api-floor.js';
import { createExperiencesApi } from './api-experiences.js';
import { createLifeVisits } from './bond/life-visits.js';
import { createLifeMeet } from './life-meet.js';
import { createCall } from './call.js';
import { createMail } from './mail.js';
import { createStay } from './stay.js';
import { createDiary } from './diary.js';
import { createDraw } from './draw.js';
import { createMorning } from './morning.js';
import { createDaily } from './daily/index.js';
import { createLifeStage } from './life-stage.js';
import { createStoryStart } from './life-story-start.js';
import { createLifeCard } from './life-card.js';
import { createLives } from './api-lives.js';
import { createImageCleanup } from './image-cleanup/index.js';
import { createLifeGroups } from './life-groups.js';
import { createEavesdrop } from './eavesdrop/index.js';
import { createDiagnostics, rememberErrors } from './diagnostics.js';
import { createUsage } from './usage.js';
import { createRequestLog } from './request-log.js';
import { createRoundsApi } from './api-rounds.js';
import { createPrivacyLock } from './privacy-lock.js';
import { createPowerSwitch } from './power-switch/index.js';
import { createPowerSaveApi } from './power-switch/save-api.js';
import { LINE_TEST_LIMIT } from '../transport/reply-limits.js';

export function createLive({ host, version = '', clock = createRealClock(), logger: baseLogger = console, maxTokens, budgetTokens = null, fetchImpl = null, offsetMinutes, peekRandom, dailyRandom, bondRandom, drawOptions, updates = null, crypto = host?.window?.crypto ?? globalThis.crypto } = {}) {
    const { rows: errors, logger } = rememberErrors(baseLogger, () => clock.now());
    const kernel = createKernel({ clock, logger });
    const bus = kernel.bus;
    ({ host, fetch: fetchImpl } = guardSessionHost(host, kernel, fetchImpl));
    const store = createStore({ host, logger, guardSession: kernel.guardSession, onEvent: (name, payload) => bus.emit(name, payload) });
    const registry = createRegistry({ bus });
    const getSettings = () => store.getSettings();
    const privacyLock = createPrivacyLock({ store, clock, bus, crypto, isEnabled: () => kernel.isEnabled() });
    bus.on('enabled:changed', ({ enabled }) => { if (!enabled) privacyLock.lock(); });

    let floorApi = null; // 同层：开着正文聊天时，手机的消息与时间来自当前楼层路径
    host.bindStore?.(store);
    const storyStore = store.story;
    const isStoryChat = () => !lifeMeet?.ownsChat() && !lifeMeet?.api.isDedicatedChat();
    function getStoryBase(chatId = host.getChatId?.()) {
        const phone = storyStore.getPhoneState();
        let chat = null;
        if (chatId != null) {
            try { chat = storyStore.getChatState(chatId); } catch { chat = null; }
        }
        return composeState({ phone, chat, home: host.getHomeChatRef?.() ?? null });
    }
    const lifeBase = id => { const scope = store.scoped(id); return composeState({ phone: scope.getPhoneState(), chat: scope.getChatState() }); };
    const getBaseState = chatId => store.getLifeId() == null ? getStoryBase(chatId) : lifeBase(store.getLifeId());
    // 认占位只看存档原件，别为了几个编号把整份视图展开。
    const show = (view, base, phone, isStory, keep) => {
        const hiddenCardIds = cardHolderIds(phone?.contacts ?? {}, base.appData, base.storyHome, isStory);
        if (keep) hiddenCardIds.delete(keep);
        return Object.assign(withoutCardHolders(view, hiddenCardIds), { hiddenCardIds });
    };
    function getStoryState(chatId = host.getChatId?.(), keep = null) {
        const base = getStoryBase(chatId);
        return show(floorApi?.overlay(base, chatId) ?? base, base, storyStore.getPhoneState(), true, keep);
    }
    // keep：换了开局还没收完的那一轮回信，写回原档时仍要看得见 TA。
    const getComposedState = (chatId = host.getChatId?.(), lifeId = store.getLifeId(), keep = null) => {
        if (lifeId == null) return getStoryState(chatId, keep);
        const base = lifeBase(lifeId);
        const view = show(base, base, store.scoped(lifeId).getPhoneState(), false);
        return lifeId === BRAIN ? dressFarmer(view, getSettings()) : view;
    };

    const imageVerdictIO = {
        getDirectMode: () => getSettings().api.modelImages.directMode,
        readVerdict: key => getSettings().imageVerdicts?.[key],
        writeVerdict: (key, canSee) => store.mutateSettings(s => { (s.imageVerdicts ??= {})[key] = canSee; }),
    };
    const adapters = {
        blueprint: createBlueprintAdapter({
            getBridge: () => host.getBlueprintBridge?.(),
            win: host.window,
            onProgress: p => bus.emit('transport:progress', p),
            getFollowAntiReview: () => !!getSettings().api?.followAntiReview,
            ...imageVerdictIO,
        }),
        connection: createConnectionAdapter({
            getService: () => host.getConnectionService?.(),
            getProfileId: () => getSettings().api.connectionProfileId,
            getSource: profile => host.getConnectionSource?.(profile),
            ...imageVerdictIO,
        }),
        direct: host.lines,
        main: createMainApiAdapter({ generateMain: host.generateMain?.bind(host) }),
        vision: createVisionAdapter({ host, getSettings, fetchImpl }),
    };
    const usage = createUsage({ store, clock, offsetMinutes, logger });
    const requestLog = createRequestLog({ enabled: () => getSettings().developerMode === true, secrets: () => [getSettings().api?.vision?.key, ...Object.values(getSettings().visionLines ?? {}).map(line => line?.key)] });
    const subApi = createSubApi({ kernel, getSettings, adapters, ...imageVerdictIO, onUsage: usage.note, onSent: requestLog.note });
    const ledger = createAgreementLedger({
        store, clock, getChatId: () => host.getChatId?.(),
        onChange: p => { bus.emit('agreement:changed', p); bus.emit('chronicle:changed', { agreementId: p.agreementId, status: 'active' }); },
    });
    const storyGuard = createStoryGuard({ kernel, host, store: storyStore, getState: getStoryState, clock, bus, isStoryChat });
    const bridge = createBridge({ kernel, host, store: storyStore, getState: getStoryState, getSettings, inStoryPhone: () => store.getLifeId() == null,
        isStoryChat, onStoryPrepared: messages => requestLog.notePrepared(messages, clock.now()), getNamePrompt: args => [ctx.api?.storyNamePrompt?.(args), floorApi?.bond.storyPrompt(args), floorApi?.visits.storyPrompt(args)].filter(Boolean).join('\n\n'), onGenerationStart: type => { storyGuard.noteGenerationStart(type); floorApi?.noteGeneration(type); } });
    const storyNow = () => {
        const chatId = host.getChatId?.();
        const rows = store.getLifeId() == null ? host.getChat?.() ?? [] : [];
        const story = readStoryContext(rows, {
            ...getSettings().rules.storyHistory, clean: host.cleanStory, chatId, summaryMetadata: store.getLifeId() == null ? host.getChatMetadata?.(chatId) : null,
        });
        return floorApi ? floorApi.adjustStory(story, rows) : story;
    };
    const weather = createWeatherService({
        store, kernel, clock, getSettings, bus, subApi, offsetMinutes,
        fetchImpl: fetchImpl ?? host.fetch,
        navigatorObj: host.window?.navigator,
        locationObj: host.window?.location,
    });
    let lifeApiEntered = false;
    let lifeMeet;
    // 正文手机（含酒馆群聊）里不跑任何后台请求；status 只认单人卡，群聊靠 gate 挡。
    const inStoryFloor = () => store.getLifeId() == null && !!(floorApi?.gate() || floorApi?.status().active);
    const me = createIdentity({ host, store });
    const scheduler = createScheduler({ me, kernel, host, store, getState: getComposedState, subApi, clock, bus, weather, getSettings, offsetMinutes, logger, featurePersona: (c, id) => brainFeaturePersona(ctx, c, id), isGated: () => host.storage?.readOnly || lifeMeet?.paused(store.getLifeId()) || store.getLifeId() == null && lifeApiEntered || inStoryFloor() });
    const stickers = createStickerLibrary({ registry, getSettings });
    const search = createSearchService({ host, kernel, store, getSettings, clock, offsetMinutes });
    const meetFlow = createMeetFlow({ store, clock, bus, host, kernel, storyNow: () => storyNow(), getState: getComposedState, weather, offsetMinutes });
    // 子模块共享的上下文；api 在末尾填入，供子模块之间互相调用（如 pokeContact → sendMessage）
    const ctx = {
        me,
        locateForMessage: createMessageLocator({ kernel, win: host.window, fetchImpl: fetchImpl ?? host.fetch }),
        host, fetchImpl, store, kernel, clock, bus, logger, registry, subApi, ledger, weather, scheduler, meetFlow, stickers, search,
        getSettings, getComposedState, getBaseState, inStoryPhone: () => store.getLifeId() == null, floorGate: threadId => store.getLifeId() == null && !!floorApi?.gate(threadId), floorAdjust: (story, rows) => (floorApi ? floorApi.adjustStory(story, rows) : story), storyNow, offsetMinutes, maxTokens, budgetTokens, api: null,
    };
    ctx.arrivals = createArrivals({ ...ctx, paused: id => lifeMeet.paused(id) });
    ctx.bond = createBondApi({ ...ctx, bondRandom, getFloor: () => floorApi?.bond });
    lifeMeet = ctx.lifeMeet = createLifeMeet({ ...ctx, stopPhone: async id => { await call.end(id); await stay.end(id); await ctx.cadence.cancelLife(id); await ctx.eavesdrop?.stopLife(id); } });
    const call = createCall(ctx);
    const mail = ctx.mail = createMail(ctx);
    const diary = ctx.diary = createDiary(ctx), lifeStage = createLifeStage(ctx, lifeMeet);
    lifeMeet.setHelpers({ localNovel: lifeStage.novel, digest: lifeStage.digest, ensureCard: createLifeCard(ctx) });
    const retractions = ctx.retractions = createRetractions(ctx);
    ctx.links = createLinkCards(ctx);
    ctx.vision = createVisionCaption(ctx, host.lines ? { resolve: () => host.lines.resolve({ purpose: 'vision' }), model: () => '' } : adapters.vision);
    ctx.social = createFeedService(ctx);
    const draw = createDraw(ctx, drawOptions);
    ctx.peek = createPeekService(ctx, peekRandom);
    const account = ctx.account = createAccount({ ...ctx, crypto });
    const feats = ctx.feats = createFeats(ctx);
    ctx.brain = createBrain(ctx);
    const stay = ctx.stay = createStay({ ...ctx, calling: () => { const now = call.api.get(); return !!now && now.phase !== 'ended'; } });
    const morning = ctx.morning = createMorning(ctx);
    const daily = ctx.daily = createDaily({ ...ctx, isStoryChat }, { random: dailyRandom });
    bus.on('brain:changed', ({ restored }) => { if (restored) ctx.brain.arm(); });
    const cadence = createCadenceModule(ctx);
    ctx.cadence = cadence;
    const archive = createArchiveModule(ctx);
    const storyCtx = { ...ctx, store: storyStore, getBaseState: getStoryBase, getComposedState: getStoryState, isStoryChat };
    const floor = createFloorApi(storyCtx);
    floorApi = floor;
    ctx.floor = storyCtx.floor = floor;
    ctx.eavesdrop = createEavesdrop(ctx);
    const storyRecord = createStoryRecordModule(storyCtx);
    const storyImport = createStoryImportModule(storyCtx);
    const lorePeople = ctx.lorePeople = createLorePeople(storyCtx, store);
    const lifeApi = createLives({ store, host, clock, bus, storyStart: createStoryStart(ctx), focusFloor: (index, enter) => enter ? floor.api.focus(index) : floor.api.status() });
    const clearInspection = () => { requestLog.api.clear(); subApi.clearDiagnostics(); };
    bus.on('device:restored', clearInspection);
    bus.on('save:notice', ({type}) => { if (['restored','frozen'].includes(type)) clearInspection(); });
    bus.on('context:changed', ({ type }) => {
        clearInspection();
        if (type === 'life') lifeApiEntered = true;
        scheduler.syncHeartbeat();
        if (store.getLifeId() != null && kernel.isEnabled()) void scheduler.tick().catch(error => logger.warn?.('[蓝图Live] 人生时钟更新失败', error));
    });
    kernel.registerModule(floor.module);
    kernel.registerModule(lifeMeet.module);
    kernel.registerModule(lifeStage.module);
    kernel.registerModule(call.module);
    kernel.registerModule(stay.module);
    kernel.registerModule(ctx.arrivals.module);
    kernel.registerModule(feats.module);
    kernel.registerModule(mail.module);
    kernel.registerModule(diary.module);
    kernel.registerModule(draw.module);
    kernel.registerModule(bridge);
    kernel.registerModule(cadence);
    kernel.registerModule(ctx.brain.module);
    kernel.registerModule(morning.module);
    kernel.registerModule(daily.module);
    kernel.registerModule(retractions.module);
    kernel.registerModule(storyGuard);
    kernel.registerModule(scheduler);
    kernel.registerModule(storyRecord.module);
    kernel.registerModule(storyImport.module);
    kernel.registerModule(archive.module);
    kernel.registerModule(lorePeople.module);
    let offPersona = null;
    kernel.registerModule({
        id: 'persona-watch',
        activate() {
            const type = host.eventTypes?.PERSONA_CHANGED ?? host.eventTypes?.SETTINGS_UPDATED;
            if (type) offPersona = host.on(type, () => bus.emit('world:changed', { userAvatar: true }));
        },
        deactivate() { offPersona?.(); offPersona = null; },
        dispose() { offPersona?.(); offPersona = null; },
    });
    kernel.registerModule({
        id: 'chat-watch',
        activate: () => {
            if (host.capabilities?.floor === false) return;
            kernel._offChat = host.on(host.eventTypes.CHAT_CHANGED, async () => {
                clearInspection(); store.invalidate();
                if (lifeMeet.hasSession() || !isStoryChat()) {
                    bridge.clear();
                    bus.emit('chat:switched', { chatId: host.getChatId() });
                    return;
                }
                cadence.syncSaves();
                if (savesMoved(storyStore.getPhoneState(), host.readSettings()?.phone)) {
                    // 选择在读快照时完成。即便刚打开空白档就离开，也要记住这一档。
                    try { await storyStore.mutatePhone(() => {}); }
                    catch (e) { logger.warn?.('[蓝图Live] 存档切换尚未保存', e); }
                }
                scheduler.syncHeartbeat();
                bus.emit('chat:switched', { chatId: host.getChatId() });
            });
        },
        deactivate: () => { kernel._offChat?.(); kernel._offChat = null; },
        dispose: () => { kernel._offChat?.(); },
    });
    kernel.onBeforeDisable(async () => {
        if (store.getLifeId() === BRAIN || inStoryFloor()) return;
        if (lifeMeet.paused(store.getLifeId())) return;
        if (!subApi.status({ manual: false }).backgroundAllowed) return;
        const view = getComposedState();
        for (const tid of Object.keys(view.threads ?? {})) {
            if (!view.contacts[tid] || view.contacts[tid].withUser === false || bondReason(view.threads[tid]?.bond)) continue;
            if (getUnsummarizedMessages(view.threads[tid]).length < 4) continue;
            try {
                await summarizeThread({
                    threadId: tid, store, getState: getComposedState, subApi, kernel, clock, getSettings, bus,
                    offsetMinutes, force: true, consumeBudget: false,
                });
            } catch (e) { logger.warn?.('[蓝图Live] 关闭前软小结失败', e); }
        }
    });

    async function prepareActiveContext() {
        if (host.capabilities?.floor !== false) return;
        const active = getSettings().activeLifeId;
        if (getSettings().lives?.[active]) store.selectLife(active);
    }
    const power = createPowerSwitch({ kernel, store, save: host.save, logger, onEnabled: async () => {
        await prepareActiveContext();
        try { await api.recoverStale(); } catch (e) { logger.warn?.('[蓝图Live] recoverStale 失败', e); }
    } });
    const api = {
        ...lifeApi, readArticle: ctx.links.readArticle, imageCleanup: createImageCleanup({ host, store }),
        ...(host.capabilities && { capabilities: host.capabilities }),
        ...(host.lines && { local: {
            lines: { ...host.lines, resolve: undefined, test: (lineId, signal) => subApi.request({
                lineId, signal, purpose: 'line-test', messages: [{ role: 'user', content: 'Reply OK' }], maxTokens: LINE_TEST_LIMIT,
            }).then(() => ({ ok: true })) },
            cards: {
                ...host.cards,
                async addToLife(lifeId, avatar) {
                    const card = await api.readCard(avatar);
                    await api.context.enterLife(lifeId);
                    const persona = [card.description, card.personality && '性格：' + card.personality,
                        card.scenario && '场景：' + card.scenario, card.mes_example && '示例对白：\n' + card.mes_example].filter(Boolean).join('\n\n');
                    const contact = await api.createPhoneContact({ name: card.name, persona });
                    await store.mutateSettings(settings => {
                        const target = settings.lives[lifeId].phone.contacts[contact.id];
                        target.cardAvatar = avatar;
                        if (card.first_mes) target.storyOpening = { text: [PROMPT_LABELS.cardOpening, card.first_mes].join('\n') };
                    });
                    return contact.id;
                },
            },
            storage: { readOnly: host.storage.readOnly, estimate: host.storage.estimate },
        } }),
        lifeMeet: { ...lifeMeet.api, ...lifeStage.api },
        listCardChats: avatar => host.listCardChats?.(avatar) ?? Promise.resolve([]),
        async listCards() {
            const native = await host.listCards?.() ?? [];
            if (host.cards) return native;
            const avatars = new Set(native.map(card => card.avatar));
            const local = Object.values(getSettings().localCards ?? {}).filter(card => !avatars.has(card.avatar));
            return native.concat(local.map(({ name, avatar, avatarUrl }) => ({ name, avatar, avatarUrl })));
        },
        readCard(avatar) {
            const local = getSettings().localCards ?? {};
            if (Object.hasOwn(local, avatar)) return Promise.resolve(structuredClone(local[avatar]));
            return host.readCard?.(avatar) ?? Promise.reject(new Error('宿主无法读取角色卡'));
        },
        experiences: createExperiencesApi({ host, kernel, privacyLock, floorStatus: () => floorApi.status(), getBaseState }),
        // —— 只读 / 总开关 / 设置
        isEnabled: () => kernel.isEnabled(),
        isFrozen: kernel.isFrozen,
        getSettings: () => visibleSettings(getSettings()),
        ...createVisionApi({ ctx, kernel, getSettings, subApi, update: patch => api.updateSettings(patch), mutate: store.mutateSettings, settings: store.getSettings }),
        async testReplyLine() {
            kernel.guard();
            const at = clock.now();
            await subApi.request({ purpose: 'line-test', manual: true, timeoutMs: 45_000, messages: [{ role: 'user', content: 'Reply OK' }] });
            return { ok: true, ms: Math.max(0, clock.now() - at) };
        },
        privacyLock,
        ...createFaceApi(ctx),
        uploadBackground(file) {
            kernel.guard();
            return prepareBackground(file, host, () => kernel.guard());
        },
        uploadAvatar: file => prepareAvatar(file, host),
        async uploadBubbleSticker(file) {
            kernel.guard();
            const src = await prepareBubbleSticker(file, host, () => kernel.guard());
            if (!src) throw new Error('贴纸上传失败，请换一张小图');
            if (BUBBLE_IMAGE.test(src)) await store.mutateSettings(s => { (s.drawImageFiles ??= {})[src.split('/').pop()] = clock.now(); });
            return src;
        },
        getPhoneState: () => publicBondPhone(publicCardPhone(ctx.arrivals.sealed(store.getPhoneState()), store, host)),
        getCurrentHomeChat: () => host.getHomeChatRef?.() ?? null,
        getTransportStatus: () => subApi.status(),
        getTransportDiagnostics: () => subApi.getDiagnostics(),
        clearTransportDiagnostics: () => subApi.clearDiagnostics(),
        getPendingSave: () => {
            const pending = store.getPending('settings');
            if (pending) return { ...pending, draft: visibleSettings(pending.draft) };
            const id = host.getChatId?.();
            return id != null ? store.getPending(id) : null;
        },
        setEnabled: (on, opts) => power.set(!!on, opts),
        async updateSettings(patch) {
            const { enabled, ...rest } = patch ?? {};
            if (Object.hasOwn(rest, 'account')) throw new Error('编号不能直接改。');
            if (Object.hasOwn(rest, 'draw')) throw new Error('请使用生图设置操作。');
            if (['visionLines', 'visionLineId'].some(key => Object.hasOwn(rest, key))) throw new Error('识图线路请在接口页改。');
            if (Object.hasOwn(rest, 'usage')) throw new Error('用量不能直接改。');
            if (Object.hasOwn(rest, 'feats')) throw new Error('成就不能直接改。');
            if (Object.hasOwn(rest, 'privacyLock')) throw new Error('请使用锁屏设置操作。');
            if (rest.notebook) {
                const next = notebookOptions({ ...getSettings().notebook, ...rest.notebook });
                if (rest.notebook.url?.trim() && !next.url) throw Error('嵌入端点仅支持本机回环地址');
                if (next.mode === 'endpoint' && !(next.url && next.model)) throw Error('请填写嵌入端点和模型名');
                rest.notebook = next;
            }
            if (rest.api?.vision) rest.api = { ...rest.api, vision: dropStaleKey(rest.api.vision, getSettings().api.vision) };
            for (const [scene, layout] of Object.entries(rest.prompts?.layouts ?? {})) validateLayout(layout, scene);
            const wasDeveloper = getSettings().developerMode === true;
            if (Object.keys(rest).length) await store.patchSettings(rest);
            if (wasDeveloper && getSettings().developerMode !== true) clearInspection();
            if (enabled !== undefined) await api.setEnabled(enabled);
            return visibleSettings(getSettings());
        },
        getStoryNow: () => { const s = storyNow(); return { time: s.time, plot: s.plot, anchor: s.anchor, scene: s.scene, recent: s.recent, chatHistory: s.chatHistory, megaTail: s.megaTail }; },
        listStickers: opts => opts?.contactId == null
            ? registry.listStickers()
            : chatStickers(stickers, getComposedState().contacts[opts.contactId], getComposedState().threads[opts.contactId]?.hotMessages).sample(),
        listConnectionProfiles: () => host.getConnectionProfiles?.() ?? [],
        plotMemory: floor.plot.open,
        floor: {
            ...floor.api, focus: lifeApi.context.enterFloor, previewStoryPhone: bridge.previewStoryPhone,
            status: () => store.getLifeId() == null ? floor.status() : { active: false, enabled: kernel.isEnabled(), unsupportedGroup: false },
        },
        ...createContactsApi(ctx), ...createDossierApi(ctx), ...ctx.eavesdrop.api,
        ...createContactLevelApi(ctx),
        ...createSavesApi(ctx),
        ...createNotebookApi(ctx),
        ...createFontApi(ctx),
        ...createDressApi(ctx),
        ...createIdentityApi(ctx),
        ...createMessagesApi(ctx),
        ...createPaymentsApi(ctx),
        ...retractions.api,
        plaza: createPlaza(ctx), feed: ctx.social.api,
        peek: ctx.peek.api,
        ...createDraftsApi(ctx),
        ...createStickersApi(ctx),
        ...createShareApi(ctx),
        ...createWorldApi(ctx),
        ...createPromptsApi(ctx),
        ...createProfileDeckApi(ctx),
        ...storyRecord.api,
        ...storyImport.api,
        ...archive.api,
        brain: ctx.brain.api,
        account: account.api,
        feats: feats.api,
        bond: ctx.bond.api,
        call: call.api,
        mail: mail.api,
        stay: stay.api,
        diary: diary.api,
        draw: draw.api,
        morning: morning.api,
        daily: daily.api,
        chatEdit: createChatEdit(ctx).api,
        groups: createLifeGroups(ctx).api,
        usage: usage.api,
        requestLog: requestLog.api,
        ...(host.save && { save: createPowerSaveApi({ power, kernel, save: host.save, store, clearInspection }) }),
        ...(updates && { updates: Object.fromEntries(Object.entries(updates).map(([name, fn]) => [name, (...args) => { kernel.guardSession(); return fn(...args); }])) }),
        diagnostics: createDiagnostics({ version, host, store, kernel, subApi, clock, errors, floorLock: () => floor.lockInfo() }),
        rounds: createRoundsApi({ ...ctx, getFloor: () => floorApi }),
        on: (event, handler) => bus.on(event, handler),
        scope: () => bus.scope(),
        registerApp: registry.registerApp, registerWidget: registry.registerWidget, registerLayoutPack: registry.registerLayoutPack, registerSticker: registry.registerSticker,
    };
    ctx.api = storyCtx.api = api;
    const offSave = watchSaveSession({ save: host.save, kernel, store, bridge, power, context: lifeApi.context });

    return {
        floorVisits: floor.visits, lifeVisits: createLifeVisits(ctx, lifeStage), lifeMeet, kernel, store, registry, stickers, subApi, cadence, bridge, storyGuard, ledger, weather, scheduler, api, adapters,
        /** 读开关并进入对应状态。开着的话顺手收拾上次残留的 pending。 */
        async start() {
            if (kernel.isFrozen()) return;
            await store.getSettings();
            if (host.capabilities?.floor === false) await prepareActiveContext();
            await kernel.start(getSettings().enabled);
            if (kernel.isEnabled() && !host.storage?.readOnly) {
                if (host.capabilities?.floor !== false) await prepareActiveContext();
                try { await api.recoverStale(); } catch (e) { logger.warn?.('[蓝图Live] recoverStale 失败', e); }
                scheduler.syncHeartbeat();
            }
            await power.rest();
            bus.emit('ready', { chatId: host.getChatId(), enabled: kernel.isEnabled() });
        },
        async dispose() {
            offSave?.();
            privacyLock.lock();
            await kernel.dispose();
            await store.flush();
            store.close();
            host.storage?.close?.();
            await host.save?.close().catch(error => logger.warn?.('[蓝图Live] 收起时存档没写进去', error));
        },
    };
}
