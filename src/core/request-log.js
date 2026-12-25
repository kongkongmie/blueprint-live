// 最近发出的请求：真正交给线路的那一份和模型的原话，留最近 12 次。只在内存里，不进存档、备份和诊断文本，刷新就没了。
import { replySections } from '../memory/reply-blocks.js';
import { purposeTitle } from './usage.js';

const KEEP = 12;
const plain = content => Array.isArray(content) ? content.map(part => part.type === 'text' ? part.text : '〔图片〕').join('\n') : String(content ?? '');

/** 这一次在干什么：取输出格式里的第一个【标题】，没有就按用途说。 */
function titleOf(messages, purpose) {
    const head = messages.map(m => /<live>\s*【([^】\n]+)】/.exec(m.content)?.[1]).findLast(Boolean);
    return head ?? purposeTitle(purpose);
}
/** 档案里带了哪几块，按先后列出小标题。 */
const carriedIn = messages => [...new Set(messages.filter(m => m.content.includes('<blueprint_archive>'))
    .flatMap(m => [...m.content.matchAll(/^【([^】\n]{1,40})】/gm)].map(match => match[1])))];

export function createRequestLog() {
    let rows = [], serial = 0;
    return {
        note({ messages, reply, ...row }) {
            const sent = messages.map(m => ({ role: m.role, content: plain(m.content) }));
            rows = [{ ...row, id: String(++serial), title: titleOf(sent, row.purpose), messages: sent, reply: reply ?? '' }, ...rows].slice(0, KEEP);
        },
        api: {
            /** 新的在前，只有概要。 */
            list: () => rows.map(({ messages, reply, ...row }) => row),
            get(id) {
                const row = rows.find(item => item.id === id);
                return row ? { ...structuredClone(row), carried: carriedIn(row.messages), sections: replySections(row.reply) } : null;
            },
            clear() { rows = []; },
        },
    };
}
