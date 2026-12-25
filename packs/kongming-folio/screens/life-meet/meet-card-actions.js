import { cardErrors } from '../meet-card.js';

// 只有点「整理」才请求副 API；草稿和已改的字留在内存里，切页、换日夜都不丢。
export function openCard(s) {
    s.error = '';
    s.make ??= { phase: 'intro' };
}

export function createMeetCardActions({ s, api, lifeId, id }, paint, run) {
    const cardFail = (make, err) => {
        make.code = err.code ?? (err.kind === 'unconfigured' ? 'SUBAPI_UNCONFIGURED' : '');
        make.error = cardErrors[make.code] || (err.kind === 'disabled' ? '蓝图 Live 已关闭' : '没成功，请再试一次');
    };
    async function draftCard() {
        const make = s.make, controller = make.controller = new AbortController();
        Object.assign(make, { phase: 'busy', error: '', code: '' });
        paint();
        try {
            const result = await api.card.draft({ lifeId, contactId: id, signal: controller.signal });
            if (controller.signal.aborted) return;
            Object.assign(make, { phase: 'edit', draftId: result.draftId, fields: result.fields });
        } catch (err) {
            if (controller.signal.aborted) return;
            make.phase = 'intro';
            cardFail(make, err);
        }
        s.repaint?.();
    }
    function cancelCard() {
        if (s.make.phase !== 'busy') return;
        s.make.controller.abort();
        Object.assign(s.make, { phase: 'intro', error: '已取消，什么都没存' });
    }
    /** 改走对戏，写了一半的字跟着过去。 */
    function toStage() {
        if (!s.stage) Object.assign(s, { stage: s.novel, novel: '' });
        s.make = null;
        s.way = 'stage';
        if (!s.sessionId) return run('enter');
        paint('end');
    }
    async function saveCard() {
        const make = s.make;
        if (!make.fields.name.trim() || !make.fields.description.trim()) {
            make.error = '名字和描述要填上';
            return paint();
        }
        Object.assign(make, { phase: 'saving', error: '', code: '' });
        s.busy = true;
        paint();
        try {
            try {
                await api.card.save({ lifeId, contactId: id, draftId: make.draftId, fields: make.fields, confirm: true });
            } catch (err) {
                if (err.code !== 'CARD_ALREADY_BOUND') throw err;
            }
            // 收好当前场次，再用新卡开启酒馆长文。
            if (s.sessionId) {
                await api.leave({ sessionId: s.sessionId });
                Object.assign(s, { sessionId: null, chatKey: null, segments: [], beats: [] });
            }
        } catch (err) {
            make.phase = 'edit';
            cardFail(make, err);
            s.busy = false;
            s.repaint?.();
            return;
        }
        if (!s.novel) Object.assign(s, { novel: s.stage, stage: '' });
        Object.assign(s, { make: null, way: 'novel', busy: false });
        return run('enter');
    }
    return { draftCard, cancelCard, toStage, saveCard };
}
