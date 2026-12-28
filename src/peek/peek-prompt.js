// 查手机的两种请求：进门写「现在的样子」，点开哪个 App 写哪个。措辞都在 prompts/modules/peek.js。
import { renderTemplate, resolvePrompt } from '../memory/prompts.js';
import { buildTask } from '../memory/request.js';
import { appOf } from './peek-apps.js';
import { SECRET_BOOK, shownRows, shownTraces } from './peek-books.js';
import { rowText } from './peek-record.js';
import { fillLines, touchedText } from './peek-traces.js';

export const spotLines = settings => resolvePrompt('peek_spots', settings).text.split('\n').map(line => line.trim()).filter(Boolean);
const text = (settings, id) => resolvePrompt(id, settings).text;

function baseText(settings, record) {
    if (!record) return '';
    return fillLines(settings, 'peek_base', {
        people: record.people.map(p => [p.name, p.who, p.remark && `备注「${p.remark}」`].filter(Boolean).join('，')).join('；'),
        apps: record.extras.map(app => `${app.name}（${app.about}）`).join('；'),
        remark: record.remark.text, wallpaper: record.wallpaper, leads: record.leads.join('；'),
    });
}

/** 藏起来的那本有旧内容时，两本各自标上名字，编号照旧。 */
function pageText(app, page, secret) {
    const hidden = app.form === 'notes' ? page.rows.filter(row => row.secret) : [];
    if (!hidden.length) return rowsText(app, page);
    const plain = rowsText(app, { rows: shownRows(page.rows, false) });
    return secret ? [`## ${app.name}`, plain, `## ${SECRET_BOOK}`, rowsText(app, { rows: hidden })].filter(Boolean).join('\n') : plain;
}

function rowsText(app, page) {
    const number = row => row.id.slice(1);
    if (app.form === 'messages') return page.rows.map(row => [`## ${row.name}${row.unread ? `｜未读 ${row.unread}` : ''}`,
        ...row.lines.slice(-8).map(line => `${line.from}：${line.text}`)].join('\n')).join('\n');
    return page.rows.slice(...(app.form === 'timeline' ? [-16] : [0, 16])).map(row => `${number(row)}. ${rowText({ ...row, adds: null })}`
        + (row.done ? '（已划掉）' : '') + (row.adds ?? []).map(add => `\n   ${add.by === 'me' ? '<user>添的' : '续写'}：${add.text}`).join('')).join('\n');
}

export function buildVisitRequest(settings, { archive, record = null, clock = '', spot = spotLines(settings)[0], user, charName }) {
    const touched = touchedText(shownTraces(settings, record?.traces ?? []).filter(trace => !trace.shown));
    return buildTask(settings, 'peek', {
        source: tpl => [archive, baseText(settings, record), touched && tpl('peek_touched', { content: touched }),
            fillLines(settings, 'peek_now', { clock })].filter(Boolean).join('\n\n'),
        task: tpl => tpl('peek_phone', { stop: spot, first: record ? '' : text(settings, 'peek_first') }),
    }, { userName: user, charName });
}

export function buildPageRequest(settings, { archive, record, appKey, clock = '', user, charName, secret = false, brain = false }) {
    const app = appOf(record, appKey), page = record.pages[appKey], books = secret && appKey === 'notes';
    const old = page?.rows.length ? pageText(app, page, books) : '';
    const about = (app.about ? app.about.replace(/[。.]?$/, '。') : text(settings, 'peek_app_' + app.key))
        + (appKey === 'messages' && !brain ? text(settings, 'peek_app_social') : '') + (books ? '\n' + text(settings, 'peek_app_secret') : '');
    const form = text(settings, 'peek_form_' + app.form);
    const touched = touchedText(shownTraces(settings, record.traces).filter(trace => !trace.shown || trace.kind === 'note'));
    return buildTask(settings, 'peek', {
        source: tpl => [archive, baseText(settings, record), touched && tpl('peek_touched', { content: touched }),
            fillLines(settings, 'peek_now', {
                clock, scene: record.scene, lead: record.lead, draft: record.draft?.text,
                stop: [record.stop?.app, record.stop?.text].filter(Boolean).join('，'),
                notices: record.notices.map(item => [item.app, item.from, item.text, item.time].filter(Boolean).join('｜')).join('；'),
            }), old && tpl('peek_content', { appName: app.name, content: old })].filter(Boolean).join('\n\n'),
        task: tpl => tpl('peek_open', { appName: app.name, about, form: books ? renderTemplate(text(settings, 'peek_form_secret'), { form }) : form }),
    }, { userName: user, charName });
}
