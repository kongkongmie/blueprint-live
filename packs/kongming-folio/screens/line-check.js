// 空明手札 · 接没接好模型：开局页、主屏、设置页共用的一行，外加开局那句「要不要让 TA 主动找你」。
import { btn, esc, go } from '../parts.js';
import { showError, withBusy } from './shared.js';

export const ROUTE_NAMES = { blueprint: '蓝图主脑接的模型', connection: '酒馆连接配置', main: '写正文的模型（会花正文的额度）', none: '还没接' };
const connect = (data, path, text = '去接模型', cls = 'lv-smallprimary') => (data.capabilities?.localTools
    ? `<button type="button" class="lv-btn ${cls}" data-local-book="lines">${text}</button>` : go(path, text, cls));

const SIGHT = { direct: '能直接看图', probe: '看图还没测过，第一次发图时会先试', assistant: '看不了图，由识图助手转述', none: '看不了图，TA 只收到文字', off: '' };
/** 「线路名 · 模型名」；都读不到就是空的。 */
export const lineTitle = line => [...new Set([line?.name, line?.model].filter(Boolean))].join(' · ');

/** 开局页和设置页：现在靠什么回信，旁边能当场测。 */
export function lineRow(ctx, path) {
    const { data } = ctx, line = data.getTransportStatus();
    return `<div class="lv-linerow" data-ready="${line.configured}"><span><b>${line.configured ? '模型接好了' : '还没接模型'}</b>${line.configured && lineTitle(line.line) ? `<small class="lv-linename">现在用：${esc(lineTitle(line.line))}</small>` : ''}<small data-line-result role="status">${line.configured ? `用${esc(data.capabilities?.localTools ? '手札里的线路' : ROUTE_NAMES[line.route] ?? '已选的线路')}回信${SIGHT[line.sight] ? '。' + SIGHT[line.sight] : ''}` : '没有模型，TA 收到消息也回不了'}</small></span>${line.configured ? btn('test-line', '测一下', 'lv-paperbtn') : ''}${connect(data, path, line.configured ? '更换' : '去接模型', line.configured ? 'lv-link' : 'lv-smallprimary')}</div>`;
}
export async function testLine(ctx, button) {
    const out = button.closest('.lv-linerow')?.querySelector('[data-line-result]');
    button.disabled = true;
    if (out) out.textContent = '正在测…';
    try {
        const { ms } = await withBusy(ctx, '正在测模型…', () => ctx.data.testReplyLine());
        if (out) out.textContent = `通了，用了 ${(ms / 1000).toFixed(1)} 秒`;
    } catch (error) {
        if (out) out.textContent = `没通：${error?.message ?? '请检查线路'}`;
        else showError(ctx, error);
    } finally { button.disabled = false; }
}

/** 主屏：没接模型时才出现。 */
export function lineNote(ctx) {
    const { data } = ctx;
    if (!ctx.isEnabled() || data.getTransportStatus().configured) return '';
    return `<div class="lv-homeask"><span><b>还没接模型</b><small>TA 收到消息也回不了</small></span>${connect(data, 'settings/lines/chat')}</div>`;
}
/** 主屏：人生里有了第一个人，问一句要不要主动。答过就不再出现。 */
export function askRoutine(ctx) {
    const { data } = ctx, life = ctx.isEnabled() ? data.getLifeWorld?.() : null;
    if (!life || life.asked || !life.total || life.active || !data.getTransportStatus().configured) return ''; // 没接模型时先说模型的事
    const limit = data.getBudgetStatus?.().limit ?? 6;
    return `<div class="lv-homeask" data-ask><span><b>让 TA 主动联系你？</b><small>每天最多用 ${limit} 次额度。</small></span><div class="lv-options">${btn('ask-routine:no', '暂不', 'lv-paperbtn')}${btn('ask-routine:yes', '开启', 'lv-smallprimary')}</div></div>`;
}
