// 云端排队：几个人合用一把 NovelAI key 时，一次只让一个人画。协议照喵喵文生图（docs/QUEUE.md，作者已授权），两边排的是同一条队。
// 排队服务只收 key 的指纹、随机编号和状态，收不到 key、画面和图片。
// 规矩：没拿到许可绝不发图；许可只用一次；发出去没回音的算「不确定」，让服务端自己等到期，不催下一位。
import { sha256 } from '../../core/account.js';
import { LiveError } from '../../core/errors.js';

const NEEDS = ['two-phase-generation-v1', 'bounded-uncertain-v1', 'shared-nai-cooldown-v1', 'in-place-retry-v1'];
const REFUSED = new Set([400, 401, 402, 403, 409, 422, 423, 429]); // 明确没画，可以马上让位
const RETRY = [1000, 3000, 5000];
const NOT_SENT = '。图没有发出去，也没扣点';
const queueError = message => new LiveError('queue', message);
const randomId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');

export const keyPrint = key => sha256(String(key).trim());
export const pollMs = (position, cooldown = 0) => cooldown > 0 ? Math.min(30_000, Math.max(1000, cooldown)) : Math.min(15_000, 2000 + Math.max(0, position - 1) * 3000);

export function nap(ms, signal, timers = globalThis) {
    return new Promise((resolve, reject) => {
        if (signal?.aborted) return reject(signal.reason);
        const stop = () => { timers.clearTimeout(timer); reject(signal.reason); };
        const timer = timers.setTimeout(() => { signal?.removeEventListener('abort', stop); resolve(); }, ms);
        signal?.addEventListener('abort', stop, { once: true });
    });
}

export function checkService(service) {
    if (service.maintenance === true) throw queueError('排队服务在维护，过会儿再来' + NOT_SENT);
    if (!NEEDS.every(name => service.capabilities?.includes(name))) throw queueError('这个排队服务版本太旧，要先更新它' + NOT_SENT);
}

/**
 * 排到了才画一张。
 * shoot(毫秒)：真正去画；ready()：轮到了、还没发之前要做的事；onWait({ ahead, cooldown })：还在等。
 */
export async function drawInLine({ wire, url, keyHash, timeoutMs, signal, shoot, ready = () => {}, onWait = () => {}, timers, now = () => performance.now() }) {
    const cancelProof = sha256(randomId());
    const me = { key_hash: keyHash, user_id: randomId(), task_id: randomId(), protocol: 2, retry_protocol: 1 };
    let joined = false, token = '', attempt = '', outcome = 'not-sent';

    // 这些请求对同一个编号重复发没有副作用，断线可以重来；重来的只是排队，不是出图。
    async function ask(op, extra) {
        for (let tries = 0; ; tries++) {
            try { return await wire.post(url, op, { ...me, ...extra }, { ms: 15_000, signal }); }
            catch (error) {
                if (signal.aborted || !error.again || tries >= RETRY.length) throw error;
                await nap(RETRY[tries], signal, timers);
            }
        }
    }
    async function goodbye() {
        const [op, extra] = attempt ? ['finish', { lock_token: token, attempt_no: 0, attempt_id: attempt, outcome }]
            : token ? ['complete', { lock_token: token }] : ['leave-queue', { cancel_proof: cancelProof }];
        for (let tries = 0; tries <= RETRY.length; tries++) {
            try { return await wire.post(url, op, { ...me, ...extra }, { ms: 5000, last: true }); }
            catch (error) { if (!error.again) return; }
            await nap(1000); // 收尾用自己的定时器：小手机刚关掉时也要把位子还回去
        }
    }

    try {
        try {
            checkService(await wire.ping(url, signal));
            joined = true;
            let state = await ask('join-queue', { cancel_hash: sha256(cancelProof) });
            while (state.your_turn !== true) {
                if (state.your_turn !== false || !(state.position >= 1)) throw queueError('排队服务回的内容看不懂' + NOT_SENT);
                const cooldown = state.status === 'cooldown' ? Number(state.cooldown_remaining_ms) || 0 : 0;
                onWait({ ahead: state.position, cooldown });
                await nap(pollMs(state.position, cooldown), signal, timers);
                state = await ask('my-turn');
            }
            if (typeof state.lock_token !== 'string' || !state.lock_token || state.lock_token.length > 200) throw queueError('排队服务没有给许可' + NOT_SENT);
            token = state.lock_token;
        } catch (error) {
            if (signal.aborted) throw signal.reason;
            throw error instanceof LiveError ? error : queueError(error.message + NOT_SENT);
        }
        await ready();
        signal.throwIfAborted();
        let limit;
        try {
            const asked = now();
            const pass = await ask('begin-generation', { lock_token: token, attempt_no: 0, generation_timeout_ms: timeoutMs });
            if (typeof pass.attempt_id === 'string') attempt = pass.attempt_id;
            const spent = now() - asked, room = Math.min(pass.send_window_ms, pass.generation_remaining_ms);
            if (pass.your_turn !== true || pass.lock_token !== token || pass.phase !== 'possibly-sent' || pass.retry_protocol !== 1 || pass.attempt_no !== 0 || !attempt || !(spent < room)) {
                throw queueError('轮到了，但许可过期了，再试一次就好' + NOT_SENT);
            }
            limit = Math.min(timeoutMs, pass.generation_remaining_ms - spent);
        } catch (error) {
            if (signal.aborted) throw signal.reason;
            throw error instanceof LiveError ? error : queueError(error.message + NOT_SENT);
        }
        signal.throwIfAborted();
        outcome = 'uncertain';
        try {
            const result = await shoot(limit);
            outcome = 'success';
            return result;
        } catch (error) {
            if (REFUSED.has(error?.status)) outcome = 'rejected';
            else if (error?.kind === 'empty') outcome = 'success'; // 回了，只是不是图
            throw error;
        }
    } finally {
        if (joined) void goodbye();
    }
}
