// 人生相关的纯逻辑（无 DOM）：文案、错误翻译、开局与导出文件名。界面只经 api 拿数据。
const ERRORS = {
    LIFE_INVALID: '这个文件不是人生备份',
    LIFE_VERSION: '备份来自更新的版本，请先更新蓝图 Live',
    LIFE_CHECKSUM: '文件被改过，或没有下载完整',
    LIFE_CHAT: '读不到这段人生的线下模式记录',
    LIFE_ARCHIVE: '读不到归档的旧消息',
    LIFE_CHANGED: '刚才又来了新消息，请再删一次',
    LIFE_MISSING: '这段人生已经不在了',
    LIFE_NAME: '请输入名字',
    LIFE_SOURCE: '没有读到这张角色卡',
    LIFE_CONFIRM: '请先确认删除',
    STORY_CARD_MISSING: '这张角色卡找不到了',
    STORY_CHAT_UNREADABLE: '这段聊天读不出来',
    STORY_EMPTY: '这段聊天里还没有可接的剧情',
    STORY_CLEAN_FAILED: '这次没整理成',
    STORY_CLEAN_CANCELLED: '已经停下了',
    SUBAPI_UNCONFIGURED: '还没接好模型',
    CONTACT_MISSING: '联系人已经删掉了',
};

export function lifeErrorText(error) {
    if (ERRORS[error?.code]) return ERRORS[error.code];
    if (error?.kind === 'disabled') return '蓝图 Live 已关闭';
    if (error?.kind === 'storage') return '没能保存，请再试一次';
    return '没有办成，请再试一次';
}

export function lifeSourceText(source) {
    if (source?.type === 'card') return `角色卡 · ${source.name || '未命名'}`;
    if (source?.type === 'story') return '接着剧情';
    return '从零开始';
}

export function lifeDateText(ms) {
    const d = new Date(ms);
    return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()} 年 ${d.getMonth() + 1} 月 ${d.getDate()} 日`;
}

export function exportFileName(name, ms = Date.now()) {
    const d = new Date(ms);
    const day = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
    const clean = String(name ?? '').replace(/[\\/:*?"<>|\x00-\x1f]/g, '_').slice(0, 40) || '未命名';
    return `蓝图Live-人生-${clean}-${day}.json`;
}

export function currentLife(data) {
    const context = data.context?.get?.();
    if (context?.type !== 'life') return null;
    return data.lives.list().find(life => life.lifeId === context.lifeId) ?? null;
}

/** 剧情开局半路去接副 API 的那一页：开局锁定时唯一放行的设置页。 */
export const isApiDetour = path => /^settings\/api\/(story-confirm|clean|begin)$/.test(path ?? '');

/** 桌面入口要不要先给开局页：一段人生都没有。 */
export const needsStart = data => !data.lives.list().length;

function freeName(data, base) {
    const names = new Set(data.lives.list().map(life => life.name));
    if (!names.has(base)) return base;
    let n = 2;
    while (names.has(`${base} ${n}`)) n += 1;
    return `${base} ${n}`;
}

/** 建一段人生并进去。card = { name, avatar, description }，不给则从零开始。 */
export async function startLife(data, card = null, me) {
    const { lifeId } = await data.lives.create({
        name: freeName(data, card?.name || '新人生'),
        source: card ? { type: 'card', card } : { type: 'empty' },
        ...(me && { me }),
    });
    await data.context.enterLife(lifeId);
    return lifeId;
}

// ———— 从某段剧情接着过

export function tokenText(count) {
    const n = Math.max(100, Math.round((Number(count) || 0) / 100) * 100);
    return n >= 10000 ? `约 ${Math.round(n / 1000) / 10} 万` : `约 ${n}`;
}

/** 酒馆给的最后时间可能是毫秒数、ISO 串、英文日期或 2026-12-22@15h45m00s。认不出返回 0。 */
export function chatTime(value) {
    if (typeof value === 'number') return Number.isFinite(value) ? value : 0;
    const text = String(value ?? '').trim();
    if (/^\d{11,}$/.test(text)) return Number(text);
    const st = /^(\d{4})-(\d{1,2})-(\d{1,2})\s*@\s*(\d{1,2})h\s*(\d{1,2})m/.exec(text);
    if (st) return new Date(st[1], st[2] - 1, st[3], st[4], st[5]).getTime();
    return Date.parse(text.replace(/(\d)\s*([ap]m)$/i, '$1 $2')) || 0;
}

export function chatTimeText(value, now = Date.now()) {
    const ms = chatTime(value);
    if (!ms) return '';
    const d = new Date(ms);
    const year = d.getFullYear() === new Date(now).getFullYear() ? '' : `${d.getFullYear()} 年 `;
    return `${year}${d.getMonth() + 1} 月 ${d.getDate()} 日 ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

