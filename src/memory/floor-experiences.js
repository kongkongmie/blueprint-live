// 同层「共同经历」：从当前楼层路径上真实存在的记录现算，只读、不落盘。
// 来源只有三种：本楼消息引出的约定纪事、散场纪事（带楼层锚）、正文 meow_FM 里双方同场的楼。
import { nameBook, shownRecord } from '../core/names.js';
import { floorAnchor, parseMeowFM } from './context-reader.js';
import { isGreetingRow, replayFloors } from '../storage/floor-replay.js';

const TITLE_MAX = 24;
const PHONE_CONTACT = /消息|短信|微信|私信|电话|通话|来电|语音条|朋友圈|手机/;
const HIDDEN_BLOCKS = /<(think|thinking|Preprint|ECoT|meow_FM|status|status_bar|statusbar|状态栏|meow_large_summary|mewo_large_summary|large_summary|大总结)(?:\s[^>]*)?>[\s\S]*?(?:<\/\1\s*>|$)/gi;

const isStoryRow = row => !!row && !row.is_user && row.extra?.type !== 'narrator' && !isGreetingRow(row);
const clip = text => {
    const chars = [...String(text ?? '').replace(/\s+/g, ' ').trim()];
    return chars.length > TITLE_MAX ? chars.slice(0, TITLE_MAX - 1).join('') + '…' : chars.join('');
};

