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
            ui.askClean({
                tokens: hint.tokens,
                stillHere,
                async sendRaw(close) {
                    if (hint.confirmation) {
                        close();
                        const result = await ctl.act('confirmFloorSend', hint.confirmation);
                        if (!result.ok) failed(text, result.error, true);
                        return;
                    }
                    await data.dismissCardCleanPrompt(hint.chatId);
                    close();
                    if (stillHere() && input.alive() && (!text || input.text === text)) await send(text);
                },
            });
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
    /** 表情、图片这些放进待发送之后：没选「攒几句」就接着发，输入框里写了一半的话不带走。 */
    const sendQueued = () => (isBatching(data) ? undefined : send(''));
    return {
        send, sendQueued,
        /** 给富消息表单用的 data：写好一条就按上面的规矩发。 */
        richData: () => ({ ...data, async queueDraft(...args) {
            const draft = await data.queueDraft(...args);
            queueMicrotask(sendQueued);
            return draft;
        } }),
    };
}
