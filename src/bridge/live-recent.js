// 生成 {{getvar::Live近况}} 的文本。过 selectVisibleContext('story')：公共 + 在场联系人的私密层；
// 线下模式里的联系人只放用户确认过的 injectedLines（用户把闸）和时间锚；平行陪伴只放逐条勾选的纪事。
import { sameStoryChat } from '../core/state-view.js';
import { selectVisibleContext } from '../core/visibility.js';
import { promptLabel } from '../memory/prompts.js';

export const LIVE_VAR = 'Live近况';

export function buildLiveRecent(chatState, { maxAgreements = 6, maxChronicles = 4, presentContactIds, currentChatId, currentHome, settings = null } = {}) {
    if (!chatState) return '';
    const vis = selectVisibleContext(chatState, { kind: 'story', mode: chatState.worldMode, presentContactIds, currentChatId, currentHome });
    const meeting = Object.values(vis.contacts).filter(c => c.meetingSession?.active);
    const meetingIds = new Set(meeting.map(c => c.id));
    const lines = [];
    for (const c of meeting) {
        const injected = (c.meetingSession.injectedLines ?? []).filter(Boolean);
        const anchor = chatState.worldMode === 'co_world' ? c.meetingSession.timeAnchorLine : '';
        if (!injected.length && !anchor) continue;
        lines.push(`- 这一段剧情与${c.remark || c.name}有关${injected.length ? '，手机上带来的近况' : ''}：`, ...injected.map(l => `  · ${l}`));
        if (anchor) lines.push(`  · 时间锚：${anchor}`);
    }
    // 同层约定已写在楼层 phone 摘要里，这里不再重复注入。
    const agreements = vis.agreements.filter(a => a.state === 'active' && !a.floor && !meetingIds.has(a.withContactId)).slice(-maxAgreements);
    for (const a of agreements) lines.push(`- 约定：${a.text}${a.history?.some(h => h.reason === 'rescheduled') ? '（已改期，以此为准）' : ''}`);
    // 已「记入剧情」（正文里有那条旁白楼）或已被喵喵大总结收录的纪事不再重复注入
    const inStory = c => c.summarizedInMega?.done || (c.storyRecord && (currentHome === undefined ? currentChatId == null || c.storyRecord.chatId === currentChatId : sameStoryChat(c.storyRecord, currentHome)));
    for (const c of vis.chronicles.filter(c => !inStory(c) && !(c.visibility !== 'public' && (c.knowerIds ?? []).some(k => meetingIds.has(k)))).slice(-maxChronicles)) lines.push(`- 手机纪事：${c.text}`);
    return lines.length ? [promptLabel(settings, 'storyNews'), ...lines].filter(Boolean).join('\n') : '';
}
