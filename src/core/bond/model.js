import { buildStageMessages } from '../../memory/stage-prompt.js';
import { renderTemplate, resolvePrompt } from '../../memory/prompts.js';
import { composeState } from '../state-view.js';

export function bondPrompt(settings, id, fields = {}) {
    return renderTemplate(resolvePrompt(id, settings).text, fields);
}

export async function askBond(ctx, { lifeId, scope, contactId, purpose, input = '', bondTask, allowEmpty, priority = 'interactive' }) {
    const { kernel, store, subApi, getSettings, clock } = ctx;
    const controller = new AbortController();
    const untrack = kernel.requests.track(controller);
    const detach = ctx.bus.on('context:changed', () => {
        if (store.getLifeId() !== lifeId) controller.abort();
    });
    try {
        kernel.guard();
        const phone = scope.getPhoneState();
        const chatState = composeState({ phone, chat: scope.getChatState() });
        const who = ctx.me(lifeId);
        const userLabel = who.name || '用户';
        const { messages } = buildStageMessages({
            settings: getSettings(), chatState, contactId, userLabel, tavernPersona: who.tavernPersona,
            now: clock.now(), offsetMinutes: ctx.offsetMinutes, budget: ctx.budgetTokens,
            input, bondTask, generatedInput: true,
        });
        const result = await subApi.request({ messages, purpose, manual: false, priority, allowEmpty, signal: controller.signal });
        if (!controller.signal.aborted && kernel.isEnabled() && store.getLifeId() === lifeId) return result.text;
    } catch (error) {
        if (!controller.signal.aborted && store.getLifeId() === lifeId && kernel.isEnabled()) throw error;
    } finally {
        detach();
        untrack();
    }
}
