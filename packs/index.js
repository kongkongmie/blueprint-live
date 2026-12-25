// 装了哪些版式包，只在这里登记；加一套就加一行。
// 每个包给 register(api, baseUrl)；有楼内入口的再给 mountInline({ doc, api, theme, openPhone })，返回解绑函数。
import { mountFloorPhone } from './kongming-folio/floor-phone.js';
import { registerKongmingFolio } from './kongming-folio/pack.js';

const PACKS = [
    { id: 'kongming-folio', register: registerKongmingFolio, mountInline: mountFloorPhone },
];

export function registerPacks(api) {
    for (const pack of PACKS) pack.register(api, new URL(`./${pack.id}/`, import.meta.url).href);
}

/** 正文楼里的入口跟着正在用的版式包走；它没做就用第一套的。 */
export function mountInline(options) {
    const active = options.api.getSettings().appearance.activePackId;
    const pack = PACKS.find(p => p.id === active && p.mountInline) ?? PACKS.find(p => p.mountInline);
    return pack?.mountInline(options);
}