const HIDDEN = 'think|thinking|reasoning|meow_[\\w-]+|status|updatevariable|style|script';

/** 聊天末楼预览 → 一小段纯文字（仍须转义后再放进页面）。预览是截断过的，没闭合的块一直删到末尾。 */
export function previewText(raw) {
    return String(raw ?? '')
        .replace(/<!--[\s\S]*?(?:-->|$)/g, ' ')
        .replace(new RegExp(`<(${HIDDEN})\\b[^>]*>[\\s\\S]*?(?:</\\1\\s*>|$)`, 'gi'), ' ')
        .replace(/```[\w-]*/g, ' ')
        .replace(/<\/?(?:br|p|div|li)\b[^<>]*>/gi, ' ')
        .replace(/<\/?[a-z_\u4e00-\u9fff][^<>]*(?:>|$)/gi, '')
        .replace(/&nbsp;/g, ' ')
        .replace(/!?\[([^\]]*)\]\([^)]*\)?/g, '$1')
        .replace(/^[ \t]*(?:#{1,6}|>|[-+*])[ \t]+/gm, '')
        .replace(/[*_~`|]+|-{3,}/g, '')
        .replace(/\s+/g, ' ')
        .trim();
}

/** 只读预估：不建人生、不发模型请求。 */
export const probeStory = (data, { avatar, chatId }) => data.lives.estimateStory({ type: 'story', avatar, chatId });

/** 用户做了选择：建这段人生并进去。带上 estimateId 复用预估时读过的材料。不发模型请求。 */
export async function startStoryLife(data, { avatar, chatId, name }, estimateId, me) {
    const { lifeId } = await data.lives.create({ name: freeName(data, name || '新人生'), source: { type: 'story', avatar, chatId }, estimateId, ...(me && { me }) });
    await data.context.enterLife(lifeId);
    return lifeId;
}

/** 这段人生还没整理完时返回内核状态，否则 null。 */
export function storyPending(data, lifeId) {
    try {
        const status = data.lives.storyCleanStatus(lifeId);
        return status.phase === 'done' ? null : status;
    } catch { return null; }
}

const cleaning = new WeakMap(); // data → Map(lifeId → { task, error })，跨页面保留
const cleanSlots = data => cleaning.get(data) ?? cleaning.set(data, new Map()).get(data);

/** 开始（或接上正在跑的）整理。永远不抛错，失败记在 cleanError 里。 */
export function runClean(data, lifeId) {
    const slots = cleanSlots(data);
    let slot = slots.get(lifeId);
    if (slot?.task) return slot.task;
    slot = {};
    slots.set(lifeId, slot);
    slot.task = (async () => {
        try { await data.lives.cleanStory({ lifeId, confirm: true }); }
        catch (error) { slot.error = error; }
        finally { slot.task = null; }
    })();
    return slot.task;
}

export const cleanError = (data, lifeId) => cleanSlots(data).get(lifeId)?.error ?? null;

/** 停下整理并等它收尾（删除人生之前要等，免得边删边写）。 */
export async function stopClean(data, lifeId) {
    data.lives.cancelStoryClean(lifeId);
    await cleanSlots(data).get(lifeId)?.task;
}
