// 一起待着时打字：一批话一次请求，等回话时再打的先攒着。只走副 API。
// stay 上多出 talk（说过的话，进记录）、queue（攒着的）、sending、failed（没发出去的字）、talkError。
import { freeSlot, latest, parseStayReply, stayElapsed } from '../../memory/stay-format.js';
import { assertCanChat, bondReason } from '../bond/state.js';
import { stageRequest } from '../call.js';
import { LiveError } from '../errors.js';

const MAX_TEXT = 200;
const MAX_QUEUE = 10;
const RECALL = 12; // 带给模型的最近几句

export function createStayTalk(ctx, { current, running, save, changed }) {
    const { store, kernel, clock, subApi } = ctx;
    let turn = null;

    /** 模型要看的现状：第几分钟、整段的安排、手头的事、刚才说过什么。 */
    function situation(stay, asking) {
        const elapsed = stayElapsed(stay, clock.now()), { beats } = stay.script;
        const said = [...beats.filter(beat => beat.kind === 'say'), ...stay.heard, ...stay.talk]
            .filter(line => line.at <= elapsed && !asking.includes(line)).sort((a, b) => a.at - b.at).slice(-RECALL);
        return { minute: Math.floor(elapsed / 60_000), doing: beats[latest(beats, 'do', elapsed)]?.text ?? '',
            plan: beats.filter(beat => beat.kind === 'do').map(beat => ({ minute: Math.floor(beat.at / 60_000), text: beat.text })),
            said: said.map(({ who, text }) => ({ who: who === 'me' ? 'me' : 'ta', text })), texts: asking.map(line => line.text) };
    }

    async function send() {
        const mine = current();
        if (turn || !mine.queue.length) return;
        const batch = mine.queue.splice(0), controller = new AbortController(), untrack = kernel.requests.track(controller);
        const stale = () => current() !== mine || turn !== controller || !running();
        turn = controller;
        Object.assign(mine, { sending: batch, talkError: '' });
        changed();
        try {
            const { lifeId, contactId, what, goal, minutes } = mine;
            if (bondReason(store.getPhoneState()?.threads[contactId]?.bond)) await assertCanChat(ctx, contactId);
            const reply = situation(mine, batch);
            const { messages, contact, userLabel } = stageRequest(ctx, { lifeId, contactId, mode: 'stay', input: reply.texts.join('\n'), stay: { what, goal, minutes, reply } });
            const result = await subApi.request({ messages, signal: controller.signal, purpose: 'life-stay', priority: 'interactive', manual: false });
            if (stale()) return;
            const lines = parseStayReply(result.text, { speaker: contact.name, selfNames: [userLabel] });
            if (!lines.length) throw new LiveError('unknown', '没收到 TA 的回话');
            let from = stayElapsed(mine, clock.now());
            const taken = [...mine.script.beats.filter(beat => beat.kind === 'say'), ...mine.talk.filter(line => line.who === 'ta')].map(line => line.at);
            for (const text of lines) {
                const at = freeSlot(taken, from);
                mine.talk.push({ at, who: 'ta', text });
                from = at;
                taken.push(at);
            }
        } catch (error) {
            if (stale() || controller.signal.aborted) return; // 关总开关时内核先掐请求，话照样算说过
            // 没发出去的从记录里拿掉，字留着重发
            const back = [...batch, ...mine.queue.splice(0)];
            mine.talk = mine.talk.filter(line => !back.includes(line));
            mine.failed = back.map(line => line.text);
            mine.talkError = error?.message || '信号断了一下';
        } finally {
            untrack();
            if (turn === controller) {
                turn = null;
                mine.sending = [];
                if (current() === mine && running() && !controller.signal.aborted) {
                    void save().catch(error => ctx.logger?.warn?.('[蓝图Live] 一起待着没存上', error));
                    changed();
                    void send();
                }
            }
        }
    }

    function queue(texts) {
        const stay = current(), at = stayElapsed(stay, clock.now());
        const lines = texts.map(text => ({ at, who: 'me', text }));
        stay.talk.push(...lines);
        stay.queue.push(...lines);
        Object.assign(stay, { failed: [], talkError: '' });
        void save().catch(error => ctx.logger?.warn?.('[蓝图Live] 一起待着没存上', error));
        changed();
        void send();
    }

    return {
        fresh: () => ({ talk: [], queue: [], sending: [], failed: [], talkError: '' }),
        view: stay => ({ busy: stay.sending.length > 0, waiting: [...stay.sending, ...stay.queue].map(line => line.text), failed: [...stay.failed], error: stay.talkError }),
        /** 说一句。上次没发出去的一起带上。 */
        say(input) {
            const stay = current(), text = String(input ?? '').replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT);
            if (!text) return;
            if (stay.queue.length + stay.failed.length >= MAX_QUEUE) throw new LiveError('rejected', '攒得有点多了，等 TA 回一下');
            queue([...stay.failed, text]);
        },
        resend() {
            const stay = current();
            if (stay.failed.length) queue([...stay.failed]);
        },
        cancel() {
            const waiting = turn;
            turn = null;
            waiting?.abort(new LiveError('cancelled', '不等了'));
        },
    };
}
