// 诊断出口的白名单：复制出去的文字只认这里列的固定事件名、错误类别和收尾原因，别的一律写「其他」。
// 新加一条 `[蓝图Live] …` 的 warn / error，要把事件名登记进 TITLES（单测会扫源码核对）；名字、编号、原文只能放在后面的参数里。
import { ERROR_KINDS, SUBAPI_CODES } from './errors.js';

export const TITLES = new Set([
    '来访续写未完成', '清理旧注入失败', '近况生成失败，本轮不注入', '写入归档分片失败，热消息已保留', '归档索引保存失败，热消息已保留', '自动归档分片失败',
    '正文手机消息导入失败', '纪事对账失败', '主脑提醒保存失败', '主脑资料保存失败', '资料没写全，退回也没成', '动态保存失败', '动态计数失败，本轮跳过',
    '保存请求已读失败', '通话记录没存上', '归档清理失败', '没画成', '成就没记上', '同层消息已发送，草稿清理失败',
    '剧情总结没写成，这一轮照旧带原文', '草稿没存上', 'dispose 出错', '关闭前整理出错', '存档切换尚未保存', '关闭前软小结失败',
    'recoverStale 失败', '收起时存档没写进去', '世界书人设没补上', '旧卡名没核对上', '今天这页没存上', '主要人物没存下', '保存撤回已读失败',
    '一起待着没存上', '回溯守卫对账失败', '用量没记上', '没能送到', '日程生成失败', '预写改写失败', '心跳 tick 出错', '自动软小结失败',
    '存档没写进去，稍后重试', '归档待下次回收', '最新存档坏了，已用自动备份', '人生时钟更新失败', '保存失败，已保留旧快照', '绑定 turn 失败',
    '标记未送达失败', '标记已送达失败', '约定候选落库失败', '保存好友关系失败', '好友后续计划保存失败', '取消线程出错', '小手机图标停靠位置保存失败', '页面清理出错',
    '页面渲染出错', '局部刷新出错', '关机收尾没做完', '开关状态没跟上存档',
]);
// 只有事件名、模块名会变的两类，它们是代码里的常量。
const PATTERNS = [/^事件 [a-z][\w:-]{0,40} 的处理器出错$/i, /^模块 [a-z][\w-]{0,30} (?:activate|deactivate|清理)? ?出错$/i];
export const safeTitle = title => (TITLES.has(title) || PATTERNS.some(p => p.test(title)) ? title : '其他');

const NAMES = new Set(['Error', 'TypeError', 'ReferenceError', 'RangeError', 'SyntaxError', 'URIError', 'AggregateError', 'DOMException',
    'AbortError', 'TimeoutError', 'NetworkError', 'NotFoundError', 'NotAllowedError', 'NotReadableError', 'SecurityError', 'DataError',
    'DataCloneError', 'InvalidStateError', 'QuotaExceededError', 'LiveError', 'SubApiError']);
const CODES = new Set([...ERROR_KINDS, ...SUBAPI_CODES, 'LIFE_MEET_ACTIVE', 'LIFE_SOURCE', 'STORY_CHAT_UNREADABLE', 'TAVERN_OLD']);
export const safeName = name => (NAMES.has(name) ? name : '');
export const safeKind = code => (CODES.has(code) ? code : '');

// 代码自己的错里，只认得出「哪个标识符不对」的几种固定句式；引号里的键名、别的话都不带。
export function safeCodeMessage(message) {
    const text = String(message ?? '');
    return /^[A-Za-z_$][\w$.?()]{0,60} is not (?:a function|defined|iterable)$/.exec(text)?.[0]
        ?? /^Cannot (?:read|set) properties of (?:undefined|null)/.exec(text)?.[0] ?? '';
}

const LOCKS = { historical: '正在回看旧楼', 'no-summary': '没有摘要', 'bad-summary': '摘要格式不对', narrator: '末尾是旁白', record: '楼层记录读不出', loading: '正文没载完' };
export const safeLock = reason => (Object.hasOwn(LOCKS, reason) ? LOCKS[reason] : '其他');

const FINISH = /^(?:stop|length|content_filter|tool_calls|function_call|end_turn|max_tokens|stop_sequence|tool_use|refusal|safety|recitation|error|other)$/i;
export const safeFinish = reason => (!reason ? '' : FINISH.test(reason) ? reason : '其他');
