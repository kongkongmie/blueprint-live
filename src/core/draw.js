import { brainFeaturePersona } from './brain-feature.js';
// 生图：TA 发来的照片、动态配图、明信片，开了就排队画出来，一张一张来，中间歇两三秒。
// 真图按「照片描述」记在这段人生的图册里（phone.drawings），聊天记录、动态本身一个字不改；界面拿描述来查有没有画好。
// 失败不自动重来：可能已经扣了点。只有「正忙」（429，没画也没扣）歇一会儿再试两次。总开关或生图关着时，没有请求也没有定时器。
import { stripThinking } from '../memory/line-protocol.js';
import { buildDrawRequest, decent, parseDrawReply } from '../memory/draw-prompt.js';
import { chatImageSrc } from '../media/sanitize.js';
import { resolveZoneParts } from '../realtime/clocks.js';
import { DRAW_MODELS, DRAW_SAMPLERS, DRAW_SCHEDULES, DRAW_SIZES, DRAW_TIMEOUT_MS, drawDirect, drawPlan, drawRelay } from '../transport/adapters/novelai.js';
import { ownedByUser } from '../social/feed-alts.js';
import { prepareChatImage, prepareLifeDrawImage } from './avatar-upload.js';
import { OWNED_NAME } from './image-cleanup/refs.js';
import { createDrawLine } from './draw-line.js';
import { syncMiao } from './draw-miao/sync.js';
import { cleanQueueUrl } from '../transport/draw-queue/address.js';
import { MAX_STYLES, cleanStyle, drawSettings, exportStyles, importStyles, listStyles, styleOf } from './draw-styles.js';
import { LiveError, makeAbortReason } from './errors.js';

const GAP = [2000, 2000];          // 歇 2 到 4 秒
const FRESH_MS = 10 * 60_000;      // 动态只画刚发出来的
const BUSY = [15_000, 40_000];     // 同一把 key 正在别处画图时
const KEEP = 3;                    // 每张照片留最近几版
const MAX_WAITING = 40;
const STOP = new Set(['auth', 'payment', 'ratelimit', 'unconfigured', 'network', 'daily', 'queue']); // 再画下一张也是一样的结果
const reject = message => { throw new LiveError('rejected', message); };

export const drawText = desc => String(desc ?? '').replace(/\s+/g, ' ').trim().slice(0, 1000);
/** 同一句描述永远对应同一张。 */
export function drawKey(desc) {
    const text = drawText(desc);
    let a = 0x811c9dc5, b = 0x1000193;
    for (const ch of text) { a = Math.imul(a ^ ch.codePointAt(0), 0x01000193) >>> 0; b = Math.imul(b ^ ch.codePointAt(0), 0x5bd1e995) >>> 0; }
    return 'd' + a.toString(36) + b.toString(36);
}

