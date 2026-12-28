// 一键同步喵喵文生图的画师串：新的加进来，那边改过的跟着改。
// 每套记着 miao: { id, from, mark }：from 是那边上次的内容，mark 是这边上次写下的内容。
// 在手机里改过的不覆盖；那边删掉的，这边留着。
import { sha256 } from '../account.js';
import { readMiao } from '../draw-import.js';
import { MAX_STYLES, cleanStyle, freeName } from '../draw-styles.js';

const print = value => sha256(JSON.stringify(value)).slice(0, 24);
const body = ({ id, name, miao, sample, ...rest }) => print(rest); // 样图是手机这边配的，不算改过
const mark = style => print([style.name, body(style)]);

const asFile = p => ({
    type: 'miao-nai-prompts', version: 2, name: p.name,
    prompts: { positive: [p.positive, p.artists].filter(part => typeof part === 'string' && part.trim()).join(', '), positiveSuffix: p.positiveSuffix ?? '', negative: p.negative ?? '' },
    parameters: Object.fromEntries(['model', 'sampler', 'scheduler', 'scale', 'qualityPreset', 'ucPreset', 'varietyBoost'].filter(key => p[key] !== undefined).map(key => [key, p[key]])),
});

/** → { styles 同步后的整份, added, updated, same, kept:[手机里改过没动的], bad, moved, full 放不下的个数 } */
export function syncMiao(profiles, current) {
    const styles = [...current], out = { added: 0, updated: 0, same: 0, kept: [], bad: [], moved: [], full: 0 };
    for (const profile of profiles) {
        const { styles: [raw], bad, moved } = readMiao(asFile(profile ?? {}));
        const fresh = raw && cleanStyle(raw);
        if (!fresh) { out.bad.push(...(bad.length ? bad : ['没起名的'])); continue; }
        const key = String(profile.id || 'name:' + fresh.name).slice(0, 100), from = mark(fresh);
        const names = skip => new Set(styles.filter(style => style !== skip).map(style => style.name));
        const link = style => ({ ...style, miao: { id: key, from, mark: mark(style) } });
        let at = styles.findIndex(style => style.miao?.id === key);
        // 以前用文件导进来的同一套，认领过来，不再多加一份。
        if (at < 0) {
            at = styles.findIndex(style => !style.miao && body(style) === body(fresh));
            if (at >= 0) { styles[at] = link(styles[at]); out.same++; continue; }
        }
        if (at < 0) {
            if (styles.length >= MAX_STYLES) { out.full++; continue; }
            styles.push(link({ ...fresh, name: freeName(fresh.name, names()) }));
            out.added++;
        } else {
            const mine = styles[at];
            if (mine.miao.from === from) { out.same++; continue; }
            if (mine.miao.mark !== mark(mine)) { out.kept.push(mine.name); continue; }
            styles[at] = link({ ...fresh, id: mine.id, name: freeName(fresh.name, names(mine)), ...(mine.sample && { sample: mine.sample }) });
            out.updated++;
        }
        out.moved.push(...moved);
    }
    return { styles, ...out };
}
