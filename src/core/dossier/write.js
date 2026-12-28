// 写资料的那一步：发起时记下在哪段聊天、哪段人生，真正落笔前再核对一次，换了就不写。
// 人生的手机和资料在同一份设置里，一次写完；同层分两处，先写这段聊天（含手改标记）再写手机里的卡层：
// 后一步没写成，只多一个标记，不会留下没标记的改动。
import { LiveError } from '../errors.js';

export function createDossierWriter({ host, store, kernel }) {
    const place = () => ({ lifeId: store.getLifeId(), chatId: store.getLifeId() == null ? host.getChatId?.() ?? null : store.getLifeId(), key: store.getChatKey() });
    const switched = () => new LiveError('rejected', '当前聊天已切换，请重新打开');
    const check = at => {
        kernel.guard();
        if (store.getLifeId() !== at.lifeId || store.getChatKey() !== at.key) throw switched();
    };
    /** 没打开聊天时是空的，不报错。 */
    const appData = () => store.getLifeId() == null && host.getChatId?.() == null ? {} : store.getChatState()?.appData ?? {};

    /** chat(资料, 手机)、phone(手机, 资料) 都直接改传进来的草稿，chat 的返回值就是结果。同一步可能重放，别在里面往外累加。 */
    async function commit(at, { phone, chat }) {
        check(at);
        if (at.lifeId === 'brain') throw new LiveError('rejected', '主脑那部手机没有角色资料');
        if (at.lifeId != null) return store.mutateSettings(settings => {
            check(at);
            const life = settings.lives?.[at.lifeId];
            if (!life) throw switched();
            const data = life.chat.appData ??= {};
            const out = chat(data, life.phone, life.chat);
            phone?.(life.phone, data);
            return out;
        });
        if (at.chatId == null) throw new LiveError('rejected', '请先打开一段聊天');
        const out = await store.story.mutateChat(state => { check(at); return chat(state.appData ??= {}, store.story.getPhoneState(), state); }, at.chatId);
        if (phone) await store.story.mutatePhone(state => { check(at); phone(state, appData()); });
        return out;
    }
    return { place, check, appData, commit };
}
