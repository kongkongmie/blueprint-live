// 设置页视图模型（纯逻辑，无 DOM）：汇总开关、模式、作息、线路、预算、定位、纪念日、提示词与表情包状态。
export { VISION_PRESETS, visionSettings } from '../transport/adapters/vision.js';
import { buildStickerCatalog } from './stickers-view.js';

export function buildSettingsView(data) {
    const s = data.getSettings();
    const life = data.getLifeWorld?.() ?? null;
    const world = { ...data.getWorldState(), ...(life && { worldMode: life.worldMode, routineEnabled: life.routineEnabled }) };
    const phone = data.getPhoneState?.() ?? {};
    const clockState = data.getClockState?.() ?? null;
    const tpls = data.listPromptTemplates?.() ?? [];
    const budget = data.getBudgetStatus?.() ?? {
        date: '',
        used: 0,
        limit: s.rules?.dailyBackgroundBudget ?? 6,
        remaining: s.rules?.dailyBackgroundBudget ?? 6,
    };
    const modeChosen = !!(world.modeChosen || world.worldMode !== 'story_attached' || world.routineEnabled || s.realtime?.wizardSeen);
    return {
        enabled: s.enabled,
        developerMode: s.developerMode === true,
        api: { ...s.api },
        rules: { ...s.rules, promptProfile: { ...(s.rules?.promptProfile ?? {}) } },
        location: { ...(s.location ?? { city: '', source: 'unset' }) },
        realtime: { ...(s.realtime ?? {}) },
        prompts: {
            allowUserEdit: !!s.prompts?.allowUserEdit,
            globalChatStyle: String(s.prompts?.globalChatStyle ?? ''),
            totalCount: tpls.length,
            overriddenCount: tpls.filter(t => t.overridden).length,
        },
        profiles: data.listConnectionProfiles(),
        transport: data.getTransportStatus(),
        diagnostics: s.developerMode === true ? data.getTransportDiagnostics?.() ?? [] : [],
        pendingSave: data.getPendingSave(),
        life,
        worldMode: world.worldMode,
        worldState: {
            ...world,
            modeChosen,
            anniversaries: clockState?.anniversaries ?? phone.anniversaries ?? [],
        },
        budget,
        stickers: buildStickerCatalog(data),
        search: data.getSearchStatus?.() ?? { enabled: false, consent: false, used: 0, limit: 10, remaining: 10, notice: '', available: false },
        hasUnorganized: !!(data.hasUnorganizedMessages?.()),
        clockState,
    };
}