export function floorBody(mes) {
    return String(mes ?? '').replace(HIDDEN_BLOCKS, '').replace(/<!--[\s\S]*?(?:-->|$)/g, '')
        .replace(/<\/?[A-Za-z_\u4e00-\u9fff][^<>]*>/g, '').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * 按发送时间、候选号和正文指纹重新找楼。插楼 / 删楼后返回新楼号；
 * 换了候选、改写了开头、或分不清是哪一楼时返回 null，调用方不得退回旧楼号。
 */
export function resolveAnchor(rows, anchor) {
    if (!anchor) return null;
    const same = i => {
        if (!rows?.[i] || rows[i].is_user) return false;
        const now = floorAnchor(rows, i);
        return now.sendDate === anchor.sendDate && now.swipeId === anchor.swipeId && now.msgHash === anchor.msgHash;
    };
    if (same(anchor.floor)) return anchor.floor;
    const found = [];
    for (let i = 0; i < (rows?.length ?? 0); i++) if (same(i)) found.push(i);
    return found.length === 1 ? found[0] : null;
}

/** 正文摘要里双方是否同场；只看地点与情节，单纯隔着手机联系不算。 */
function sharedScene(fm, names, userNames) {
    const scene = fm?.scene ?? '';
    const plot = fm?.plot ?? '';
    const named = text => names.some(name => text.includes(name));
    const together = named(scene) || plot.split(/[。；！？!?\n]/).some(clause => named(clause) && !PHONE_CONTACT.test(clause));
    const all = scene + plot;
    return together && (/[你我]|\{\{user\}\}|用户/.test(all) || userNames.some(name => all.includes(name)));
}

const longNames = list => [...new Set(list.filter(n => typeof n === 'string' && n.trim().length >= 2))].sort((a, b) => b.length - a.length);

// 比地点前拿掉人名和连着它的虚字，人名处留断点，免得「沈既」之类被当成同一处。
function placeOf(scene, people) {
    let place = String(scene ?? '').replace(/[\s·・,，、。/|｜()（）—-]+/g, '');
    for (const name of people) place = place.split(name.replace(/\s+/g, '')).join('\u0001');
    return place.replace(/[与和跟及同在于的]*\u0001[与和跟及同在于的\u0001]*/g, '\u0001').replace(/^\u0001|\u0001$/g, '');
}
// 地点写法每楼常有出入，连续两个字相同就当同一处。
function samePlace(a, b) {
    if (!a || !b) return true;
    for (let i = 0; i + 2 <= a.length; i++) {
        const pair = a.slice(i, i + 2);
        if (!pair.includes('\u0001') && b.includes(pair)) return true;
    }
    return a === b;
}

function recordTitle(record, contact) {
    const text = shownRecord(record, nameBook([contact]));
    const head = record.source === 'meet_recap' ? text.split('。')[0] : text.replace(/，只有你和 TA 知道。?$/, '');
    return clip(head.replace(/。$/, ''));
}

export function deriveExperiences({ rows, through, chatId, contact, userName = '', chronicles = [] } = {}) {
    if (!Array.isArray(rows) || !contact?.id || contact.kind === 'group') return [];
    const last = Math.min(through ?? rows.length - 1, rows.length - 1);
    const names = longNames([contact.name, contact.remark, ...(contact.aliases ?? [])]);
    // 中途换过用户名时，旧楼摘要里写的是当时的名字。
    const userNames = longNames([userName, ...rows.filter(row => row?.is_user).map(row => row.name)]);
    const people = longNames([...names, ...userNames]);
    const at = floor => ({ chatId, ...floorAnchor(rows, floor) });
    const ordinals = new Map();
    const items = new Map();
    const itemAt = floor => {
        if (!items.has(floor)) items.set(floor, { floor, scene: '', plot: '', notes: [] });
        return items.get(floor);
    };
    for (let floor = 0; floor <= last; floor++) {
        if (!isStoryRow(rows[floor])) continue;
        ordinals.set(floor, ordinals.size);
        const fm = parseMeowFM(rows[floor].mes);
        if (fm && names.length && sharedScene(fm, names, userNames)) {
            Object.assign(itemAt(floor), { scene: fm.scene ?? '', plot: fm.plot ?? '' });
        }
    }

    const messages = new Map(replayFloors(rows, { through: last, limit: 0, dedupeMessages: false }).messages.map(m => [m.id, m.floorIndex]));
    const lost = [];
    for (const record of chronicles) {
        if (!record?.knowerIds?.includes(contact.id) || String(record.homeChatId ?? '') !== String(chatId)) continue;
        if (record.status !== 'active' && record.invalidReason !== 'story_changed') continue;
        let floor;
        if (record.source === 'meet_recap' && record.storyRef) {
            floor = resolveAnchor(rows, record.storyRef);
            if (floor == null) {
                const gone = { chatId, ...record.storyRef };
                lost.push({ lost: true, title: recordTitle(record, contact), notes: [], start: { floor: gone.floor, anchor: gone }, end: { floor: gone.floor, anchor: gone } });
                continue;
            }
        } else if (record.source === 'agreement_change') {
            floor = messages.get(record.sourceMsgRange?.fromMsgId);
        }
        if (floor == null || floor > last || !ordinals.has(floor)) continue;
        const title = recordTitle(record, contact);
        const item = itemAt(floor);
        if (title && !item.notes.includes(title)) item.notes.push(title);
    }

    const groups = [];
    for (const item of [...items.values()].sort((a, b) => a.floor - b.floor)) {
        const group = groups.at(-1);
        const prev = group?.at(-1);
        const gap = prev ? ordinals.get(item.floor) - ordinals.get(prev.floor) : Infinity;
        const scene = prev && placeOf(group.findLast(i => i.scene)?.scene, people);
        const next = placeOf(item.scene, people);
        if ((gap <= 1 && samePlace(scene, next)) || (gap === 2 && scene && next && samePlace(scene, next))) group.push(item);
        else groups.push([item]);
    }
    const found = groups.map(group => {
        const notes = [...new Set(group.flatMap(i => i.notes))];
        const title = clip(group.find(i => i.scene)?.scene) || notes[0] || clip(group.find(i => i.plot)?.plot.split(/[。；！？!?\n]/)[0]);
        const first = group[0].floor;
        const end = group.at(-1).floor;
        return { lost: false, title, notes, start: { floor: first, anchor: at(first) }, end: { floor: end, anchor: at(end) } };
    }).filter(e => e.title);
    return [...found, ...lost].sort((a, b) => a.start.floor - b.start.floor);
}
