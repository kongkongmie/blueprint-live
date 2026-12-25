import { baseTokens, colorUtils, resolveMode, resolveSeeds, validAppearance } from '../theme.js';

export function createAppearance({ api, registry, hostDoc, query, state }, render) {
    function readPrefs() {
        const appearance = api.getSettings().appearance;
        state.prefs = validAppearance(appearance.themePack?.appearance ?? null);
        const dock = appearance.capsuleDock;
        state.capsuleDock = ['left', 'right'].includes(dock?.side) && Number.isFinite(dock.yRatio) ? dock : null;
        const override = query.get('theme');
        if (['empty', 'tide'].includes(override)) Object.assign(state.prefs, { theme: 'blueprint', blueprint: override });
        if (['fern', 'plum'].includes(override)) state.prefs.theme = override;
    }
    function applyTheme() {
        if (!state.root) return;
        state.mode = resolveMode(state.prefs, hostDoc.documentElement.dataset.bpMode, state.modeOverride);
        const seeds = resolveSeeds(state.prefs, state.mode, state.hostSeeds);
        const base = baseTokens(seeds, state.mode);
        const next = { ...base, ...(state.pack?.deriveTokens?.(base, seeds, state.mode, colorUtils) ?? {}) };
        for (const target of [state.root, state.placeholder]) {
            if (!target) continue;
            for (const k of Object.keys(state.tokens)) if (!(k in next)) target.style.removeProperty(k);
            for (const [k, v] of Object.entries(next)) target.style.setProperty(k, v);
            for (const k of ['wall', 'bubble', 'font', 'text', 'icons']) target.dataset[k] = state.prefs[k];
            target.dataset.mode = state.mode;
        }
        state.tokens = next;
        state.pack?.applyAppearance?.(state.root, state.prefs, api.isEnabled(), api);
    }
    async function savePrefs(patch) {
        state.prefs = validAppearance({ ...state.prefs, ...patch });
        await api.updateSettings({ appearance: { themePack: { kind: 'blueprint-live-theme', version: 1, appearance: state.prefs } } });
        render();
    }
    // 主屏布局：每套版式包各存一份，长什么样由版式包的 layoutCodec 说了算。
    const installedApps = () => registry.listApps().filter(app => !app.hideFromHome && !app.disabled);
    const homeLayout = () => state.pack.layoutCodec.normalize(api.getSettings().appearance?.themePack?.packLayouts?.[state.pack.id] ?? null, installedApps());
    async function saveHomeLayout(layout) {
        const next = layout == null ? null : state.pack.layoutCodec.normalize(layout, installedApps());
        await api.updateSettings({ appearance: { themePack: { kind: 'blueprint-live-theme', version: 1, appearance: state.prefs, packLayouts: { [state.pack.id]: next } } } });
        render();
    }

    return { readPrefs, applyTheme, savePrefs, homeLayout, saveHomeLayout };
}
