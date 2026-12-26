// 聊天页的发送流程（无 DOM）：回车是直接发还是先攒着、没发成把字还回去、第一次发设定太长时先问一句。
// input = { text（可读可写）, alive(), focus() }；ui = { changed(), error(e), askClean({ tokens, sendRaw, stillHere }) }，长相由版式包画。
export const isBatching = data => data.getSettings().rules.sendMode === 'queue';

export function createChatFlow({ data, ctl, contactId, input, ui }) {
    function failed(text, error, draftsSaved) {
        if (!input.alive()) return;
        if (text && !draftsSaved && !input.text) {
            input.text = text;
            ctl.act('setDraft', text);
        }
        const hint = error?.detail;
        if (hint?.type === 'card-clean') {
            const stillHere = () => data.shouldPromptCardClean(contactId).chatId === hint.chatId;
            ui.askClean({ tokens: hint.tokens, kind: hint.kind, stillHere });
        } else ui.error(error);
        ui.changed();
    }
    /** 把 text 连同待发送的一起发出去；没发成就把字放回输入框。 */
    async function send(text) {
        if (text) { input.text = ''; ctl.act('setDraft', ''); }
        ui.changed();
        const r = await ctl.act('commit', text);
        if (!r.ok) return failed(text, r.error, r.draftsSaved);
        if (r.value?.floor && r.value.deferred) {
            r.value.done.then(result => { if (result?.failed) failed(text, result.error, true); }, error => failed(text, error, true));
        }
        input.focus();
    }
    /** 现在在哪段人生 / 哪个聊天哪一楼；放进待发送之前记一下。 */
    const place = () => {
        const c = data.context?.get?.();
        return c ? JSON.stringify([c.type, c.lifeId, c.chatId, c.floorIndex, c.swipeId]) : '';
    };
    /** 表情、图片这些放进待发送之后：没选「攒几句」就接着发，输入框里写了一半的话不带走。
     *  途中换了地方（from 对不上）只留草稿：提交认的是当前会话，会替那边发出去。 */
    const sendQueued = (from = place()) => (from !== place() || isBatching(data) ? undefined : send(''));
    return {
        send, sendQueued, place,
        /** 给富消息表单用的 data：写好一条就按上面的规矩发。 */
        richData: () => ({ ...data, async queueDraft(...args) {
            const from = place();
            const draft = await data.queueDraft(...args);
            queueMicrotask(() => sendQueued(from));
            return draft;
        } }),
    };
}
