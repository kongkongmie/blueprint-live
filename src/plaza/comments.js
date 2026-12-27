import { stripThinking } from '../memory/output-protocol.js';
import { commentRequest } from './comment-prompt.js';

export function commenting(ctx,guard,send,upload) {
    return function compose(post,comments,{ replyTo, anonymous, text, contactId }) {
        const session = guard();
        const body = { post:post.id, anonymous:!!anonymous, ...(replyTo && { replyTo }) };
        const actor = contactId && ctx.api.getContact(contactId);
        if (contactId && (!actor || actor.kind === 'group' || actor.isBrain)) throw Error('请选择一位联系人');
        if (actor && actor.name.length > 40) throw Error('角色名超过了 40 字');
        const life = ctx.store.getLifeId(), chat = ctx.host.getChatId?.();
        const check = () => {
            if (guard().token !== session.token || life !== ctx.store.getLifeId() || chat !== ctx.host.getChatId?.())
                throw Error('已切换身份，请重新打开帖子');
        };
        // 同一次点击的重试只补发已有文字，避免重复请求副 API。
        let payload; const uploads = new Map();
        return async function submit() {
            check();
            if (!payload) {
                if (actor) {
                    const { messages } = commentRequest(ctx.getSettings(),actor,post,comments,replyTo);
                    const result = await ctx.subApi.request({ messages, purpose:'plaza',priority:'interactive',manual:false });
                    check();
                    const words = stripThinking(result.text);
                    if (!words || words.length > 800 || /【(?:心声|小本本|私聊|档案)】|<\/?(?:think|preprint|blueprint_archive)/i.test(words))
                        throw Error('没有收到合适的短评，未发送');
                    payload = { ...body,kind:'character',role:actor.name,text:words };
                } else {
                    if (!text?.trim() || text.length > 800) throw Error('请填写 1 到 800 字的评论');
                    payload = { ...body,kind:'person',text:text.trim() };
                }
            }
            try {
                const src = actor && (ctx.api.getContactAvatar?.(actor.id) || actor.avatar);
                if (src && upload && payload.roleAvatar === undefined) payload.roleAvatar = await upload(src,true,uploads);
                check();
                return await send('/comments',payload);
            }
            catch (e) { if (actor) e.retryComment = submit; throw e; }
        };
    };
}
