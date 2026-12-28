// 翻过之后，下一次回信里带什么。
// 不掷骰子，看痕迹：动过手，TA 一定知道；点开过别人的未读，可能起疑；只看不碰，什么都不说。
// 手机里写过的事几天内都算数，你问起来 TA 接得上。
import { renderTemplate, resolvePrompt } from '../memory/prompts.js';
import { appOf } from './peek-apps.js';
import { bookName, hasSecret, SECRET_BOOK, SECRET_SEEN, shownTraces } from './peek-books.js';
import { rowText } from './peek-record.js';

const REMEMBER_FOR = 3 * 86400_000;
const clip = text => { const chars = Array.from(String(text ?? '')); return chars.length > 48 ? chars.slice(0, 48).join('') + '…' : chars.join(''); };
const unique = list => [...new Set(list.filter(Boolean))];

/** 有些行这次没内容，「标题：」后面空着的整行省掉。 */
export function fillLines(settings, id, vars) {
    const text = resolvePrompt(id, settings).text.split('\n')
        .filter(line => { const slots = [...line.matchAll(/\{\{(\w+)\}\}/g)]; return !slots.length || slots.some(([, name]) => String(vars[name] ?? '').trim()); });
    return renderTemplate(text.join('\n'), vars);
}

const sentence = ({ kind, text, where, secret }) => ({
    sent: `替 TA 发出了没写完的「${text}」`, remark: `把给<user>的备注改成了「${text}」`, note: `在${bookName({ secret }, '备忘录')}「${where}」底下添了一行「${text}」`,
}[kind] ?? '');
export const touchedText = traces => traces.map(sentence).filter(Boolean).join('；');

/** 这趟翻开看过的内容，挑几条带着。 */
function openedText(record, secret) {
    const out = [], fresh = (page, own) => page.rows.filter(row => row.visit === record.visits && !!row.secret === own).slice(0, 3).map(rowText);
    for (const key of record.seen) {
        const app = appOf(record, key), page = record.pages[key];
        if (!app || !page) continue;
        const rows = app.form === 'messages'
            ? page.rows.filter(row => record.read.includes(row.id)).slice(0, 2).map(row => `和${row.name}：${row.lines.slice(-2).map(line => `${line.from}说「${line.text}」`).join('，')}`)
            : fresh(page, false);
        if (rows.length) out.push(`${app.name}（${rows.map(clip).join('；')}）`);
    }
    const hidden = secret && record.seen.includes(SECRET_SEEN) && record.pages.notes ? fresh(record.pages.notes, true) : [];
    if (hidden.length) out.push(`${SECRET_BOOK}（${hidden.map(clip).join('；')}）`);
    return out.slice(0, 6).join('；');
}

/** traces：TA 还没回应过的痕迹。返回拼好的一段，没什么可说就是空的。 */
export function aftermath(settings, record, left, now) {
    if (!record) return '';
    const traces = shownTraces(settings, left);
    const touched = touchedText(traces), unread = unique(traces.filter(trace => trace.kind === 'unread').map(trace => trace.text)).join('、');
    const fresh = now - record.at < REMEMBER_FOR;
    const known = fresh ? { lead: record.lead, draft: record.draft && !record.draft.sent ? record.draft.text : '', content: openedText(record, hasSecret(settings)) } : {};
    return [
        touched && fillLines(settings, 'peek_notice', { content: touched }),
        unread && fillLines(settings, 'peek_suspect', { content: unread }),
        Object.values(known).some(Boolean) && fillLines(settings, 'peek_known', known),
    ].filter(Boolean).join('\n');
}
