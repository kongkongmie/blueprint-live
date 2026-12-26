// 存着的几条识图线路。正在用的那条还是 settings.api.vision（发请求只认它），
// 列表另放 settings.visionLines；点哪条，就把哪条抄进 api.vision。key 只进存档，交给界面的只有 hasKey。
import { VISION_PRESETS, visionSettings } from '../transport/adapters/vision.js';
import { makeId } from '../storage/basics.js';
import { LiveError } from './errors.js';

export const MAX_VISION_LINES = 20;
/** 列表里还没有、但正在用的那份，先借这个编号露面。 */
const CURRENT = 'current';
const reject = message => { throw new LiveError('rejected', message); };

export function visionLine(raw) {
    const conf = visionSettings(raw);
    const name = String(raw?.name ?? '').trim().slice(0, 40) || conf.model || (conf.mode === 'profile' ? '酒馆连接配置' : '识图模型');
    return { id: String(raw?.id ?? ''), name, ...conf };
}
export const visionLineList = raw => (Array.isArray(raw) ? raw : [])
    .filter(item => item && typeof item === 'object' && typeof item.id === 'string' && item.id)
    .map(visionLine).filter(item => item.mode !== 'off').slice(0, MAX_VISION_LINES);

/** 换了接口地址又没给新 key 时，旧 key 不能跟着发去新地址。 */
export function sameVisionTarget(left, right) {
    const a = visionSettings(left), b = visionSettings(right);
    return a.url === b.url && a.mode === b.mode;
}

const confOf = line => visionSettings(line);
const sameConf = (a, b) => JSON.stringify(confOf(a)) === JSON.stringify(confOf(b));
const sameModel = (a, b) => sameVisionTarget(a, b) && a.model === b.model && a.profileId === b.profileId;

/** 现在用的是列表里哪一条；都对不上、又确实配着东西，就是 CURRENT。 */
function activeId(settings) {
    const list = settings.visionLines ?? [], now = settings.api.vision;
    if (now.mode === 'off') return '';
    const hit = list.find(item => item.id === settings.visionLineId && sameConf(item, now)) ?? list.find(item => sameConf(item, now));
    return hit?.id ?? CURRENT;
}

/** 要换走之前，把只存在于 api.vision 的那份收进列表，免得丢了。 */
function keepCurrent(settings) {
    if (activeId(settings) !== CURRENT) return;
    const now = settings.api.vision, list = settings.visionLines ??= [];
    if (!now.key && list.some(item => sameModel(item, now))) return;
    if (list.length < MAX_VISION_LINES) list.push(visionLine({ ...now, id: makeId('vis') }));
}

function wear(settings, line) {
    settings.api.vision = line ? confOf(line) : visionSettings();
    settings.visionLineId = line?.id ?? '';
}

export function createVisionLines({ getSettings, mutate }) {
    const rows = () => {
        const settings = getSettings(), list = settings.visionLines ?? [], active = activeId(settings);
        return active === CURRENT ? [visionLine({ ...settings.api.vision, id: CURRENT }), ...list] : list;
    };
    return {
        list() {
            const active = activeId(getSettings());
            return rows().map(({ key, ...line }) => ({ ...line, hasKey: !!key, active: line.id === active }));
        },
        /** 加一条或改一条。新加的、和正在用的那条，改完就用它。key 留空是「照旧」，换了地址则清掉。 */
        async save(input, { id = '', use = false } = {}) {
            let saved = '';
            await mutate(settings => {
                const list = settings.visionLines ??= [], active = activeId(settings);
                const previous = id === CURRENT ? (active === CURRENT ? settings.api.vision : null) : list.find(item => item.id === id);
                if (id && !previous) reject('这条线路已经删掉了');
                const next = confOf(input);
                if (next.mode === 'off') reject('先选连接配置，或者填接口地址');
                if (next.mode === 'profile' && !next.profileId) reject('请选择酒馆视觉模型连接配置');
                if (next.mode === 'endpoint' && !(next.url && next.model)) reject('请填写模型名和 HTTPS 接口地址，本机地址可用 HTTP');
                next.key = input.clearKey ? '' : next.key || (previous && sameVisionTarget(previous, next) ? previous.key : '');
                const worn = use || !id || id === active;
                if (worn && id !== CURRENT) keepCurrent(settings);
                const line = visionLine({ ...next, name: input.name, id: id && id !== CURRENT ? id : makeId('vis') });
                const at = list.findIndex(item => item.id === line.id);
                if (at >= 0) list[at] = line;
                else {
                    if (list.length >= MAX_VISION_LINES) reject(`最多存 ${MAX_VISION_LINES} 条，先删掉不用的`);
                    list.push(line);
                }
                if (worn) wear(settings, line);
                saved = line.id;
            });
            return saved;
        },
        async use(id) {
            await mutate(settings => {
                if (id === activeId(settings)) return;
                const line = (settings.visionLines ?? []).find(item => item.id === id) ?? reject('这条线路已经删掉了');
                keepCurrent(settings);
                wear(settings, line);
            });
        },
        /** 只删点的那条；删的是正在用的，识图就空着，等用户再点一条。 */
        async remove(id, { confirm = false } = {}) {
            if (confirm !== true) reject('删线路需要确认');
            await mutate(settings => {
                const active = activeId(settings);
                if (id === active) wear(settings, null);
                settings.visionLines = (settings.visionLines ?? []).filter(item => item.id !== id);
            });
        },
        /** 智谱那把 key：列表里智谱那条存着的，或正在用的同一个地址上的。 */
        zhipu() {
            const zhipu = VISION_PRESETS[0], settings = getSettings(), now = settings.api.vision;
            const match = item => item.url === zhipu.url && item.model === zhipu.model;
            const line = rows().find(item => match(item) && item.id === activeId(settings)) ?? rows().find(match);
            return { line, key: line?.key || (now.url === zhipu.url ? now.key : '') };
        },
    };
}
