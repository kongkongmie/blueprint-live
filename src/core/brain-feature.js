// 主脑的手机玩法只读自己的身份和经许可公开的近况。
import { renderTemplate, resolvePrompt } from '../memory/prompts.js';

export function brainFeaturePersona(ctx, contact, lifeId = ctx.store.getLifeId(), { card = false, company = false } = {}) {
    if (lifeId !== 'brain' || !contact?.isBrain) return '';
    const settings = ctx.getSettings();
    const tpl = (id, vars) => renderTemplate(resolvePrompt(id, settings).text, vars);
    const self = ctx.brain.self();
    if (company) delete self.c_knows_u; // 私聊里记下的，不写进果农也在场的地方
    const lives = card ? [] : ctx.brain.archives();
    const renderers = card ? [self.brain_persona, self.brain_custom] : Object.values(self);
    return [...renderers.map(render => render(tpl)), tpl('brain_phone_life'),
        lives.length && tpl('brain_archives', { lives: lives.join('\n') })].filter(Boolean).join('\n\n');
}
