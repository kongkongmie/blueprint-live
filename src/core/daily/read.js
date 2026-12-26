// 每日一读：主脑挑一则真实新闻（同意过「逛」才有），没有就写小知识。所有手机看同一条。
// 存在 settings.brain.daily.reads：[{ date, title, text, url?, source? }]，最近七天。
import { stripThinking } from '../../memory/line-protocol.js';
import { messageLine } from '../../memory/message-format.js';
import { knownText, noteLines, rankNotes } from '../../memory/notebook.js';
import { labeled } from '../../memory/prompts.js';
import { assembleRequest } from '../../memory/request.js';
import { LiveError } from '../errors.js';

const BRAIN = 'brain';
const KEEP = 7;
const NEWS = 8; // 给主脑挑的条数
const QUIET = new Set(['sep', 'system_note', 'retracted']);
const flat = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

/** 模型写回来的一条 → { ref, title, text }；没有标题或正文就是 null。 */
export function parseRead(raw) {
    const out = { ref: '', title: '', text: '' }, body = [];
    for (const line of stripThinking(raw).replace(/<\/?live>/g, '\n').split(/\r?\n/)) {
        const text = line.replace(/^\s*(?:\[LOAD:\]\s*)?(?:#{1,3}\s+|[-*•]\s+|>\s*)?/i, '').replace(/\*\*/g, '').trim();
        const [, key, value] = /^(来源|标题)\s*[：:｜|]\s*(.*)$/.exec(text) ?? [];
        if (key === '来源') out.ref = /F\d+/i.exec(value)?.[0].toUpperCase() ?? '';
        else if (key) out.title = value.replace(/^[《「“]|[》」”]$/g, '').slice(0, 40);
        else if (text && !/^(?:```|-{3,}$)/.test(text)) body.push(text.replace(/^正文\s*[：:｜|]\s*/, ''));
    }
    out.text = body.filter(Boolean).slice(0, 6).join('\n').slice(0, 1200);
    return out.title && out.text ? out : null;
}

export const newsLines = items => items.map(item => `${item.ref}｜${item.sourceLabel}｜${flat(item.title, 80)}${item.summary ? `｜${flat(item.summary, 160)}` : ''}`).join('\n');

export function createRead(ctx, jobs, today) {
    const { store, brain, search, getSettings } = ctx;
    const scope = store.scoped(BRAIN);
    const reads = () => { const all = scope.getPhoneState()?.daily?.reads; return Array.isArray(all) ? all.filter(item => item?.date && item.title && item.text) : []; };
    const card = () => reads().find(item => item.date === today().dateStr) ?? null;
    const keyOf = () => 'read:' + today().dateStr;

    function buildMessages(news) {
        const settings = getSettings(), profile = brain.api.get(), userLabel = profile.callMe || '对方';
        const { contacts, threads } = scope.getPhoneState(), thread = threads[BRAIN], date = today();
        const past = reads().map(item => '- ' + item.title).join('\n');
        const notes = rankNotes(thread.notebook, '', undefined, { now: ctx.clock.now(), options: settings.notebook });
        const recent = thread.hotMessages.filter(msg => !QUIET.has(msg.kind)).slice(-12).map(msg => messageLine(msg, contacts[BRAIN].name, userLabel)).join('\n');
        const lives = brain.archives();
        return assembleRequest(settings, 'daily', {
            ...brain.self(),
            identity: tpl => tpl('daily_identity'),
            notebook_recall: tpl => notes.length && tpl('notebook_recall', { content: noteLines(notes) }),
            brain_archives: tpl => lives.length && tpl('brain_archives', { lives: lives.join('\n') }),
            past: tpl => past && tpl('daily_past', { content: past }),
            transcript: () => labeled(settings, 'transcript', recent, '\n'),
            input: tpl => tpl('daily_page', { date: `${date.dateStr} ${date.weekday}`, content: newsLines(news) || '（没有）' }),
            task: tpl => tpl('daily_task'),
        }, { charName: contacts[BRAIN].name, userName: userLabel }).messages;
    }
    /** 喜好只取主脑自己知道的，用来在本机给新闻排序。 */
    function taste() {
        const thread = scope.getPhoneState().threads[BRAIN];
        return { text: thread.hotMessages.filter(msg => msg.from === 'me').slice(-12).map(msg => msg.text).filter(Boolean).join('\n'),
            persona: [knownText(thread), ...(thread.notebook ?? []).filter(note => !note.deleted).map(note => note.text)].filter(Boolean).join('\n') };
    }
    return {
        card,
        state: () => ({ ...jobs.state(keyOf()), card: card(), by: brain.api.get().name }),
        write({ again = false } = {}) {
            const date = today().dateStr, have = card();
            if (have && !again) return Promise.resolve(have);
            return jobs.run('read:' + date, async ({ signal, ask }) => {
                await brain.ensure();
                const shown = new Set(reads().map(item => item.url).filter(Boolean));
                const news = (await search.headlines(NEWS, { ...taste(), signal }).catch(() => [])).filter(item => !shown.has(item.url));
                signal.throwIfAborted();
                const got = parseRead(await ask(buildMessages(news)));
                if (!got) throw new LiveError('empty', '没有收到内容，再试一次');
                const from = news.find(item => item.ref === got.ref);
                const next = { date, title: got.title, text: got.text, ...(from && { url: from.url, source: from.sourceLabel }) };
                await scope.mutatePhone(phone => {
                    const old = Array.isArray(phone.daily?.reads) ? phone.daily.reads : [];
                    phone.daily = { ...phone.daily, reads: [next, ...old.filter(item => item?.date !== date)].slice(0, KEEP) };
                });
                return next;
            });
        },
    };
}
