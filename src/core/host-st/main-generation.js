import { readReplyMetadata } from '../../transport/adapters/reply-metadata.js';

export function createMainGeneration({ ctx, win }) {
    return {
        getBlueprintBridge: () => win.__BP_HOST__ ?? null, // 蓝图主脑扩展桥
        getConnectionService: () => ctx().ConnectionManagerRequestService ?? null,
        getConnectionSource(profile) {
            const map = ctx().CONNECT_API_MAP?.[profile.api];
            return map?.selected === 'openai' ? map.source : '';
        },
        getToolInputState() {
            try {
                const api = win.__blueprintToolInput;
                const state = api?.getState?.();
                if (!state || state.error || api.error) return null;
                const version = String(api.version ?? '');
                const [, major, minor] = /^(\d+)\.(\d+)\.\d+$/.exec(version) ?? [];
                return {
                    version, mode: state.mode, outputEnabled: !!state.outputEnabled,
                    mmdb: !!state.mmdb, nonGemini: !!state.nonGemini,
                    quietSupported: (+major > 3 || (+major === 3 && +minor >= 7)) && typeof api.allowQuietOnce === 'function',
                };
            } catch { return null; }
        },
        async generateMain({ messages, maxTokens, signal, cardClean = false }) {
            const c = ctx();
            const options = { prompt: messages, ...(maxTokens == null ? {} : { responseLength: maxTokens }), ...(signal ? { signal } : {}) };
            signal?.throwIfAborted();
            if (cardClean && this.getToolInputState()?.quietSupported) {
                win.__blueprintToolInput.allowQuietOnce('live-clean');
            }
            // 酒馆的 generateRaw 会丢掉结束原因，清洗需要区分完整结果和截断。
            if (cardClean && typeof c.generateRawData === 'function' && typeof c.extractMessageFromData === 'function') {
                const data = await c.generateRawData(options);
                return { text: c.extractMessageFromData(data), ...readReplyMetadata(data) };
            }
            return c.generateRaw(options);
        },
        /** 当前酒馆激活预设（零缓存，永远现读）。 */
        getActivePreset: () => ctx().chatCompletionSettings ?? null,
    };
}
