import { createAmbient } from './ambient/index.js';
import { assertCanChat, bondReason } from './bond/state.js';
// 一起待着：开始时一次请求写好整段，之后只按起止时刻放出来，不再请求。只走副 API。
// 进行中的存在 phone.stayNow；待满、提前结束、进线下模式、切走人生、关总开关都会收尾，变成聊天里的一张卡片。
// 中途关了网页，下次进来按最后记下的时刻补成一张。没放出来的话只留在这里，界面拿不到。
import { describeStay, latest, MINUTE, parseStay, STAY_KINDS, STAY_MINUTES, stayElapsed, stayTime } from '../memory/stay-format.js';
import { clockText } from '../memory/relative-time.js';
import { createThread, makeId } from '../storage/schema.js';
import { BRAIN } from './brain.js';
import { stageRequest } from './call.js';
import { LiveError } from './errors.js';
import { createStayTalk } from './stay/talk.js';

const LOOK = 5000; // 锁屏时定时器会停，隔几秒看一眼钟，醒来就能对上
const STIRS = {
    awake: ['TA 抬头看了你一眼', 'TA 冲你晃了晃手，没停下手里的事', '那边轻轻敲了两下桌子', 'TA 往镜头这边挪了挪'],
    sleep: ['那边翻了个身', '只有很轻的呼吸声', '被子窸窣响了一下'],
};

/** 写成聊天里的一张卡片。同一段重复写只会更新；不到一分钟的不留。 */
export function settleStay(phone, stay, at, offsetMinutes, parted = false) {
    if (phone.stayNow?.id === stay.id) delete phone.stayNow;
    const ms = stayElapsed(stay, at);
    if (!phone.contacts[stay.contactId] || ms < MINUTE) return null;
    const { script, minutes } = stay, full = ms >= minutes * MINUTE;
    const talk = (stay.talk ?? []).filter(line => line.at <= ms);
    const lines = [...script.beats.filter(beat => beat.kind === 'say' && beat.at <= ms), ...stay.heard, ...talk].sort((a, b) => a.at - b.at)
        .map(({ at, text, who }) => ({ at, text, ...(who === 'me' && { who }) }));
    const bye = full ? script.end : parted ? script.early : '';
    if (bye) lines.push({ at: ms, text: bye });
    const card = { what: stay.what, goal: stay.goal, minutes, duration: stayTime(ms), full,
        doing: script.beats[latest(script.beats, 'do', ms)]?.text ?? '', last: lines.findLast(line => line.who !== 'me')?.text ?? '' };
    const thread = phone.threads[stay.contactId] ??= createThread(stay.contactId);
    const msg = { id: stay.id, from: 'me', kind: 'stay', ...card, text: describeStay({ ...card, talk }), lines, createdAt: at, displayTime: clockText(at, offsetMinutes),
        deliveryState: 'sent', visibility: 'private', markedForStory: false, origin: 'live' };
    const index = thread.hotMessages.findIndex(m => m.id === stay.id);
    if (index < 0) thread.hotMessages.push(msg); else thread.hotMessages[index] = msg;
    return msg;
}

