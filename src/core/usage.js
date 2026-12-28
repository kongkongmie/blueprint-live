// 用量账本：Live 自己发出去的每次模型请求都记一笔，按天、按用途合计，留 30 天。
// 线路报了真实用量就用真实的，没报按字数估。酒馆主线路写的正文和专属聊天不经过这里，不算在内。
import { resolveZoneParts } from '../realtime/clocks.js';

const KEEP_DAYS = 30;
export const USAGE_GROUPS = { chat: '聊天回信', meet: '线下模式和通话', social: '动态、信和日记', background: '后台日程和小结', setup: '整理设定和配图', vision: '识图', other: '试线路' };
const GROUP = {
    'live-chat': 'chat', 'bond-answer': 'chat', 'life-stage': 'meet', 'life-novel': 'meet', 'life-call': 'meet', 'life-stay': 'meet',
    plaza: 'social', feed: 'social', peek: 'social', eavesdrop: 'social', 'life-mail': 'social', 'life-diary': 'social', 'bond-plan': 'social',
    'plot-phone': 'background', 'plot-summary': 'background', 'live-bg': 'background', 'live-morning': 'background', 'live-daily': 'background', 'live-clean': 'setup', 'live-draw': 'setup',
    vision: 'vision', 'vision-test': 'other', 'line-test': 'other', 'chat-vision-test': 'other',
};
export const PURPOSES = new Set(Object.keys(GROUP));
/** 用途归在哪一类，给人看的叫法。 */
export const purposeTitle = purpose => USAGE_GROUPS[GROUP[purpose] ?? 'chat'];
const number = value => (Number.isFinite(value) && value > 0 ? Math.round(value) : 0);

export function createUsage({ store, clock, offsetMinutes, logger = console }) {
    const dayOf = at => resolveZoneParts(at, { offsetMinutes }).dateStr;
    const rowsOf = day => Object.entries(day ?? {}).filter(([key, row]) => USAGE_GROUPS[key] && Array.isArray(row));

    function sum(days) {
        const groups = {};
        for (const day of days) for (const [key, [count, input, output, guessed]] of rowsOf(day)) {
            const row = groups[key] ??= { key, title: USAGE_GROUPS[key], count: 0, input: 0, output: 0, guessed: 0 };
            row.count += number(count); row.input += number(input); row.output += number(output); row.guessed += number(guessed);
        }
        const list = Object.values(groups).sort((a, b) => b.input + b.output - a.input - a.output);
        const total = key => list.reduce((n, row) => n + row[key], 0);
        return { groups: list, count: total('count'), input: total('input'), output: total('output'), exact: total('guessed') === 0 };
    }

    return {
        note({ purpose, input, output, exact }) {
            const key = GROUP[purpose] ?? 'chat', date = dayOf(clock.now());
            store.mutateSettings(settings => {
                const book = settings.usage ??= {};
                const row = (book[date] ??= {})[key] ??= [0, 0, 0, 0];
                row[0] += 1; row[1] += number(input); row[2] += number(output);
                if (!exact) row[3] += 1;
                for (const old of Object.keys(book).sort().slice(0, -KEEP_DAYS)) delete book[old];
            }).catch(error => logger.warn?.('[蓝图Live] 用量没记上', error));
        },
        api: {
            /** 今天、最近 7 天、最近 30 天各自的合计与分项。 */
            summary() {
                const book = store.getSettings().usage ?? {}, now = clock.now();
                const last = n => Array.from({ length: n }, (_, i) => book[dayOf(now - i * 86_400_000)]);
                return { today: sum(last(1)), week: sum(last(7)), month: sum(last(30)) };
            },
        },
    };
}
