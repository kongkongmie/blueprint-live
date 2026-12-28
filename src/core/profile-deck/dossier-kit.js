// 手机资料的合并函数都在 src/core/dossier/。清洗只从这里取，用到时才加载。
let kit = null;

/** @returns {Promise<{ applyFirst, planUpdate, resolveDossier, parseGraph, matchNets }>} */
export async function loadDossierKit() {
    if (kit) return kit;
    const [{ applyFirst, planUpdate }, { resolveDossier }, { parseGraph }, { matchNets }] = await Promise.all([
        import('../dossier/merge.js'), import('../dossier/resolve.js'), import('../dossier/relation-graph.js'), import('../dossier/nets.js'),
    ]);
    return kit = { applyFirst, planUpdate, resolveDossier, parseGraph, matchNets };
}
/** 测试里换成小桩。 */
export const useDossierKit = value => { kit = value; };
