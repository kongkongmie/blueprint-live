// 工坊里看查手机词条用的示例手机：每条词条都要能在预览里找到。
import { resolvePrompt } from '../memory/prompts.js';
import { buildPageRequest, buildVisitRequest } from './peek-prompt.js';
import { aftermath } from './peek-traces.js';

const at = Date.UTC(2026, 11, 23, 11);
const trace = (kind, text, extra) => ({ id: kind, kind, text, at, told: false, ...extra });
const sample = () => ({
    seq: 9, at, visits: 2, place: '', mark: 0, scene: 'TA 去巷口搬书了，手机搁在柜台上充电。', wallpaper: '雨天的橱窗', remark: { text: '怕冷的那位', by: 'ta' },
    lead: '托人找一本封面有狐狸的图画书。', draft: { text: '那只狐狸是不是围红围巾', sent: false }, stop: { app: '微信', text: '话写了一半', key: 'messages' },
    leads: ['托人找一本封面有狐狸的图画书。'], spots: [], people: [{ name: '老周', who: '收旧书的', remark: '周老板' }],
    extras: [{ key: 'x1', name: '进货账', form: 'timeline', about: '哪天收了什么书' }],
    notices: [{ app: '微信', from: '老周', text: '你要的是哪一版', time: '刚刚', key: 'messages' }], seen: ['notes', 'notes:secret', 'messages'], read: ['r1'],
    pages: {
        messages: { at, visit: 1, rows: [{ id: 'r1', name: '老周', unread: 0, visit: 1, lines: [{ id: 'r2', from: '老周', text: '封面有狐狸的？' }] }] },
        notes: { at, visit: 1, rows: [{ id: 'r3', title: '狐狸', text: '问过十一家。', visit: 2 }, { id: 'r7', title: '不等', text: '谁会等一个连伞都不带的人。等了四十分钟。', visit: 2, secret: true }] },
        album: { at, visit: 1, rows: [{ id: 'r4', desc: '缺了封底的旧书', time: '昨晚', visit: 2 }] },
        browser: { at, visit: 1, rows: [{ id: 'r5', text: '旧书 缺封底 能不能补', time: '昨晚', visit: 2 }] },
        x1: { at, visit: 1, rows: [{ id: 'r6', time: '周一', text: '收了两箱旧书', place: '城南', visit: 2 }] },
    },
    traces: [trace('remark', '不怕冷了'), trace('unread', '老周')],
});
const PAGE = { peek_app_secret: 'notes', peek_form_secret: 'notes', peek_app_notes: 'notes', peek_form_notes: 'notes', peek_app_browser: 'browser', peek_form_list: 'browser', peek_app_album: 'album', peek_form_photos: 'album',
    peek_form_timeline: 'x1', peek_open: 'messages', peek_content: 'messages', peek_now: 'messages', peek_app_messages: 'messages', peek_app_social: 'messages', peek_form_messages: 'messages' };

export function previewPeek(id, settings, input) {
    const record = sample();
    if (PAGE[id]) return buildPageRequest(settings, { ...input, record, appKey: PAGE[id], secret: /secret|notes/.test(id), clock: '2026-12-23 19:00' });
    return buildVisitRequest(settings, { ...input, clock: '2026-12-23 19:00', record: ['peek_base', 'peek_touched'].includes(id) ? record : null,
        ...(id === 'peek_spots' && { spot: resolvePrompt(id, settings).text }) });
}
export const AFTER_IDS = ['peek_notice', 'peek_suspect', 'peek_known'];
export const previewAfter = settings => { const record = sample(); return aftermath(settings, record, record.traces, at); };
