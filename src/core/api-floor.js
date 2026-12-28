import { manualFace } from './avatar/floor.js';
import { manualOwn } from './own/floor.js';
import { createFloorRollback } from './floor-rollback.js';
import { createFloorFeed } from './floor-feed.js';
import { createFloorPeek } from './floor-peek.js';
import { createFloorAgreements } from './floor-agreements.js';
import { createFloorRich } from './floor-rich.js';
import { createPlot } from './floor/plot.js';
import { createFloorContext } from './floor/floor-context.js';
import { createFloorState } from './floor/floor-state.js';
import { createFloorView } from './floor/floor-view.js';
import { createFloorOverlay } from './floor/floor-overlay.js';
import { createFloorChatPrompt } from './floor/floor-chat-prompt.js';
import { createFloorTurn } from './floor/floor-turn.js';
import { createFloorDrafts } from './floor/floor-drafts.js';
import { createFloorLifecycle } from './floor/floor-lifecycle.js';
import { createFloorGroupApi } from './floor/floor-group-api.js';
import { createFloorNotebook } from './floor/floor-notebook.js';
import { createFloorSummary } from './floor/floor-summary.js';
import { createFloorLook } from './eavesdrop/floor.js';

import { restoreAppNames } from '../social/feed-names.js';
import { createFloorBond } from './bond/floor.js';
import { createFloorPlanWriter } from './bond/floor-plan.js';
import { createFloorVisits } from './bond/floor-visits.js';
export function createFloorApi(base) {
    // 回信一到就把改过的应用名换回默认的行首词，后面各处照常解析。
    const ctx = Object.create(base, { subApi: { value: { ...base.subApi, async request(options) {
        const result = await base.subApi.request(options);
        return { ...result, text: restoreAppNames(result.text, base.store.getChatState()?.feed) };
    } } } });
    const floor = createFloorContext(ctx);
    floor.plot = createPlot(floor);
    const { host, kernel, bus, clock, store, offsetMinutes, session, changed, busy, locked, whenFree } = floor;
    const position = createFloorState(floor);
    const { gate, scope, status, aliasOf, storyTime, adjustStory, focus, hasPhone, refresh, lockInfo } = position;
    const bond = createFloorBond(floor, position);
    const visits = createFloorVisits(floor, position, bond);
    const reading = createFloorView(floor, position);
    const { view, toPhoneMessage, sentRounds } = reading;
    const feed = createFloorFeed({ kernel, host, store, session, status, storyTime, changed, locked, whenFree });
    const peek = createFloorPeek({ session, feed, scope, changed, locked, whenFree });
    const agreements = createFloorAgreements({ kernel, bus, clock, session, status, scope, aliasOf, storyTime, changed, busy, locked });
    const rich = createFloorRich({ ctx, session, status, scope, aliasOf, toPhoneMessage, changed, busy, locked });
    const chatPrompt = createFloorChatPrompt(floor, position, reading, feed);
    const look = createFloorLook(floor, position, reading, chatPrompt);
    bond.writePlan = createFloorPlanWriter(floor, position, chatPrompt.promptFor);
    const turn = createFloorTurn(floor, position, reading, chatPrompt, rich, bond);
    const { perform } = turn;
    bond.request = (threadId, request) => perform({ threadId, payloads: [{ kind: 'text', text: request.lines.join('｜') || '好友申请' }] }, 'send', false, request);
    const drafts = createFloorDrafts(floor, position, turn);
    const { draftTarget, draftTargetAt, writeDrafts, setFloorDrafts, assertDraftTarget, floorDrafts,
        queueFloorDraft, removeFloorDraft, sendDrafts, flushNow } = drafts;
    const rollback = createFloorRollback({
        kernel, bus, session, status, scope, aliasOf, draftTargetAt, writeDrafts, setFloorDrafts, changed, busy, locked,
    });
    const { overlay } = createFloorOverlay(floor, position, reading, drafts, feed, bond);
    const { module, onGenerationStart } = createFloorLifecycle(floor, position, drafts, bond.announceStoryRequests);
    const { groupOptions, createGroup, updateGroup } = createFloorGroupApi(floor, position);
    const { editMemory } = createFloorNotebook(floor, position);
    const { importStory, restoreSummary } = createFloorSummary(floor, position);

    return { look, setAvatar: manualFace(floor, position), setOwn: manualOwn(floor, position), bond, visits, sentRounds, agreements, feed, peek, seeRetraction: rich.seeRetraction, module, gate, overlay, editMemory, plot:floor.plot, noteGeneration: onGenerationStart, adjustStory, storyTime, status, lockInfo, importStory,
        isSending: id => floor.state.sending.has(id),
        draftTarget: id => ctx.inStoryPhone() ? draftTarget(id) : null, assertDraftTarget, floorDrafts, queueFloorDraft, removeFloorDraft, sendDrafts, api: {
        view,
        status,
        storyTime,
        focus, hasPhone, refresh,
        send: (args = {}) => perform(args, 'send'),
        regenerate: (args = {}) => perform(args, 'regenerate'),
        selectReply: (args = {}) => perform(args, 'selectReply'),
        sendDrafts: args => sendDrafts(args), ...rich.api, flushNow, groupOptions, createGroup, updateGroup, restoreSummary, ...rollback,
    } };
}