export function createStay(ctx) {
    const { store, kernel, clock, bus, subApi, offsetMinutes, calling = () => null, logger = console } = ctx;
    let stay = null; // { id, lifeId, contactId, what, goal, minutes, phase:'preparing'|'running'|'ended', error, busy, startedAt, pausedAt, pausedMs, script, poked, heard, endedAt, msg }
    let turn = null, timer = null, passed = 0;

    const open = () => !!stay && stay.phase !== 'ended';
    const running = () => stay?.phase === 'running';
    const ambient = createAmbient(() => running() && kernel.isEnabled() && stayElapsed(stay, clock.now()) < stay.minutes * MINUTE);
    const changed = () => bus.emit('stay:changed', { threadId: stay?.contactId, phase: stay?.phase });
    const quietly = promise => void promise.catch(error => logger.warn?.('[蓝图Live] 一起待着没存上', error));
    const record = () => { const { id, contactId, what, goal, minutes, startedAt, pausedAt, pausedMs, script, poked, heard, talk } = stay;
        return structuredClone({ id, contactId, what, goal, minutes, startedAt, pausedAt, pausedMs, script, poked, heard, talk, lastAt: clock.now() }); };

    function snapshot() {
        if (!stay) return null;
        const { id, lifeId, contactId, what, goal, minutes, phase, error, busy, script, pausedAt, msg } = stay;
        const base = { id, lifeId, contactId, what, goal, minutes, total: minutes * MINUTE, phase, error, busy: !!busy, paused: !!pausedAt && phase === 'running' };
        if (!script) return { ...base, elapsed: 0, doing: '', line: null };
        const elapsed = stayElapsed(stay, stay.endedAt ?? clock.now());
        const said = [...script.beats.filter(beat => beat.kind === 'say'), ...stay.talk.filter(line => line.who === 'ta')]
            .filter(line => line.at <= elapsed).sort((a, b) => a.at - b.at).at(-1);
        return { ...base, elapsed, doing: script.beats[latest(script.beats, 'do', elapsed)]?.text ?? '',
            line: said ? { at: said.at, text: said.text, ago: elapsed - said.at } : null, talk: talking.view(stay),
            ...(phase === 'ended' && { full: elapsed >= base.total, last: msg?.last ?? '', kept: !!msg }) };
    }
    const save = () => {
        const { id, lifeId } = stay, now = record();
        return store.scoped(lifeId).mutatePhone(phone => { if (stay?.id === id && running()) phone.stayNow = now; });
    };

    function stop() { kernel.timers.clearTimeout(timer); timer = null; }
    function arm() {
        stop();
        if (!running() || stay.pausedAt || !kernel.isEnabled()) return;
        const left = stay.minutes * MINUTE - stayElapsed(stay, clock.now());
        timer = kernel.timers.setTimeout(look, Math.min(LOOK, Math.max(0, left)));
    }
    function look() {
        timer = null;
        if (!running()) return;
        const elapsed = stayElapsed(stay, clock.now());
        if (elapsed >= stay.minutes * MINUTE) return quietly(finish());
        const now = [...stay.script.beats, ...stay.talk].filter(line => line.at <= elapsed).length;
        if (now !== passed) { passed = now; quietly(save()); changed(); }
        arm();
    }

    const talking = createStayTalk(ctx, { current: () => stay, running, save, changed });

    async function write() {
        const mine = stay, controller = new AbortController(), untrack = kernel.requests.track(controller);
        turn = controller;
        Object.assign(mine, { busy: true, error: '' });
        changed();
        try {
            const { lifeId, contactId, what, goal, minutes } = mine;
            if (bondReason(store.getPhoneState()?.threads[contactId]?.bond)) await assertCanChat(ctx, contactId);
            const { messages, contact, selfNames } = stageRequest(ctx, { lifeId, contactId, mode: 'stay', input: goal, stay: { what, goal, minutes } });
            const result = await subApi.request({ messages, signal: controller.signal, purpose: 'life-stay', priority: 'interactive', manual: false });
            if (stay !== mine || turn !== controller) return;
            const script = parseStay(result.text, { minutes, speaker: contact.name, selfNames });
            if (script.beats.filter(beat => beat.kind === 'say').length < 3) throw new LiveError('unknown', '没有收到内容，再试一次');
            Object.assign(mine, { phase: 'running', busy: false, script, startedAt: clock.now(), pausedAt: 0, pausedMs: 0, poked: 0, stirred: 0, heard: [], ...talking.fresh() });
            passed = 0;
            ambient.begin();
            arm();
            quietly(save());
        } catch (error) {
            if (stay === mine && turn === controller) { ambient.reset(); mine.error = error?.message || '没连上，再试一次'; }
        } finally {
            untrack();
            if (turn === controller) turn = null;
            if (stay === mine && open()) { mine.busy = false; changed(); }
        }
    }

    /** parted：用户自己说先到这儿，TA 会应一句；被线下模式、切走人生打断的没有。 */
    async function finish(parted = false) {
        if (!open()) return snapshot();
        const was = stay, waiting = turn;
        stop();
        turn = null;
        talking.cancel();
        const now = clock.now(), began = was.phase === 'running';
        // 锁屏睡过了头，也按说好的那一刻结束
        was.endedAt = was.pausedAt || (began ? Math.min(now, was.startedAt + was.pausedMs + was.minutes * MINUTE) : now);
        ambient.finish(began && stayElapsed(was, was.endedAt) >= was.minutes * MINUTE);
        Object.assign(was, { phase: 'ended', busy: false });
        waiting?.abort(new LiveError('cancelled', '不等了'));
        if (began) {
            const { lifeId, contactId, id } = was;
            await store.scoped(lifeId).mutatePhone(phone => { was.msg = settleStay(phone, was, was.endedAt, offsetMinutes, parted); });
            if (was.msg) bus.emit('message:added', { lifeId, threadId: contactId, msgId: id });
            if (was.msg?.full) bus.emit('feats:did', { act: 'stay' });
        }
        if (stay === was) changed();
        return snapshot();
    }

    /** 上次关网页时还没结束的，补成一张卡片。 */
    async function recover() {
        const lifeId = store.getLifeId(), left = store.getPhoneState()?.stayNow;
        if (lifeId == null || !left || open() && left.id === stay.id) return;
        let msg = null;
        await store.scoped(lifeId).mutatePhone(phone => { if (phone.stayNow?.id === left.id) msg = settleStay(phone, left, left.lastAt, offsetMinutes); });
        if (!msg) return;
        bus.emit('message:added', { lifeId, threadId: left.contactId, msgId: left.id });
        if (msg.full) bus.emit('feats:did', { act: 'stay' });
    }
    bus.on('context:changed', () => {
        if (!kernel.isEnabled()) return;
        // 中途去问主脑一句话不算走开
        if (open() && ![stay.lifeId, BRAIN].includes(store.getLifeId())) quietly(finish());
        quietly(recover());
    });
    bus.on('contact:changed', ({ contactId, deleted } = {}) => { if (deleted && open() && stay.contactId === contactId) quietly(finish()); });

    const live = () => { kernel.guard(); if (!running()) throw new LiveError('rejected', '这一段已经结束了'); };
    return {
        end: lifeId => (open() && stay.lifeId === lifeId ? finish() : undefined),
        with: contactId => open() && stay.contactId === contactId,
        api: {
            options: () => ({ ambient: ambient.api, kinds: { ...STAY_KINDS }, minutes: [...STAY_MINUTES] }),
            get: snapshot,
            /** 立刻返回；稿子写好才开始计时，没写成时 error 有话，可以 retry。 */
            async start(contactId, { what = 'any', minutes = 25, goal = '', sound = 'off' } = {}) {
                kernel.guard();
                if (!subApi.status({ manual: false }).configured) throw new LiveError('unconfigured', '一起待着要先接好模型，去设置里接一下');
                if (bondReason(store.getPhoneState()?.threads[contactId]?.bond)) await assertCanChat(ctx, contactId);
                const lifeId = store.getLifeId(), contact = store.getPhoneState()?.contacts?.[contactId];
                if (lifeId == null || !contact || contact.kind === 'group') throw new LiveError('rejected', '现在只能和人生里的联系人一起待着');
                if (!Object.hasOwn(STAY_KINDS, what) || !STAY_MINUTES.includes(minutes)) throw new LiveError('rejected', '选一件事和一段时间');
                if (ctx.lifeMeet?.paused?.(lifeId)) throw new LiveError('rejected', '线下模式进行中，散场之后再说');
                if (calling()) throw new LiveError('rejected', '电话还没挂');
                if (open()) {
                    if (stay.contactId === contactId && stay.lifeId === lifeId) return snapshot();
                    throw new LiveError('rejected', '你正和别人一起待着，请先结束');
                }
                stay = { id: makeId('stay', clock.now()), lifeId, contactId, what, minutes, goal: String(goal ?? '').replace(/\s+/g, ' ').trim().slice(0, 80), phase: 'preparing', error: '' };
                ambient.prepare(sound);
                void write();
                return snapshot();
            },
            async retry() {
                kernel.guard();
                if (stay?.phase === 'preparing' && !stay.busy) { ambient.prepare(); void write(); }
                return snapshot();
            },
            /** 点一下 TA：先出写好的话，用完了只有动静。 */
            async poke() {
                live();
                if (stay.pausedAt) return null;
                const { script, what } = stay, elapsed = stayElapsed(stay, clock.now());
                // 睡前的回应越写越困，时间过了大半就跳过还清醒的那几句
                const next = what === 'sleep' ? Math.max(stay.poked, Math.floor(elapsed / (stay.minutes * MINUTE) * script.pokes.length)) : stay.poked;
                const text = script.pokes[next];
                if (!text) {
                    const stirs = what === 'sleep' ? STIRS.sleep : STIRS.awake;
                    return { stir: true, text: stirs[stay.stirred++ % stirs.length] };
                }
                stay.poked = next + 1;
                stay.heard.push({ at: elapsed, text });
                await save();
                return { stir: false, text };
            },
            /** 打字说一句；立刻返回，回话到了按时刻浮出来。暂停时不说。 */
            async say(text) {
                live();
                if (!stay.pausedAt) talking.say(text);
                return snapshot();
            },
            async resend() {
                live();
                if (!stay.pausedAt) talking.resend();
                return snapshot();
            },
            async pause() {
                live();
                if (!stay.pausedAt) { stay.pausedAt = clock.now(); stop(); await save(); changed(); }
                return snapshot();
            },
            async resume() {
                live();
                if (stay.pausedAt) { stay.pausedMs += clock.now() - stay.pausedAt; stay.pausedAt = 0; arm(); await save(); changed(); }
                return snapshot();
            },
            end: () => finish(true),
        },
        module: { id: 'stay', activate: () => quietly(recover()), deactivate: async () => { ambient.reset(); stop(); try { await finish(); } catch (error) { logger.warn?.('[蓝图Live] 一起待着没存上', error); } } },
    };
}
