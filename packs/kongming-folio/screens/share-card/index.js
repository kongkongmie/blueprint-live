import { editor } from './editor.js';

const brainFace = new URL('../../media/brain.svg', import.meta.url).href;
// 保留原页面及其滚动、筛选和输入状态。
export function openShare(el, ctx, type, id, picked) {
    const { ui, data } = ctx;
    try {
        const draft = data.plaza.draft(type,id);
        if (type === 'chat' && data.getContact?.(id)?.isBrain) {
            const preview = draft.preview;
            draft.preview = opts => {
                const result = preview(opts);
                // 主脑没设头像时沿用聊天里的默认图标，打码时仍走通用头像。
                if (opts.maskThem === false) for (const row of result.post.card.people) {
                    if (!row.mine && !row.src) row.src = brainFace;
                }
                return result;
            };
        }
        const selected = draft.entries?.flatMap((m,i) => !picked || picked.has(m.id) ? [i] : []);
        if (picked && selected.length !== picked.size) throw Error('所选消息中有无法分享的内容');
        if (picked && selected.length > 12) throw Error('最多选 12 条');
        if (!el.isConnected) return;
        const page = el.ownerDocument.createElement('div');
        page.className = 'lv-page lv-sc-page';
        const scroll = [...el.querySelectorAll('.lv-scroll,.lv-thread')].map(node => [node,node.scrollTop]);
        const close = () => {
            if (!page.isConnected) return;
            page.remove();
            el.style.display = '';
            for (const [node,y] of scroll) node.scrollTop = y;
        };
        el.after(page);
        el.style.display = 'none';
        ui.onLeave(close);
        try { editor(page,ctx,draft,picked ? selected : selected?.slice(-4),close,!picked); }
        catch (e) { close(); throw e; }
    } catch (e) { ui.toast(e.message); }
}
