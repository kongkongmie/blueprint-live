// 预设桥：在 GENERATION_STARTED 回调里写聊天变量 Live近况（S2 定案）。
// - dryRun === true：什么都不做
// - type === 'quiet'（总结等静默任务）或总开关关：清空旧注入
// - 其余（normal / regenerate / swipe / continue）且总开关开：写入最新近况（无内容则 ''）
// 总开关关 = 解绑监听 + 清空变量；只预留变量写入接口，不改预设。
import { effectiveState } from '../core/story-guard.js';
import { buildStoryPhoneWindow, STORY_PHONE_PROMPT } from '../memory/story-phone-window.js';
import { LIVE_VAR, buildLiveRecent } from './live-recent.js';

export function createBridge({ kernel, host, store, getState, getSettings, isStoryChat = () => true, onGenerationStart = () => {}, getNamePrompt = () => '' }) {
    const off = [];
    let installed = false;
    function previewStoryPhone(type = 'normal') {
        const rows = isStoryChat() && kernel.isEnabled() && host.getChatId() != null && !host.getHomeChatRef?.()?.isGroup
            && ['normal', 'continue', 'regenerate', 'swipe'].includes(type) ? host.getChat?.() ?? [] : [];
        return buildStoryPhoneWindow(rows, { type, budget: getSettings?.().rules?.storyPhoneTokenBudget, settings: getSettings?.(), userName: host.getUserName?.() });
    }
    function clearStoryPhone() {
        if (!installed) return;
        host.setStoryPhonePrompt(STORY_PHONE_PROMPT, '');
        installed = false;
    }

    function currentText({ keepMeeting = false, type = 'normal' } = {}) {
        const chatId = host.getChatId();
        if (chatId == null || !isStoryChat()) return '';
        try {
            const raw = getState ? getState(chatId) : store.getChatState(chatId);
            const recent = buildLiveRecent(effectiveState(raw, host.getChat?.() ?? [], { keepMeeting, currentChatId: chatId }), { currentChatId: chatId, currentHome: host.getHomeChatRef?.() ?? null, settings: getSettings?.() });
            return [recent, getNamePrompt({ type })].filter(Boolean).join('\n\n');
        } catch (e) { kernel.logger.warn?.('[蓝图Live] 近况生成失败，本轮不注入', e); return ''; }
    }
    function write(value) {
        if ((host.getVariable(LIVE_VAR) ?? '') === value) return false;
        host.setVariable(LIVE_VAR, value);
        return true;
    }
    function onGenerationStarted(type, options, dryRun) {
        if (dryRun === true || kernel.isFrozen?.()) return;
        clearStoryPhone();
        const window = previewStoryPhone(type);
        if (window.text && host.setStoryPhonePrompt) {
            host.setStoryPhonePrompt(STORY_PHONE_PROMPT, window.text);
            installed = true;
        }
        if (isStoryChat()) onGenerationStart(type);
        if (!kernel.isEnabled() || type === 'quiet') { write(''); return; }
        write(currentText({ keepMeeting: type === 'regenerate' || type === 'swipe', type })); // 重生成开场那一楼：这一轮仍带上这段会话的近况
    }

    return {
        id: 'bridge',
        /** 同步取当前近况（供预设侧扩展桥 BP.live.getRecent 使用）；关闭 / quiet 返回 ''。 */
        getRecent({ type = 'normal' } = {}) { return kernel.isEnabled() && type !== 'quiet' ? currentText({ type }) : ''; },
        previewStoryPhone,
        clear() { clearStoryPhone(); if (kernel.isEnabled()) write(''); },
        activate() {
            if (host.capabilities?.storyInjection === false || off.length) return;
            off.push(host.on(host.eventTypes.GENERATION_STARTED, onGenerationStarted));
            for (const name of ['CHAT_CHANGED', 'GENERATION_ENDED', 'GENERATION_STOPPED']) {
                const event = host.eventTypes[name];
                if (event) off.push(host.on(event, clearStoryPhone));
            }
        },
        deactivate() { if (kernel.isFrozen?.()) this.freeze(); else { this.dispose(); write(''); } },
        freeze() {
            this.dispose();
            if (host.clearLiveVariable) host.clearLiveVariable(LIVE_VAR);
            else write('');
        },
        cleanupWhenDisabled() { clearStoryPhone(); write(''); },
        dispose() { for (const unsubscribe of off.splice(0)) unsubscribe(); clearStoryPhone(); },
        isListening: () => off.length > 0,
        onGenerationStarted, // 测试直接调用
    };
}
