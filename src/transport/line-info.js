// 现在用的是哪一路：线路名和模型名，只给用户看，不进诊断文本。读不到就留空，绝不影响发信。

/** 蓝图副 API 中心：名字只在它的公开状态里有，桥没给，所以这里只读不写地看一眼。 */
export function blueprintLine(win, target) {
    try {
        const state = win?.BlueprintSubApi?.state?.();
        if (state?.ready) {
            const name = state.source === 'profile' ? String(state.label ?? '').split(' → ')[0]
                : state.source === 'summary' ? '喵喵大总结的线路' : '自定义接口';
            return { name, model: String(state.model ?? '') };
        }
    } catch { /* 旧版中心没有这份状态 */ }
    return { name: '', model: target?.model ?? '' };
}

/** 看图：direct 能直接看 · probe 还没测 · assistant 靠识图助手 · none 看不了 · off 没开。 */
export function sightOf({ enabled, hint, assistant }) {
    if (!enabled) return 'off';
    return hint || (assistant ? 'assistant' : 'none');
}

/** 这一轮有几张图 TA 完全没看到（既没直接看，也没有转述）。 */
export const missedImages = stats => !stats ? 0
    : (stats.unsupported ?? 0) + (stats.failed ?? 0) + Math.max(0, (stats.rejected ?? 0) - (stats.captions ?? 0));
