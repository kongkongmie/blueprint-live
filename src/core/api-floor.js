import { createFloorRollback } from './floor-rollback.js';
import { createFloorFeed } from './floor-feed.js';
import { createFloorPeek } from './floor-peek.js';
import { createFloorAgreements } from './floor-agreements.js';
import { createFloorRich } from './floor-rich.js';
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

export function createFloorApi(ctx) {
    const floor = createFloorContext(ctx);
    const { host, kernel, bus, clock, store, offsetMinutes, session, changed, busy, locked, whenFree } = floor;
    const position = createFloorState(floor);
    const { gate, scope, status, aliasOf, storyTime, adjustStory, focus } = position;
    const reading = createFloorView(floor, position);
    const { view, toPhoneMessage, sentRounds } = reading;
    const feed = createFloorFeed({ kernel, host, store, session, status, storyTime, changed, locked, whenFree });
    const peek = createFloorPeek({ kernel, clock, store, session, feed, scope, storyTime, changed, locked, whenFree, offsetMinutes });
    const agreements = createFloorAgreements({ kernel, bus, clock, session, status, scope, aliasOf, storyTime, changed, busy, locked });
    const rich = createFloorRich({ ctx, session, status, scope, aliasOf, toPhoneMessage, changed, busy, locked });
    const chatPrompt = createFloorChatPrompt(floor, position, reading, feed);
    const turn = createFloorTurn(floor, position, reading, chatPrompt, rich);
    const { perform } = turn;
    const drafts = createFloorDrafts(floor, position, turn);
    const { draftTarget, draftTargetAt, writeDrafts, setFloorDrafts, assertDraftTarget, floorDrafts,
        queueFloorDraft, removeFloorDraft, sendDrafts, flushNow } = drafts;
    const rollback = createFloorRollback({
        kernel, bus, session, status, scope, aliasOf, draftTargetAt, writeDrafts, setFloorDrafts, changed, busy, locked,
    });
    const { overlay } = createFloorOverlay(floor, position, reading, drafts, feed);
    const { module, onGenerationStart } = createFloorLifecycle(floor, position, drafts);
    const { groupOptions, createGroup } = createFloorGroupApi(floor, position);
    const { editMemory } = createFloorNotebook(floor, position);
    const { importStory, restoreSummary } = createFloorSummary(floor, position);

    return { sentRounds, agreements, feed, peek, seeRetraction: rich.seeRetraction, module, gate, overlay, editMemory, noteGeneration: onGenerationStart, adjustStory, storyTime, status, importStory,
        draftTarget: id => ctx.inStoryPhone() ? draftTarget(id) : null, assertDraftTarget, floorDrafts, queueFloorDraft, removeFloorDraft, sendDrafts, api: {
        view,
        status,
        storyTime,
        focus,
        send: (args = {}) => perform(args, 'send'),
        regenerate: (args = {}) => perform(args, 'regenerate'),
        selectReply: (args = {}) => perform(args, 'selectReply'),
        sendDrafts: args => sendDrafts(args), ...rich.api, flushNow, groupOptions, createGroup, restoreSummary, ...rollback,
    } };
}
