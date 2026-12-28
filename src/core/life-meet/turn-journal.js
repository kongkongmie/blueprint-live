import { MARK, lifeMeetError } from './meet-shared.js';

const SAVE_BACKOFF_MS = [0, 40, 100];

export function createTurnJournal({ host, st, kernel, state }, { rows, bound, refresh, persist, verifyOwner }) {
    function mark(row, pending, role) {
        row.extra ??= {};
        row.extra[MARK] = { id: pending.id, role, sessionId: state.session.sessionId };
    }

    function tagged(row, pending, role) {
        return row?.extra?.[MARK]?.id === pending.id && row.extra[MARK].role === role;
    }

    function rollbackPlan(p) {
        const all = rows();
        if (p.action === 'add' || p.action === 'left' || p.action === 'right') {
            if (all.length !== p.index + 1 || !tagged(all[p.index], p, 'reply')) return null;
            return () => { all[p.index] = p.before; };
        }
        const tail = all.slice(p.index);
        if (all.length < p.index || tail.length > 2 || tail.some((row, i) => !tagged(row, p, i || p.opening ? 'reply' : 'user'))) return null;
        return () => all.splice(p.index);
    }

    function assertTurn(p) {
        bound();
        if (state.session.pending?.id !== p.id) throw lifeMeetError('RECOVERY_REQUIRED', '轮次已变化');
    }

    async function saveTurn(p) {
        if (!state.session.chatKey) return;
        const all = rows();
        const tail = JSON.stringify(all.slice(p.index));
        const check = () => {
            assertTurn(p);
            if (rows() !== all || all.length < p.index || JSON.stringify(all.slice(p.index)) !== tail) {
                throw lifeMeetError('RECOVERY_REQUIRED', '聊天尾楼已变化');
            }
        };
        for (const delay of SAVE_BACKOFF_MS) {
            check();
            if (delay) await st.delaySave(delay);
            await st.waitForNativeSave(check);
            check();
            try {
                await verifyOwner(true);
                check();
                await host.saveChat();
                check();
                return;
            } catch (error) {
                const transient = error.httpStatus === 500 || error.code === 'EPERM' || error.code === 'EBUSY';
                if (!transient || delay === SAVE_BACKOFF_MS.at(-1) || !kernel.isEnabled()) {
                    if (['RECOVERY_REQUIRED', 'CHAT_CHANGED', 'SAVE_OWNER', 'OWNER_UNKNOWN', 'WRITER_BUSY'].includes(error.code)) throw error;
                    throw lifeMeetError('SAVE_FAILED', '正文保存失败');
                }
            }
        }
    }

    async function syncSavedRows(p) {
        const key = state.session.chatKey;
        const disk = await st.readSaved(key, () => assertTurn(p));
        assertTurn(p);
        rows().splice(0, rows().length, ...disk);
        await refresh();
        return disk;
    }

    function restorePendingUserMark(p) {
        const row = rows()[p.index];
        if (p.nativeUser && row?.is_user && !row.extra?.[MARK] && JSON.stringify(row) === p.nativeUser) {
            mark(row, p, 'user');
        }
    }

    async function rollback(p) {
        assertTurn(p);
        restorePendingUserMark(p);
        const apply = rollbackPlan(p);
        if (!apply) throw lifeMeetError('RECOVERY_REQUIRED', '尾楼与中断轮次不一致，已保留原档');
        apply();
        const expected = JSON.stringify(rows());
        try { await saveTurn(p); }
        catch (error) {
            let disk;
            try { disk = await syncSavedRows(p); }
            catch { throw lifeMeetError('RECOVERY_REQUIRED', '无法核对磁盘，请恢复中断轮次'); }
            if (JSON.stringify(disk) !== expected) {
                state.session.restoredText = p.text;
                persist();
                const failure = lifeMeetError('SAVE_FAILED', '回滚保存失败，已按磁盘恢复正文');
                failure.recoveryRequired = true;
                throw failure;
            }
        }
        await refresh();
        delete state.session.pending;
        state.session.restoredText = p.text;
        persist();
        return p.text;
    }
    return { mark, tagged, assertTurn, saveTurn, syncSavedRows, rollback };
}
