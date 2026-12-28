// 偷窥会不会被发现。和查手机同一条规矩：不掷骰子，看痕迹。
// 你看群的时候，没露面的人那边的新消息也跟着成了已读；同一位连着两轮没说话，回头就会发现不对。
// 记录：{ looks, quiet: { 成员: 连着几轮没说话 }, trace: null | { id, who, at, stage } }
// stage：left 留下了痕迹 → group 群里起过疑 → done 私聊里问过了（只问一次，之后重新数）。
import { renderTemplate, resolvePrompt } from '../../memory/prompts.js';

const LURKED = 2;

export function afterLook(before, { id, members, speakers, now, told = false }) {
    const old = before?.trace ?? null, spoke = new Set(speakers);
    const waiting = old && old.stage !== 'done' ? told && old.stage === 'left' ? { ...old, stage: 'group', at: now } : old : null;
    // 上一次的事还没了结，不另起一桩。
    const quiet = Object.fromEntries(waiting ? [] : members.map(key => [key, spoke.has(key) ? 0 : (before?.quiet?.[key] ?? 0) + 1]));
    const who = waiting ? null : members.find(key => quiet[key] >= LURKED);
    return { looks: (before?.looks ?? 0) + 1, quiet: who ? {} : quiet, trace: waiting ?? (who ? { id, who, at: now, stage: 'left' } : null) };
}

/** 下一轮群聊里带的：有人发现消息自己变成了已读。人已经不在群里就算了。 */
export function groupAlarm(settings, record, members, nameOf) {
    const { who, stage } = record?.trace ?? {};
    return stage === 'left' && members.includes(who) && nameOf(who)
        ? renderTemplate(resolvePrompt('peek_group_alarm', settings).text, { name: nameOf(who) }) : '';
}

/** 群里起过疑之后，和其中一位私聊时带的。 */
export const groupAsk = (settings, names) => names.length
    ? renderTemplate(resolvePrompt('peek_group_ask', settings).text, { groupName: names.join('」「') }) : '';
