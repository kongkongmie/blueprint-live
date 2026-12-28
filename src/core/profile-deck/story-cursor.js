// 正文读到哪了：更新清洗只读这之后的楼。有摘要编号先看编号，删过楼也对得上。
import { readStoryContext, readStorySummaries } from '../../memory/context-reader.js';
import { floorSummaries, historyText } from './deck-sources.js';

const MAX_CHARS = 60_000;
const number = value => { const found = /\d+/.exec(String(value ?? '')); return found ? Number(found[0]) : null; };
const read = (rows, options) => readStoryContext(rows, { ...options, floors: Infinity, enabled: true });

export function storyCursor(rows) {
    const { recent, chatHistory } = read(rows, { historyFloors: 1 });
    const floor = Math.max(-1, recent[0]?.floor ?? -1, chatHistory.at(-1)?.floor ?? -1);
    return floor < 0 ? null : { floor, serial: number(recent[0]?.fm.serial) };
}

/** cursor 之后的新剧情。没有就是空数组。 */
export function storySince(rows, cursor, { history, metadata, chatId, clean } = {}) {
    const { recent, chatHistory } = read(rows, { ...history, clean });
    const fresh = recent.filter(({ floor, fm }) => {
        const serial = number(fm.serial);
        return !cursor || (serial != null && cursor.serial != null ? serial > cursor.serial : floor > cursor.floor);
    });
    // 前面删过楼时楼号会往前挪，跟着第一条新摘要走
    const from = !cursor ? -1 : fresh.length ? Math.min(cursor.floor, fresh.at(-1).floor - 1) : cursor.floor;
    const talk = chatHistory.filter(row => row.floor > from);
    if (!fresh.length && !talk.some(row => !row.isUser)) return [];
    const summaries = floorSummaries(fresh);
    return [
        ...(cursor ? [] : [{ title: '正文大总结', content: readStorySummaries(rows, metadata, chatId, MAX_CHARS, clean) }]),
        { title: '每楼摘要', content: summaries.length > MAX_CHARS ? summaries.slice(-MAX_CHARS).replace(/^[^\n]*\n/, '') : summaries },
        { title: '最近几楼正文', content: historyText(talk) },
    ].filter(item => item.content.trim());
}
