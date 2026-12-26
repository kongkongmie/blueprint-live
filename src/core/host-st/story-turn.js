import { findGuideFloor } from '../guide-retract.js';

export function createStoryTurn({ ctx, win }) {
    /** 撤回引导用户楼。返回 true=已删、false=该删没删成（留在正文里）、null=没有东西可删（引导句根本没发出去）。 */
    async function retractGuide({ before, line, sentIdx }) {
        const c = ctx();
        const hit = findGuideFloor(c.chat, { before, line, sentIdx });
        if (hit.index < 0) return hit.reason === 'not_found' || hit.reason === 'no_guide' ? null : false;
        const mes = c.chat[hit.index];
        try {
            if (typeof c.deleteMessage === 'function') await c.deleteMessage(hit.index);
            else await c.executeSlashCommandsWithOptions?.(`/cut ${hit.index}`);
        } catch { return false; }
        return !(c.chat ?? []).includes(mes);
    }
    // 酒馆的全局正则（仅发送的那一批也算）：模型在酒馆里读到什么，手机就读到什么。引擎没就绪时原样返回，后面还有一道自己的清洗。
    let regexEngine = null;
    if (win.document) void import('/scripts/extensions/regex/engine.js').then(m => { regexEngine = m; }, () => {});
    const cleaned = new Map();
    let cleanedAt = 0;
    function cleanStory(text, isUser = false) {
        const raw = String(text ?? '');
        if (!regexEngine || !raw) return raw;
        // 重画时会反复读同几楼，记几秒；过期重算，改了正则很快生效。
        if (Date.now() - cleanedAt > 5000) { cleaned.clear(); cleanedAt = Date.now(); }
        const key = (isUser ? 'u' : 'a') + raw;
        if (!cleaned.has(key)) {
            let out = raw;
            const { getRegexedString, regex_placement } = regexEngine;
            // 当作最新一楼来洗：按楼数缩成摘要的正则不该动这里，摘要另外给了。
            try { out = getRegexedString(raw, isUser ? regex_placement.USER_INPUT : regex_placement.AI_OUTPUT, { isPrompt: true, depth: 0 }); } catch { /* 原样 */ }
            cleaned.set(key, String(out ?? raw));
        }
        return cleaned.get(key);
    }
    let active = null;
    return {
        cleanStory,
        /**
         * 见面确认后让正文续写一轮：把引导句写进酒馆输入框并点发送（和用户自己发一句完全同路径，S2 已验）。
         * 实测：/trigger 与空输入直接 Generate 在这里不出请求，所以必须经输入框发送。
         * 成功 = 引导之后 GENERATION_ENDED 时楼层数 >= 发送前 + 2（用户楼 + 正文楼），返回 { floor }。
         * 失败（被中止 / 没写出新楼 / 超时 / 报错）：reject，并自动撤回引导用户楼——只删本次写入的那一条
         * （MESSAGE_SENT 的楼层 id + 内容双重核对，后面已有 AI 楼则不删），错误上带 guideRetracted: true | false。
         */
        async requestStoryTurn({ timeoutMs = 180_000, guide = '', validate = () => {} } = {}) {
            const c = ctx();
            const line = String(guide).replace(/\s+/g, ' ').trim();
            const box = win.document?.querySelector('#send_textarea');
            const send = win.document?.querySelector('#send_but');
            validate();
            const rows = c.chat;
            const chatId = c.getCurrentChatId?.();
            const group = c.groupId;
            const card = c.characterId;
            const sameSession = () => {
                const current = ctx();
                return current.chat === rows && current.getCurrentChatId?.() === chatId
                    && current.groupId === group && current.characterId === card;
            };
            if (active?.sameSession()) throw new Error('正文正在生成');
            const before = (rows ?? []).length;
            const draft = box?.value;
            let changed = false;
            const onInput = event => { if (event.isTrusted !== false) changed = true; };
            const need = line && box && send ? 2 : 1;
            const { eventSource } = c;
            const types = c.eventTypes;
            let settle, sentIdx = null;
            const finished = new Promise((resolve, reject) => { settle = { resolve, reject }; });
            let switched = false;
            const ownsTurn = () => active === ticket && !switched && sameSession();
            const ticket = { sameSession };
            active = ticket;
            const onEnd = () => !ownsTurn() ? settle.reject(new Error("聊天已切换")) : ((ctx().chat ?? []).length >= before + need ? settle.resolve({ floor: ctx().chat.length - 1 }) : settle.reject(new Error('正文没有写出新的楼层')));
            const onStop = () => settle.reject(new Error('正文生成被中止'));
            const onSent = id => { if (ownsTurn() && sentIdx == null && Number.isInteger(id) && id >= before) sentIdx = id; };
            eventSource.on(types.GENERATION_ENDED, onEnd);
            eventSource.on(types.GENERATION_STOPPED, onStop);
            if (types.MESSAGE_SENT) eventSource.on(types.MESSAGE_SENT, onSent);
            const onSwitch = () => {
                switched = true;
                settle.reject(new Error('聊天已切换'));
            };
            if (types.CHAT_CHANGED) eventSource.on(types.CHAT_CHANGED, onSwitch);
            const timer = setTimeout(() => { try { if (ownsTurn()) ctx().stopGeneration?.(); } catch { /* 停不了就算了 */ } settle.reject(new Error('正文生成超时')); }, timeoutMs);
            try {
                if (need === 2) {
                    box.value = line;
                    box.dispatchEvent(new win.Event('input', { bubbles: true }));
                    box.addEventListener?.('input', onInput);
                    validate();
                    if (!ownsTurn() || rows?.length !== before || box.value !== line) throw new Error('发送前正文或输入框已变化');
                    send.click();
                } else Promise.resolve(c.executeSlashCommandsWithOptions('/trigger await=true')).catch(error => settle.reject(error));
                return await finished;
            } catch (error) {
                if (need === 2 && ownsTurn()) error.guideRetracted = await retractGuide({ before, line, sentIdx });
                throw error;
            } finally {
                clearTimeout(timer);
                if (types.CHAT_CHANGED) eventSource.removeListener(types.CHAT_CHANGED, onSwitch);
                box?.removeEventListener?.('input', onInput);
                if (need === 2 && ownsTurn() && !changed && (box.value === '' || box.value === line)) {
                    box.value = draft;
                    box.dispatchEvent(new win.Event('input', { bubbles: true }));
                }
                if (active === ticket) active = null;
                eventSource.removeListener(types.GENERATION_ENDED, onEnd);
                eventSource.removeListener(types.GENERATION_STOPPED, onStop);
                if (types.MESSAGE_SENT) eventSource.removeListener(types.MESSAGE_SENT, onSent);
            }
        },
    };
}
