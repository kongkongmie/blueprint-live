// 主屏每日两张卡：read = 主脑挑的新闻或小知识，heart = 一位联系人的心声。
// 主屏上放着哪张才写哪张，每天头一回打开时各请求一次；没接模型、关了总开关就不动。
import { resolveZoneParts } from '../../realtime/clocks.js';
import { createHeart } from './heart.js';
import { createJobs } from './job.js';
import { createRead } from './read.js';

export function createDaily(ctx, { random } = {}) {
    const { bus, clock, getSettings, offsetMinutes } = ctx;
    const changed = () => bus.emit('daily:changed', {});
    const today = () => resolveZoneParts(clock.now(), { timezone: getSettings().location?.timezone, offsetMinutes });
    const jobs = createJobs(ctx, changed);
    const parts = { read: createRead(ctx, jobs, today), heart: createHeart(ctx, jobs, today, random) };

    const api = {
        /** { read:{ busy, error, card, by }, heart:{ busy, error, card, people } } */
        get: () => ({ read: parts.read.state(), heart: parts.heart.state() }),
        /** 打开主屏：kinds 是主屏上放着的卡。失败过的不自动重来，等用户点。 */
        open(kinds = []) {
            if (!jobs.ready()) return;
            for (const kind of ['read', 'heart'].filter(kind => kinds.includes(kind))) {
                const { busy, error, card, people } = parts[kind].state();
                if (!busy && !error && !card && people !== 0) void parts[kind].write().catch(() => {});
            }
        },
        /** 点了重试或「换一条」：again 会盖掉今天这张。 */
        write: (kind, options) => parts[kind].write(options),
    };
    bus.on('brain:changed', ({ restored } = {}) => { if (restored) jobs.stop(); });
    return {
        api,
        /** 主脑聊天时记得今天放了哪条。心声不给任何人。 */
        told: () => { const card = parts.read.card(); return card ? `${card.title}\n${card.text}` : ''; },
        module: { id: 'daily', activate() {}, deactivate: jobs.stop },
    };
}
