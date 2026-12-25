// 共同经历的只读出口：总开关关闭、锁屏或不在同层时一律给空，不写任何存档。
import { deriveExperiences, floorBody, resolveAnchor } from '../memory/floor-experiences.js';
import { parseMeowFM } from '../memory/context-reader.js';

export function createExperiencesApi({ host, kernel, privacyLock, floorStatus, getBaseState }) {
    const open = () => kernel.isEnabled() && !privacyLock.isLocked();
    return {
        list(contactId) {
            if (!open()) return [];
            const st = floorStatus();
            if (!st?.gated || !st.threadIds.includes(contactId)) return [];
            const state = getBaseState(st.chatId);
            return deriveExperiences({
                rows: host.getChat(), through: st.floorIndex, chatId: st.chatId, contact: state.contacts[contactId],
                userName: host.getUserName?.(), chronicles: state.chronicles,
            });
        },
        /** 读锚点所在楼的正文；读不到正文时给本层摘要并标明 summary。 */
        read(anchor) {
            if (!open() || !anchor || String(anchor.chatId) !== String(host.getChatId())) return { ok: false };
            const rows = host.getChat();
            const floor = resolveAnchor(rows, anchor);
            if (floor == null) return { ok: false };
            const body = floorBody(rows[floor].mes);
            if (body) return { ok: true, floor, text: body, summary: false };
            const fm = parseMeowFM(rows[floor].mes);
            return { ok: true, floor, text: [fm?.scene, fm?.plot].filter(Boolean).join('\n'), summary: true };
        },
    };
}
