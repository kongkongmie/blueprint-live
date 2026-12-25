import { patchFloorPhone, readFloorPhone, rawFloorSummary, relocateFloorPhone, restoreFloorSummary } from '../memory/floor-phone.js';
import { floorChronicle } from '../memory/floor-record.js';
import { FLOOR_KEY, isRecordRow, lastFloorEntry, readFloor, replayFloors, updateFloor } from '../storage/floor-replay.js';

// 只有 AI 回复算翻页：用户自己发的正文楼不改变手机所在的楼。
function currentFloor(rows) {
    const index = rows.findLastIndex(row => row && !row.is_system && !row.is_hidden && !row.extra?.isHidden && !row.is_user && !isRecordRow(row));
    const row = rows[index];
    return row && row.extra?.type !== 'narrator' ? index : -1;
}

function swipeData(row) {
    if (row.swipes == null && row.swipe_info == null) return { ok: true };
    const index = row.swipe_id;
    const info = row.swipe_info?.[index];
    const ok = Number.isSafeInteger(index) && index >= 0
        && Array.isArray(row.swipes) && typeof row.swipes[index] === 'string'
        && Array.isArray(row.swipe_info) && info && typeof info === 'object' && !Array.isArray(info);
    return { ok: !!ok, index, info };
}

function proposedPhone(rows, floorIndex, next, replaceReply, scripted, userName) {
    const row = rows[floorIndex];
    const projected = rows.slice(0, floorIndex + 1);
    projected[floorIndex] = { ...row, extra: { ...row.extra, [FLOOR_KEY]: next } };
    const replay = replayFloors(projected, { limit: 0 });
    if (scripted) return floorChronicle(replay, floorIndex, userName);
    const summaries = replay.events
        .filter(event => event.floorIndex === floorIndex && typeof event.summary === 'string' && event.summary.trim())
        .map(event => event.summary.trim());
    if (summaries.length) return summaries.join('；');
    return replaceReply ? null : readFloorPhone(row.mes);
}

// 预设的摘要显示正则管到深度 5，修旧楼看最近几条就够。
const REPAIR_ROWS = 8;

/** 改一个字段并登记撤销；别处已经改过的值不覆盖。 */
function setWithUndo(undo, object, key, value, canRestore = () => true) {
    const had = Object.hasOwn(object, key);
    const previous = object[key];
    object[key] = value;
    undo.unshift(() => {
        if (object[key] !== value || !canRestore()) return;
        if (had) object[key] = previous;
        else delete object[key];
    });
}

