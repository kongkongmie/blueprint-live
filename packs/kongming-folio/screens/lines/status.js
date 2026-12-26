// 三样接口现在各用的是哪个：设置第一层和几处旧页面都写这一句。
import { btn, esc, go, icon } from '../../parts.js';
import { lineTitle } from '../line-check.js';

const EMPTY = '还没填';
export const keyName = item => `${item.name || '没起名'} · 尾号 ${item.tail}`;

export function chatStatus(data) {
    const line = data.getTransportStatus();
    return line.configured ? lineTitle(line.line) || '接好了' : EMPTY;
}

export function visionStatus(data) {
    if (data.local) {
        const id = data.local.lines.selection().vision, line = data.local.lines.list().find(item => item.id === id);
        return line ? lineTitle(line) || line.model : EMPTY;
    }
    const line = data.visionLines.list().find(item => item.active);
    if (!line) return EMPTY;
    return [...new Set([line.name, line.mode === 'profile' ? '酒馆连接配置' : line.model])].join(' · ');
}

/** 生图这句要去问密钥库，先占位再补。总开关关着不问。 */
export async function drawStatus(data) {
    if (!data.draw?.available) return EMPTY;
    if (!data.isEnabled()) return '总开关关着';
    const active = (await data.draw.key.list()).find(item => item.active);
    return active ? `NovelAI · ${keyName(active)}` : EMPTY;
}

export function fillDrawStatus(el, data) {
    const out = el.querySelector('[data-draw-status]');
    if (out) void drawStatus(data).catch(() => '没读到').then(text => { out.textContent = text; });
}

/** 设置第一层的「接口」块。 */
export function linesBlock(data) {
    const row = (key, title, text) => go('settings/lines/' + key, `<span><b>${title}</b><small${key === 'draw' ? ' data-draw-status' : ''}>${esc(text)}</small></span>${icon('right', 16)}`, 'lv-setlink');
    return `<section class="lv-setblock lv-linesum"><h3>接口</h3>${row('chat', '聊天', chatStatus(data))}${row('vision', '识图', visionStatus(data))}${data.draw?.available ? row('draw', '生图', '…') : ''}</section>`;
}

/** 别的设置页里不再摆表单，只写现状，点了去接口页。 */
export const linePointer = (key, title, text) => `<div class="lv-linerow"><span><b>${title}</b><small class="lv-linename" data-line-now="${key}">${esc(text)}</small></span>${btn('go:settings/lines/' + key, '去接口页改', 'lv-paperbtn')}</div>`;
