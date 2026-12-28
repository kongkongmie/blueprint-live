// 最近发出的请求：真正交给线路的那一份和模型的原话，留最近 12 次。只在内存里，不进存档、备份和诊断文本，刷新就没了。
import { replySections } from '../memory/reply-blocks.js';
import { estimateTokens } from '../memory/request.js';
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

// 只在开发者模式开启后采集全文；已知凭据和常见认证文本始终遮蔽。
const mask = (text, secrets) => {
    let clean = String(text ?? '');
    for (const secret of secrets ?? []) if (typeof secret === 'string' && secret.length > 3) clean = clean.split(secret).join('〔已隐藏〕');
    return clean.replace(/(\bBearer\s+)[^\s"'<>]+/gi, '$1〔已隐藏〕').replace(/(["']?(?:api[_ -]?key|authorization|access[_ -]?token)["']?\s*[:=]\s*["']?)[^\s"',;<>]+/gi, '$1〔已隐藏〕').replace(/\bsk-[a-zA-Z0-9_-]{12,}\b/g, '〔已隐藏〕');
};

export function createRequestLog({ enabled = () => false, secrets = () => [] } = {}) {
    let rows = [], serial = 0;
    return {
        note({ messages, reply, ...row }) {
            if (!enabled()) { rows = []; return; }
            const privateKeys = secrets();
            const safe = text => mask(text, privateKeys);
            const sent = messages.map(m => ({ role: m.role, content: safe(plain(m.content)) }));
            const line = row.line ? { name: safe(row.line.name), model: safe(row.line.model) } : undefined;
            rows = [{ ...row, ...(line && { line }), message: safe(row.message), id: String(++serial), title: row.prepared ? '正文注入检查' : titleOf(sent, row.purpose), messages: sent, reply: safe(reply) }, ...rows].slice(0, KEEP);
        },
        notePrepared(messages, at) {
            if (!enabled()) return;
            this.note({ messages, at, input:messages.reduce((n,m)=>n+estimateTokens(plain(m.content)),0), prepared:true, exact:false, route:'story-main', ok:true });
        },
        api: {
            /** 新的在前，只有概要。 */
            list: () => { if (!enabled()) rows = []; return rows.map(({ messages, reply, ...row }) => row); },
            get(id) {
                if (!enabled()) { rows = []; return null; }
                const row = rows.find(item => item.id === id);
                return row ? { ...structuredClone(row), carried: carriedIn(row.messages), sections: replySections(row.reply) } : null;
            },
            clear() { rows = []; },
        },
    };
}
