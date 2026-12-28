// 诊断信息：用户一键复制给作者看。只写版本、开关、数量和错误类别；聊天、人设、名字、地址、密钥一律不写。
// 出口只放白名单里的词（diagnostic-words.js）：上游、存档、异常里的任何原文都不照抄。
import { safeCodeMessage, safeFinish, safeKind, safeLock, safeName, safeTitle } from './diagnostic-words.js';
import { ERROR_KINDS } from './errors.js';
import { PURPOSES } from './usage.js';

const KEEP = 12;
const ROUTES = new Set(['blueprint', 'connection', 'main', 'direct', 'vision', 'none']);
const CODE_ERRORS = new Set(['TypeError', 'ReferenceError', 'RangeError']); // 只有代码自己的错才看原话
const two = n => String(n).padStart(2, '0');
const stamp = at => { const d = new Date(at); return `${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; };
const yes = value => (value ? '开' : '关');

function describe(error) {
    if (typeof error === 'string') return safeKind(error);
    if (!error || typeof error !== 'object') return '';
    const words = [safeName(error.name), safeKind(error.code) || safeKind(error.kind)];
    if (CODE_ERRORS.has(error.name)) words.push(safeCodeMessage(error.message));
    // 只看调用栈的行；原话先剔掉，免得它自己长得像一行栈。
    const frames = String(error.stack ?? '').replace(String(error.message ?? ''), '').split('\n').filter(line => /^\s*at |@/.test(line)).join('\n');
    const spots = [...new Set([...frames.matchAll(/((?:src|packs|prompts)\/[\w/.-]+\.js):(\d+)/g)].map(spot => `${spot[1]}:${spot[2]}`))].slice(0, 8);
    if (spots.length) words.push(spots.join(' ← '));
    return words.filter(Boolean).join(' ');
}

/** 包一层日志：照常打印，顺手记下最近几条的固定事件名和错误类别。 */
export function rememberErrors(logger, now) {
    const rows = [];
    const keep = level => (...args) => {
        logger[level]?.(...args);
        const title = typeof args[0] === 'string' && args[0].startsWith('[蓝图Live]') ? safeTitle(args[0].slice(8, 80).trim()) : '其他';
        rows.push({ at: now(), title, detail: describe(args.find(item => item && typeof item === 'object') ?? args[1]) });
        if (rows.length > KEEP) rows.shift();
    };
    return { rows, logger: { log: (...args) => logger.log?.(...args), warn: keep('warn'), error: keep('error') } };
}

/** 手机资料只报有没有、有几条，名字和内容都不写。 */
function dossierLine(store) {
    let own;
    try { own = Object.values(store.getChatState()?.appData?.dossiers ?? {}); } catch { /* 没开着聊天 */ }
    const cards = Object.keys(store.getPhoneState()?.cardFiles ?? {}).length;
    if (!own) return `资料 卡 ${cards} 张`;
    const sum = read => own.reduce((total, net) => total + read(net), 0);
    return `资料 卡 ${cards} 张 · 关系网 ${own.length} 张（洗过 ${sum(net => net.cleanedAt ? 1 : 0)}）· 世界观增补 ${sum(net => net.worldExtra.length)} · 关系 ${sum(net => net.relations.length)} · 总览 ${sum(net => net.cast.length)} · 人物 ${sum(net => Object.keys(net.people).length)} · 群 ${sum(net => net.groups.length)} · 手改 ${sum(net => Object.keys(net.touched).length)}`;
}

export function createDiagnostics({ version, host, store, kernel, subApi, clock, errors, floorLock }) {
    /** 正文里的手机此刻能不能写，以及上一次为什么锁住。只出代号对应的固定词。 */
    function floorLine() {
        const lock = floorLock?.();
        if (!lock) return '';
        const now = lock.generating ? '正文生成中' : lock.reason ? `只读（${safeLock(lock.reason)}）` : lock.active ? '可写' : '没在用';
        return `同层 ${now}${lock.last && lock.last !== lock.reason ? ` · 上次锁住 ${safeLock(lock.last)}` : ''}`;
    }
    return {
        text() {
            const s = store.getSettings(), about = host.about?.() ?? {}, save = host.save?.status();
            const line = subApi.status(), life = store.getLifeId();
            const threads = Object.values(store.getPhoneState()?.threads ?? {});
            const rows = subApi.getDiagnostics().slice(-8).map(e => [stamp(e.at), PURPOSES.has(e.purpose) ? e.purpose : '其他', ROUTES.has(e.route) ? e.route : '其他', e.ok ? '成功' : `失败 ${ERROR_KINDS.includes(e.kind) ? e.kind : ''}`,
                `${(e.ms / 1000).toFixed(1)} 秒`, `发 ${e.chars} 字`, `回 ${e.textChars ?? 0} 字`, e.finishReason && `收尾 ${safeFinish(e.finishReason)}`].filter(Boolean).join(' · '));
            return [
                `蓝图 Live ${version || '未知'} · 酒馆 ${about.tavern || '未知'}${host.capabilities?.localTools ? '（独立版）' : ''}`,
                `浏览器 ${about.browser || '未知'} · 窗口 ${about.window || '未知'}`,
                `时间 ${stamp(clock.now())}`,
                `总开关 ${yes(kernel.isEnabled())} · 现在在 ${life == null ? '剧情手机' : life === 'brain' ? '主脑' : '人生'} · 人生 ${Object.keys(s.lives ?? {}).length} 段 · 会话 ${threads.length} 个 · 消息 ${threads.reduce((n, t) => n + (t.hotMessages?.length ?? 0), 0)} 条`,
                `线路 ${line.route}${line.configured ? '' : '（没配好）'} · 蓝图主脑 ${line.blueprintCaps ? '在' : '不在'} · 最多等 ${Math.round(line.timeoutMs / 1000)} 秒`,
                `少想一会儿 ${yes(s.api.lowReasoning)} · 防审查跟随 ${yes(s.api.followAntiReview)} · 发图给模型 ${yes(s.api.modelImages?.enabled)} · 动态 ${s.feed.enabled ? `每 ${s.feed.every} 轮` : '关'} · 每次上限 ${s.rules.sendBudget || '不限'} · 改过提示词 ${Object.keys(s.prompts.overrides ?? {}).length} 条`,
                dossierLine(store),
                floorLine(),
                save ? `存档 ${Math.round(save.size / 1024)} KB · ${save.error ? '最近一次没写进去' : save.saving ? '正在写' : '正常'} · 自动备份 ${save.past.length} 份` : '',
                '', '最近的请求', ...(rows.length ? rows : ['没有']),
                '', '最近的报错', ...(errors.length ? errors.map(e => `${stamp(e.at)} · ${e.title}${e.detail ? ' · ' + e.detail : ''}`) : ['没有']),
            ].filter((text, i, all) => text || all[i - 1]).join('\n');
        },
    };
}