export function createFloorSession({ host, isEnabled, scripted = false }) {
    const tickets = new WeakMap();
    let tail = Promise.resolve();
    let generation = 0;
    const backups = new Map();

    function current() {
        if (!isEnabled()) return null;
        const chatId = host.getChatId();
        const rows = host.getChat();
        if (chatId == null || chatId === '' || !Array.isArray(rows)) return null;
        const floorIndex = currentFloor(rows);
        const row = rows[floorIndex];
        if (!row) return null;
        const floor = readFloor(row);
        if (row.extra?.[FLOOR_KEY] != null && !floor) return null;
        const snapshot = Object.freeze({ chatId, floorIndex, swipeId: row.swipe_id, version: floor?.version ?? 0 });
        tickets.set(snapshot, { rows, row, mes: row.mes, sendDate: row.send_date, floor, generation });
        return snapshot;
    }

    function read(options) {
        const rows = isEnabled() ? host.getChat() : null;
        return structuredClone(replayFloors(Array.isArray(rows) ? rows : [], options));
    }

    /** 票据是否仍指向同一聊天、楼层、候选、版本和正文。 */
    function fresh(snapshot) {
        const ticket = tickets.get(snapshot);
        const now = current();
        const observed = tickets.get(now);
        return !!ticket && !!observed && snapshot.chatId === now.chatId && ticket.rows === observed.rows
            && snapshot.floorIndex === now.floorIndex && ticket.row === observed.row && snapshot.swipeId === now.swipeId
            && ticket.floor === observed.floor && snapshot.version === now.version
            && ticket.mes === observed.mes && ticket.sendDate === observed.sendDate && ticket.generation === generation;
    }

    async function write(snapshot, operation, phone, explicitPhone, restore, keepSummary) {
        if (!isEnabled()) return { ok: false, reason: 'disabled' };
        if (!fresh(snapshot)) return { ok: false, reason: 'stale' };
        const ticket = tickets.get(snapshot);
        const now = current();

        const { rows, row } = ticket;
        const { floorIndex, version } = snapshot;
        let next;
        if (operation == null && (explicitPhone || restore) && ticket.floor && version < Number.MAX_SAFE_INTEGER) {
            next = { ...ticket.floor, version: version + 1 };
        } else {
            next = updateFloor(rows, floorIndex, version, operation);
        }
        if (!next) return { ok: false, reason: 'rejected-operation' };
        const replaceReply = operation?.type === 'selectReply'
            || (operation?.type === 'addReply' && !!lastFloorEntry(ticket.floor)?.selectedReplyId);
        const restored = restore ? restoreFloorSummary(row.mes, next.originalSummary) : null;
        if (restore && restored == null) return { ok: false, reason: 'unsafe-restore' };
        const reviewed = restore ? { ok: true, changed: restored !== row.mes, mes: restored }
            : keepSummary ? { ok: true, changed: false, mes: row.mes }
            : patchFloorPhone(row.mes, explicitPhone ? phone : proposedPhone(rows, floorIndex, next, replaceReply, scripted, host.getUserName?.()));
        if (!reviewed.ok) return { ok: false, reason: reviewed.reason };
        if (operation == null && !reviewed.changed) return { ok: true, snapshot: now };
        const swipe = swipeData(row);
        if (!swipe.ok) return { ok: false, reason: 'invalid-swipes' };

        if (scripted && host.backupFloorChat) {
            const key = host.floorBackupKey();
            let backup = backups.get(key) ?? rows.flatMap(r =>
                [r?.extra, ...(Array.isArray(r?.swipe_info) ? r.swipe_info : []).map(info => info?.extra)])
                .map(extra => extra?.[FLOOR_KEY]?.backup)
                .find(ref => ref?.key === key);
            if (!backup) {
                try {
                    const file = await host.backupFloorChat();
                    if (!file) throw new Error('backup failed');
                    backup = { key, file };
                    backups.set(key, backup);
                } catch {
                    return { ok: false, reason: 'backup-failed' };
                }
                const latest = current();
                const live = tickets.get(latest);
                if (!live || latest.chatId !== snapshot.chatId || latest.floorIndex !== floorIndex
                    || latest.swipeId !== snapshot.swipeId || live.rows !== rows || live.row !== row
                    || live.floor !== ticket.floor || live.mes !== ticket.mes || live.sendDate !== ticket.sendDate
                    || generation !== ticket.generation) return { ok: false, reason: 'stale' };
            }
            next.backup = backup;
        }
        if (scripted && reviewed.changed) next.originalSummary ??= rawFloorSummary(row.mes);
        const undo = [];
        const set = (...args) => setWithUndo(undo, ...args);
        const sameSwipe = () => row.swipe_id === snapshot.swipeId;
        function setExtra(owner, value, canRestore) {
            if (owner.extra && typeof owner.extra === 'object' && !Array.isArray(owner.extra)) {
                set(owner.extra, FLOOR_KEY, value);
            } else {
                set(owner, 'extra', { [FLOOR_KEY]: value }, canRestore);
            }
        }

        try {
            if (reviewed.changed) set(row, 'mes', reviewed.mes, sameSwipe);
            setExtra(row, next, sameSwipe);
            if (swipe.info) {
                set(row.swipes, swipe.index, reviewed.mes);
                setExtra(swipe.info, structuredClone(next));
            }
            if (await host.saveChat() === false) throw new Error('saveChat returned false');
        } catch {
            for (const restore of undo) restore();
            return { ok: false, reason: 'save-failed' };
        }

        const latest = current();
        const saved = tickets.get(latest);
        if (!saved || latest.chatId !== snapshot.chatId || saved.rows !== rows || saved.row !== row
            || latest.floorIndex !== floorIndex || latest.swipeId !== snapshot.swipeId
            || saved.floor !== next || latest.version !== next.version || saved.mes !== reviewed.mes
            || generation !== ticket.generation) {
            return { ok: false, reason: 'stale' };
        }
        return { ok: true, snapshot: latest };
    }

    function commit(snapshot, operation, options = {}) {
        // 同层纪事只从有效记录生成。
        const explicitPhone = !scripted && Object.hasOwn(options, 'phone');
        const phone = options.phone ?? null;
        const restore = options.restore === true;
        const keepSummary = options.keepSummary === true; // 只改显示的写入，不重算 phone
        let input;
        try { input = structuredClone(operation); } catch { return Promise.resolve({ ok: false, reason: 'rejected-operation' }); }
        const result = tail.then(() => write(snapshot, input, phone, explicitPhone, restore, keepSummary));
        tail = result.catch(() => {});
        return result;
    }

    async function moveMisplaced(stillValid) {
        if (!isEnabled() || !stillValid()) return { ok: false, moved: [] };
        const rows = host.getChat();
        if (!Array.isArray(rows)) return { ok: false, moved: [] };
        const undo = [];
        const moved = [];
        for (let index = Math.max(0, rows.length - REPAIR_ROWS); index < rows.length; index++) {
            const row = rows[index];
            if (!row || row.is_user || row.extra?.type === 'narrator') continue;
            const extras = [row.extra, ...(Array.isArray(row.swipe_info) ? row.swipe_info : []).map(info => info?.extra)];
            if (!extras.some(extra => extra?.[FLOOR_KEY] != null)) continue;
            const before = undo.length;
            const swipeId = row.swipe_id;
            const mes = relocateFloorPhone(row.mes);
            if (mes !== row.mes) setWithUndo(undo, row, 'mes', mes, () => row.swipe_id === swipeId);
            (Array.isArray(row.swipes) ? row.swipes : []).forEach((text, i) => {
                const next = relocateFloorPhone(text);
                if (next !== text) setWithUndo(undo, row.swipes, i, next);
            });
            if (undo.length > before) moved.push(index);
        }
        if (!moved.length) return { ok: true, moved };
        try {
            if (await host.saveChat() === false) throw new Error('saveChat returned false');
        } catch {
            for (const restore of undo) restore();
            return { ok: false, moved: [] };
        }
        return { ok: true, moved };
    }

    /** 把旧版写在摘要最上面的 phone 行挪回原处；和 commit 排同一条队。 */
    function repair(stillValid = () => true) {
        const result = tail.then(() => moveMisplaced(stillValid));
        tail = result.catch(() => {});
        return result;
    }

    // 宿主收到聊天/正文候选切换或关闭通知时作废票据，包括切走又立刻切回的情况。
    function invalidate() {
        generation++;
    }

    return { current, fresh, read, commit, repair, invalidate };
}