export function createDraw(ctx, { convert = (blob, lifeId) => {
    const prepare = lifeId != null && ctx.host.imageCleanup ? prepareLifeDrawImage : prepareChatImage;
    return prepare(new File([blob], 'draw', { type: blob.type }), ctx.host, () => ctx.kernel.guard());
}, random = Math.random } = {}) {
    const { store, kernel, clock, bus, host, subApi, getSettings, getComposedState, me, logger = console } = ctx;
    const keys = host.drawKey;
    const states = new Map(); // `${人生}|${照片}` → { phase, message }
    const drafts = new Map(); // 写好了画面、图还没画成的，再试时不用重写
    const tried = new Set();  // 自动画过一次的不再自动画
    let queue = [], timer = null, current = null, offs = [];

    const config = () => getSettings().draw;
    const fetchOut = () => ctx.fetchImpl ?? host.fetch ?? host.window.fetch.bind(host.window);
    const line = createDrawLine({ host, kernel, config, fetchImpl: fetchOut });
    const on = () => kernel.isEnabled() && config().enabled && !!keys;
    const slot = (lifeId, key) => `${lifeId ?? ''}|${key}`;
    const phoneOf = lifeId => store.scoped(lifeId).getPhoneState();
    const record = (lifeId, key) => phoneOf(lifeId)?.drawings?.[key];
    const today = () => resolveZoneParts(clock.now(), { offsetMinutes: ctx.offsetMinutes }).dateStr;
    const used = () => config().used.date === today() ? config().used.count : 0;
    const usable = src => chatImageSrc(src, true);

    function mark(job, phase, message = '') {
        if (phase) states.set(slot(job.lifeId, job.key), { phase, message });
        else states.delete(slot(job.lifeId, job.key));
        bus.emit('draw:changed', { key: job.key, lifeId: job.lifeId, phase });
    }

    // —— 排队
    function enqueue(job, { front = false } = {}) {
        const id = slot(job.lifeId, job.key);
        if (['waiting', 'writing', 'drawing'].includes(states.get(id)?.phase)) return false;
        if (queue.length >= MAX_WAITING) {
            if (front) reject('排着的已经够多了，等画完几张再来');
            return false;
        }
        tried.add(id);
        if (front) queue.unshift(job); else queue.push(job);
        mark(job, 'waiting');
        if (!current && timer == null) arm(0);
        return true;
    }
    function arm(ms) { timer = kernel.timers.setTimeout(() => { timer = null; void step(); }, ms); }
    function clear() {
        kernel.timers.clearTimeout(timer);
        timer = null;
        const waiting = queue;
        queue = [];
        for (const job of waiting) mark(job, '');
        current?.controller.abort(makeAbortReason('AbortError', '生图已关闭'));
    }

    async function step() {
        if (current || !queue.length) return;
        if (!on()) return clear();
        let rest = 0;
        const job = queue.shift(), controller = new AbortController(), untrack = kernel.requests.track(controller);
        const mine = current = { controller };
        try {
            await run(job, controller.signal);
            mark(job, '');
        } catch (error) {
            const stopped = controller.signal.aborted && controller.signal.reason?.name !== 'TimeoutError';
            const { kind, message } = stopped ? {} : explain(error, controller.signal);
            if (stopped) mark(job, '');
            else if (error.busy === true && (job.busy ?? 0) < BUSY.length && on()) {
                rest = BUSY[job.busy ?? 0];
                queue.unshift({ ...job, busy: (job.busy ?? 0) + 1 });
                mark(job, 'waiting');
            } else {
                logger.warn?.('[蓝图Live] 没画成', kind);
                mark(job, 'failed', message);
                if (STOP.has(kind)) for (const next of queue.splice(0)) mark(next, 'failed', message);
            }
        } finally {
            untrack();
            if (current === mine) current = null;
            if (queue.length && timer == null && on()) arm(rest || GAP[0] + Math.floor(random() * GAP[1]));
        }
    }

    function explain(error, signal) {
        if (signal.aborted) return { kind: 'timeout', message: '等太久了没有回音。可能已经画了、也扣了点，要不要再试你来定' };
        if (error instanceof LiveError) return { kind: error.kind, message: error.kind === 'unconfigured' && error.route ? '要先接好模型，才能把画面写成英文' : error.message };
        if (error instanceof TypeError) return { kind: 'network', message: '连不上 NovelAI，看看网络，或者改成让酒馆代发' };
        return { kind: 'unknown', message: error?.message || '没画成' };
    }

    // —— 画一张
    async function run(job, signal) {
        const { lifeId, key, desc, contactId } = job;
        const kept = record(lifeId, key);
        const route = await pickRoute();
        if (config().daily != null && used() >= config().daily) throw new LiveError('daily', `今天画满 ${config().daily} 张了，明天再画，或去设置里调高`);
        let prompt = job.prompt ?? kept?.prompt ?? drafts.get(slot(lifeId, key));
        if (!prompt) {
            mark(job, 'writing');
            prompt = await writePrompt(job, signal);
            drafts.set(slot(lifeId, key), prompt);
        }
        signal.throwIfAborted();
        mark(job, 'drawing');
        const settings = config(), contact = phoneOf(lifeId)?.contacts?.[contactId];
        const style = prompt.people.length ? styleOf(settings, contact?.drawStyle || settings.people, 'plain') : styleOf(settings, settings.scene, 'photo');
        const seed = Math.floor(random() * 4294967295);
        const plan = drawPlan({ model: settings.model, style, prompt, seed });
        const count = () => store.mutateSettings(s => {
            const date = today();
            s.draw.used = { date, count: (s.draw.used.date === date ? s.draw.used.count : 0) + 1 };
        });
        const shoot = ms => send(plan, route, signal, ms);
        let blob;
        if (line.on()) {
            blob = await line.run({ route, signal, timeoutMs: DRAW_TIMEOUT_MS, shoot,
                onWait: ({ ahead, cooldown }) => mark(job, 'waiting', cooldown ? '大家歇一会儿' : `前面 ${ahead} 张`),
                ready: async () => { await count(); mark(job, 'drawing'); } });
        } else {
            await count();
            signal.throwIfAborted();
            blob = await shoot(DRAW_TIMEOUT_MS);
        }
        const src = usable(await convert(blob, lifeId));
        if (!src) throw new LiveError('storage', '画好了，但图片没存上，再试会重新画一张');
        signal.throwIfAborted();
        drafts.delete(slot(lifeId, key));
        await store.scoped(lifeId).mutatePhone((phone, all) => {
            const drawings = phone.drawings ??= {}, before = drawings[key];
            const name = src.split('/').at(-1);
            if (lifeId != null && OWNED_NAME.test(name)) (all.drawImageFiles ??= {})[name] = clock.now();
            drawings[key] = {
                desc, src, prompt, model: plan.model, style: style.id, seed, at: clock.now(),
                versions: [src, ...(before?.versions ?? []).filter(item => item && item !== src)].slice(0, KEEP),
            };
        });
        return src;
    }

    async function pickRoute() {
        const key = await keys.deviceKey();
        if (key && !(keys.relay && config().relay)) return { key };
        if (keys.relay && await keys.inTavern()) return { relay: true };
        throw new LiveError('unconfigured', '还没填 NovelAI 的 key');
    }

    async function send(plan, route, signal, ms) {
        if (route.key && keys.relay && await keys.deviceKey() !== route.key) {
            throw new LiveError('auth', '设备上的生图密钥已变动，请确认酒馆账号后重试');
        }
        const controller = new AbortController();
        const stop = () => controller.abort(signal.reason);
        signal.addEventListener('abort', stop, { once: true });
        let late = false;
        const wait = kernel.timers.setTimeout(() => { late = true; controller.abort(makeAbortReason('TimeoutError', '等太久了')); }, ms);
        try {
            return route.relay ? await drawRelay(plan, { relay: (body, stop) => keys.send(body, stop), signal: controller.signal })
                : await drawDirect(plan, { key: route.key, fetchImpl: fetchOut(), signal: controller.signal });
        } catch (error) {
            if (late) throw new LiveError('timeout', '等太久了没有回音。可能已经画了、也扣了点，要不要再试你来定');
            throw error;
        } finally {
            kernel.timers.clearTimeout(wait);
            signal.removeEventListener('abort', stop);
        }
    }

    async function writePrompt({ lifeId, contactId, desc, place }, signal) {
        const scope = store.scoped(lifeId), contact = scope.getPhoneState()?.contacts?.[contactId], who = me(lifeId);
        const { messages } = buildDrawRequest(getSettings(), {
            desc, place, name: contactId === 'me' ? who.name : contact?.name, looks: contact?.looks, persona: String(brainFeaturePersona(ctx, contact, lifeId) || contact?.personaCard || '').slice(0, 3000),
            me: String(who.persona || who.tavernPersona || '').slice(0, 1500), userName: who.name,
        });
        const { text } = await subApi.request({ messages, purpose: 'live-draw', priority: 'background', manual: false, signal });
        const found = parseDrawReply(stripThinking(text));
        if (!found) throw new LiveError('empty', '模型没写出能画的画面，再试一次');
        const { looks, ...prompt } = found;
        // 第一次画到本人时定下长相，以后每张都照着来。
        if (looks && prompt.people.length && contact && !contact.looks) {
            await scope.mutatePhone(phone => { const c = phone.contacts[contactId]; if (c && !c.looks) c.looks = looks; });
        }
        return prompt;
    }

    // —— 自动：新到的才画，翻旧账要自己点
    function auto(lifeId, desc, contactId, place, ready) {
        const text = drawText(desc), key = drawKey(text), scene = decent(ready?.scene);
        // 发照片时已经写好画面的，不再为它单独请求一次；没排上的留着，之后手动点也用得上。
        if (text && on() && scene) drafts.set(slot(lifeId, key), { size: Object.hasOwn(DRAW_SIZES, ready.size) ? ready.size : 'tall', scene, people: [] });
        if (!text || !on() || host.storage?.readOnly || record(lifeId, key) || tried.has(slot(lifeId, key)) || (config().daily != null && used() >= config().daily)) return;
        enqueue({ lifeId, key, desc: text, contactId, place });
    }
    function find({ lifeId, threadId, msgId }) {
        const here = store.getLifeId();
        const places = [...new Set([lifeId, here, null, 'brain', ...Object.keys(getSettings().lives ?? {})])].filter(id => id !== undefined);
        for (const id of lifeId === undefined ? places : [lifeId]) {
            const threads = id == null && here == null ? getComposedState()?.threads : phoneOf(id)?.threads;
            const msg = threads?.[threadId]?.hotMessages?.findLast(m => m.id === msgId);
            if (msg) return { lifeId: id, msg };
        }
        return null;
    }
    function onMessage(event) {
        if (!on() || !event.msgId) return;
        const hit = find(event);
        if (!hit || hit.msg.from === 'me') return;
        const { msg, lifeId } = hit, who = phoneOf(lifeId)?.contacts?.[msg.from] ? msg.from : event.threadId;
        if (msg.kind === 'image' && !msg.src) auto(lifeId, msg.desc, who, 'chat', msg.draw);
        else if (msg.kind === 'mail' && msg.mail?.type === 'postcard') auto(lifeId, msg.mail.desc, who, 'postcard');
    }
    function onFeed({ lifeId = store.getLifeId() } = {}) {
        if (!on() || !config().feed) return;
        const posts = lifeId === store.getLifeId() ? ctx.social.api.snapshot()?.posts : store.scoped(lifeId).getChatState()?.feed?.posts;
        for (const post of posts ?? []) {
            if (ownedByUser(post.author) || Math.abs(clock.now() - post.at) > FRESH_MS) continue;
            for (const image of post.images ?? []) if (!image.src) auto(lifeId, image.desc, post.author.contactId, 'feed');
        }
    }

    // —— 界面用的
    const here = () => store.getLifeId();
    const styles = () => listStyles(config());
    async function patch(fn) {
        kernel.guard();
        await store.mutateSettings(s => { s.draw = drawSettings({ ...s.draw, ...fn(s.draw) }); });
        if (!on()) clear();
        bus.emit('draw:changed', { settings: true });
    }
    async function edit(desc, fn) {
        kernel.guard();
        const lifeId = here(), key = drawKey(desc);
        const done = await store.scoped(lifeId).mutatePhone(phone => { const item = phone.drawings?.[key]; if (item) fn(item, phone); return !!item; });
        if (!done) reject('这张还没画过');
        bus.emit('draw:changed', { key, lifeId, phase: '' });
    }

    const api = {
        available: !!keys, relay: !!keys?.relay,
        models: DRAW_MODELS.map(({ id, name }) => ({ id, name })), samplers: DRAW_SAMPLERS, schedules: DRAW_SCHEDULES, sizes: Object.keys(DRAW_SIZES),
        settings: () => ({ ...structuredClone(config()), styles: structuredClone(styles()), usedToday: used() }),
        update: next => patch(() => {
            const { enabled, feed, relay, model, daily, scene, people, cloudQueue, queueUrl } = next;
            if (queueUrl && !cleanQueueUrl(queueUrl)) reject('排队地址要以 https:// 开头，后面不带参数');
            return Object.fromEntries(Object.entries({ enabled, feed, relay, model, daily, scene, people, cloudQueue, queueUrl }).filter(([, value]) => value !== undefined));
        }),
        /** 一句描述现在画成什么样了。 */
        of(desc) {
            const key = drawKey(desc), item = drawText(desc) && record(here(), key), state = states.get(slot(here(), key));
            return { src: usable(item?.src), phase: state?.phase ?? '', message: state?.message ?? '', on: on() };
        },
        detail(desc) {
            const item = record(here(), drawKey(desc));
            return item ? structuredClone({ ...item, src: usable(item.src), versions: (item.versions ?? []).filter(usable), styleName: styles().find(style => style.id === item.style)?.name ?? '' }) : null;
        },
        /** 点一下画出来，或者再画一张。 */
        async make(desc, { contactId, place = 'chat', rewrite = false } = {}) {
            kernel.guard();
            const text = drawText(desc), lifeId = here();
            if (!config().enabled || !keys) reject('先到设置里打开生图');
            if (host.storage?.readOnly) reject('这个标签页只能看，回到先打开的那个再画');
            if (!text) reject('这张照片没有描述，画不了');
            await pickRoute();
            const key = drawKey(text), item = record(lifeId, key);
            enqueue({ lifeId, key, desc: text, contactId, place, prompt: rewrite ? await writeAgain() : item?.prompt }, { front: true });
            function writeAgain() { return edit(text, kept => { delete kept.prompt; }).then(() => undefined); }
        },
        async setPrompt(desc, { size, scene, people = [] }) {
            const prompt = { size: Object.hasOwn(DRAW_SIZES, size) ? size : 'tall', scene: decent(scene).slice(0, 4000), people: people.map(decent).filter(Boolean).slice(0, 4) };
            if (!prompt.scene) reject('画面不能空着');
            await edit(desc, item => { item.prompt = prompt; });
        },
        use: (desc, src) => edit(desc, item => { if (item.versions.includes(src)) item.src = src; }),
        /** 收回真图，换回原来的示意图。 */
        async clear(desc) {
            kernel.guard();
            const lifeId = here(), key = drawKey(desc);
            await store.scoped(lifeId).mutatePhone(phone => { delete phone.drawings?.[key]; });
            tried.add(slot(lifeId, key));
            states.delete(slot(lifeId, key));
            bus.emit('draw:changed', { key, lifeId, phase: '' });
        },
        key: {
            async status() {
                if (!keys) return { device: false, tavern: false };
                const [device, tavern] = await Promise.all([keys.deviceKey(), keys.inTavern().catch(() => false)]);
                return { device: !!device, tavern };
            },
            async save(value, { remember = true } = {}) {
                kernel.guard();
                const key = String(value ?? '').trim().replace(/^Bearer\s+/i, '');
                if (!/^[\x21-\x7e]{20,2000}$/.test(key)) reject('这不像 NovelAI 的 key，请重新复制一遍');
                await keys.save(key, remember);
                bus.emit('draw:changed', { settings: true });
            },
            async forget() { kernel.guard(); await keys.forget(); bus.emit('draw:changed', { settings: true }); },
        },
        queue: {
            address: line.address,
            /** 只看排队服务在不在，不排队也不画。 */
            async check() { kernel.guard(); await line.check(); },
        },
        styles: {
            async save(raw) {
                const style = cleanStyle({ ...raw, miao: config().styles.find(item => item.id === raw?.id)?.miao }) ?? reject('画师串不能空着');
                await patch(s => {
                    const at = s.styles.findIndex(item => item.id === style.id);
                    if (at < 0 && s.styles.length >= MAX_STYLES) reject(`最多存 ${MAX_STYLES} 套画风`);
                    return { styles: at < 0 ? [...s.styles, style] : s.styles.with(at, style) };
                });
                return style.id;
            },
            remove: id => patch(s => ({ styles: s.styles.filter(style => style.id !== id) })),
            export: ids => exportStyles(config().styles.filter(style => !ids || ids.includes(style.id))),
            async import(json) {
                const { styles: added, bad, moved } = importStyles(json, styles().map(style => style.name));
                if (config().styles.length + added.length > MAX_STYLES) reject(`最多存 ${MAX_STYLES} 套画风，先删掉几套`);
                await patch(s => ({ styles: [...s.styles, ...added] }));
                return { count: added.length, bad, moved };
            },
            /** 同一个酒馆里的喵喵文生图存着几套。 */
            miaoCount: () => host.miao?.profiles().length ?? 0,
            async syncMiao() {
                const profiles = host.miao?.profiles() ?? [];
                if (!profiles.length) reject('这个酒馆里没有喵喵文生图的画师串');
                let result;
                await patch(s => { const { styles: next, ...rest } = syncMiao(profiles, s.styles); result = rest; return { styles: next }; });
                return result;
            },
        },
        /** 联系人的长相和专用画风。 */
        async setContact(contactId, { looks, style }) {
            kernel.guard();
            await store.mutatePhone(phone => {
                const contact = phone.contacts[contactId] ?? reject('找不到这位联系人');
                if (looks !== undefined) contact.looks = String(looks).trim().slice(0, 1000);
                if (style !== undefined) contact.drawStyle = styles().some(item => item.id === style) ? style : '';
            });
            bus.emit('contact:changed', { contactId });
        },
    };

    return {
        api,
        module: {
            id: 'draw',
            activate() {
                offs = [bus.on('message:added', onMessage), bus.on('feed:landed', onFeed), bus.on('floor:changed', () => onFeed())];
            },
            deactivate() { offs.forEach(off => off()); offs = []; clear(); states.clear(); drafts.clear(); },
        },
    };
}
