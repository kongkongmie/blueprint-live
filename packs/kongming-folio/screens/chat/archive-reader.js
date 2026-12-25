import { btn, esc } from '../../parts.js';

export function archiveBar(arch) {
    return arch.hasMore
        ? `<div class="lv-archive-bar">${arch.loading
            ? '<button type="button" class="lv-btn lv-paperbtn lv-archive-more" data-act="load-more" disabled>正在读取更早记录…</button>'
            : btn('load-more', `查看更早（还有 ${arch.remainingCount} 条）`, 'lv-paperbtn lv-archive-more')}${arch.error ? `<div class="lv-archive-err" role="status">${esc(arch.error)}</div>` : ''}</div>`
        : (arch.loadedShards > 0 ? `<div class="lv-archive-bar"><span class="lv-archive-end">已到最早记录（共加载 ${arch.loadedShards} 段归档 · 只读）</span></div>` : '');
}

export function restoreThreadScroll(why, nextT, { prevTop, prevHeight, stick, scrollDown }) {
    if (why === 'archive-loaded' && nextT) {
        nextT.scrollTop = Math.max(0, prevTop + (nextT.scrollHeight - prevHeight));
    } else if ((why === 'archive-loading' || why === 'archive-error') && nextT) {
        nextT.scrollTop = prevTop;
    } else if (stick || why === 'draft') {
        scrollDown();
    } else if (nextT) {
        nextT.scrollTop = prevTop;
    }
}
