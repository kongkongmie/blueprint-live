import { uncovered,batches,unpack } from '../../memory/plot/queue.js';
import { FLOOR_KEY, readFloor, updateFloor } from '../../storage/floor-replay.js';
import { project, compose, limits, tokens, wrap } from '../../memory/plot/replay.js';
import { archive, batch, defaults, parse, record } from '../../memory/plot/protocol.js';
import { estimateTokens as cost } from '../../memory/request.js';
import { newId } from '../uuid.js';

export function createPlot(floor) {
    const { host, ctx, kernel, session, getSettings, state, locked, busy, changed, subApi } = floor;
    const enabled = () => kernel.isEnabled() && !kernel.isFrozen?.() && ctx.inStoryPhone() && ctx.isStoryChat()
        && !host.getHomeChatRef?.()?.isGroup && host.getChatId() != null;
    const options = () => getSettings().rules.plot ?? {};
    const prompts = () => Object.fromEntries(Object.entries(defaults).map(([k,v]) => [k,typeof options()[k] === 'string' && options()[k].trim() || v]));
    const read = () => project(host.getChat(),host.getUserName?.());
    const stamp = () => JSON.stringify(host.getChat().map(r => [r?.send_date,r?.mes,r?.swipe_id,readFloor(r)?.version,readFloor(r)?.entries.map(e => [e.id,e.selectedReplyId])]));
    const status = new Map();
    const report = text => status.set(host.getChatId(),text);
    function ticket() {
        const snap = session.current(), source = stamp(), rules = JSON.stringify(options()), epoch = state.viewEpoch;
        return () => enabled() && state.viewEpoch === epoch && !state.focus && !state.gen && session.fresh(snap) && source === stamp() && rules === JSON.stringify(options());
    }
    function check(valid) {
        if (!valid()) throw Error('聊天、候选、版本或设置已变，请重新打开剧情记忆');
    }
    async function save(job,text,valid,previous) {
        check(valid);
        const row = job.floor.row, old = readFloor(row);
        const info = row.swipe_info?.[row.swipe_id];
        if (!old || row.swipes && (!info || row.swipes[row.swipe_id] !== row.mes)) throw Error('来源候选无效');
        const next = { ...old, version:old.version+1, ...(old.rolledBack?.version === old.version && { rolledBack:{ ...old.rolledBack,version:old.version+1 } }), plot:[...(old.plot ?? []),record(job,text,newId(),previous)] };
        const extra = row.extra, prior = info?.extra;
        extra[FLOOR_KEY] = next;
        const copy = info && (info.extra = { ...prior, [FLOOR_KEY]:structuredClone(next) });
        try {
            if (await host.saveChat() === false) throw Error('保存失败，原版保留');
        } catch (e) {
            if (extra[FLOOR_KEY] === next) extra[FLOOR_KEY] = old;
            if (copy && info.extra === copy) info.extra = prior;
            throw e;
        }
        if (enabled() && host.getChat()[job.floor.index] === row && readFloor(row) === next) {
            report((job.kind === 'phone_summary' ? '大总结成功 · ' : '纪事已保存 · ') + new Date().toLocaleTimeString());
            changed();
        }
    }
    function plan(view) {
        const c = limits(options()), window = compose(view,c);
        const n = tokens(view.pending) + uncovered(view);
        const small = batch(view.all.find(f => f.tail.length));
        const large = archive(view);
        return { c, window, n, small, large, due:n >= c.large || window.long >= c.long * .9 };
    }
    async function run(mode,valid,recalculate) {
        check(valid);
        if (busy()) throw Error(busy());
        const chat = host.getChatId();
        const p = plan(read());
        const job = recalculate ?? (mode === 'large' ? p.large : mode === 'auto' ? (p.due && p.large) : p.small);
        if (!job) return;
        await locked(async () => {
            const signal = state.pending.signal;
            const instruction = prompts()[job.kind] + (job.kind === 'phone_summary' ? '\n完整输出控制在约' + Math.floor(p.c.long*.8) + ' token 内。' : '');
            const result = await subApi.request({ messages:[{role:'system',content:instruction},{role:'user',content:job.input}],
                maxTokens:job.kind === 'phone' ? 1200 : p.c.long,signal,manual:mode !== 'auto',purpose:job.kind === 'phone' ? 'plot-phone' : 'plot-summary' });
            signal.throwIfAborted();
            check(valid);
            if (result.truncated || ['length','max_tokens'].includes(result.finishReason)) throw Error('摘要截断，请重试');
            const text = parse(result.text,job.kind);
            if (job.kind === 'phone_summary' && cost(wrap(job.kind,text)) > p.c.long) throw Error('大总结超出长期预算，原版保留，请调整预算后重试');
            await save(job,text,valid,recalculate);
        }).catch(e => { status.set(chat,e.message); throw e; });
        return true;
    }
    async function auto() {
        if (!enabled() || state.focus || busy()) return;
        const chat = host.getChatId();
        try { await run('auto',ticket()); }
        catch (e) { status.set(chat,'大总结失败 · ' + e.message); changed(); }
    }
    function attach(s,prompt) {
        if (!enabled()) return;
        const view = read(), c = limits(options());
        if (view.all.at(-1)?.row !== s.row) return;
        const window = compose(view,c);
        if (!uncovered(view) || uncovered(view) < c.small && !window.pressure) return;
        const groups = batches(view,s.thread.id,s.group?.participantIds ?? [s.thread.id]);
        const group = groups.find(g => g.inline);
        if (group) {
            const instruction = [prompts().phone,'先按原协议正常回复，最后另起一行输出纪事。只整理下列旧记录，不含本轮。',
                group.rule,group.input].join('\n');
            if (ctx.budgetTokens > 0 && prompt.meta.tokens + cost(instruction) > ctx.budgetTokens) group.inline = false;
            else {
                prompt.messages.unshift({ role:'system',content:instruction });
                prompt.meta.tokens += cost(instruction);
            }
        }
        prompt.plot = { groups,valid:ticket() };
    }
    async function extract(prompt,result,operation,signal) {
        if (!prompt.plot) return;
        const { groups,valid } = prompt.plot;
        const inline = groups.find(g => g.inline);
        const match = inline && result.text.match(/(?:^|\n)\s*<phone[\s\S]*$/i);
        if (match) result.text = result.text.slice(0,match.index);
        try {
            check(valid);
            const records = [];
            if (inline) {
                if (/<\/?phone/i.test(result.text)) throw Error('纪事格式不唯一，待重试');
                records.push(...unpack(inline,{ ...result,text:match?.[0] ?? '' },newId));
            }
            for (const group of groups.filter(g => !g.inline)) {
                signal.throwIfAborted();
                check(valid);
                const isolated = await subApi.request({messages:[
                    {role:'system',content:prompts().phone + '\n' + group.rule},
                    {role:'user',content:group.input},
                ],maxTokens:Math.max(1200,group.jobs.length*300),signal,manual:false,purpose:'plot-phone'});
                signal.throwIfAborted();
                check(valid);
                records.push(...unpack(group,isolated,newId));
            }
            operation.plot = records;
            operation.valid = valid;
            operation.outcome = '小总结成功' + (groups.length > Number(!!inline) ? ' · 隔离整理' : '');
        } catch (e) {
            signal.throwIfAborted();
            operation.outcome = '小总结失败 · ' + e.message;
        }
    }
    function prepare(s,operation,extra) {
        if (extra.valid) check(extra.valid);
        if (extra.plot) operation.plot = extra.plot;
        const reply = operation.entry?.replies?.[0] ?? operation.reply;
        if (!reply || getSettings().developerMode !== true) return;
        const rows = [...s.rows], data = readFloor(s.row);
        const next = updateFloor(rows,s.index,data?.version ?? 0,operation);
        if (!next) return;
        const replace = (i,value) => { rows[i] = { ...rows[i],extra:{ ...rows[i].extra,[FLOOR_KEY]:value } }; };
        replace(s.index,next);
        for (const {index,value} of operation.plot ?? []) {
            const f = readFloor(rows[index]);
            replace(index,{ ...f,plot:[...(f.plot ?? []),value] });
        }
        const view = project(rows,host.getUserName?.());
        const id = operation.entry?.id ?? operation.roundId;
        const added = tokens(view.all.at(-1)?.lines.filter(l => l.entry === id) ?? []);
        reply.plotTrace = trace(view,added,extra.outcome || '未触发');
    }
    function trace(view,added,outcome) {
        const { c,window,n,due,large } = plan(view);
        const tail = uncovered(view);
        return { added,tail,small:c.small,large:c.large,covered:tokens(view.pending),n,
            left:Math.max(0,c.small-tail),zones:window.zones,used:window.tokens,pressure:window.pressure || window.overflow,
            outcome:outcome === '未触发' && (tail >= c.small || window.pressure) ? '下轮整理' : outcome,compress:!!(due && large) };
    }
    function marks(view) {
        const result = {};
        if (getSettings().developerMode !== true) return result;
        let last;
        for (const f of view.all) for (const entry of readFloor(f.row)?.entries ?? []) {
            const reply = entry.replies?.find(r => r.id === entry.selectedReplyId);
            const id = reply?.messages?.filter(m => !m.displayHidden).at(-1)?.id;
            if (!id) continue;
            const added = tokens(f.lines.filter(l => l.entry === entry.id));
            if (reply.plotTrace) result[id] = { ...reply.plotTrace,added };
            last = {id,added,outcome:reply.plotTrace?.outcome};
        }
        if (last) result[last.id] = trace(view,last.added,[last.outcome || '当前进度',status.get(host.getChatId())].filter((s,i,a) => s && a.indexOf(s) === i).join(' · '));
        return result;
    }
    function committed(extra) {
        report(extra.outcome || '');
        queueMicrotask(auto);
    }
    function open() {
        if (!enabled()) return null;
        const valid = ticket(), view = state.focus ? project(host.getChat().slice(0,state.focus.index+1),host.getUserName?.()) : read(), p = plan(view);
        const editable = valid() && !busy();
        function item(part) {
            if (!part) return null;
            const input = part.floor && part.floor.lines.slice(part.start,part.end).map(l => l.line).join('\n');
            return { text:part.text,previous:part.previous,at:part.at,start:part.start,end:part.end,
                archived:!view.pending.includes(part),count:part.ids.length,
                retry:input ? () => run('recalculate',valid,{ ...part,input }) : null,
                estimate:input ? cost(input + prompts().phone) : 0,
                async edit(text) {
                    check(valid);
                    if (busy()) throw Error(busy());
                    const job = part.floor ? part : { ...part,floor:view.parts[part.ids.length-1].floor };
                    await locked(() => save(job,String(text).trim(),valid,part));
                } };
        }
        return { config:p.c, developer:getSettings().developerMode === true, marks:marks(view), zones:p.window.zones, pressure:p.window.pressure, covered:tokens(view.pending), prompts:prompts(), editable, book:item(view.book), text:p.window.text, used:p.window.tokens,
            long:p.window.long, overflow:p.window.overflow, pending:p.n, status:status.get(host.getChatId()),
            remaining: Math.max(0,p.c.small-uncovered(view)), due:p.due,
            uncovered:view.all.reduce((sum,f) => sum + tokens(f.tail),0),
            small:p.small && cost(p.small.input + prompts().phone), large:p.large && cost(p.large.input + prompts().phone_summary),
            floors:view.all.filter(f => f.lines.length).map(f => ({ label:f.label,tail:tokens(f.tail),parts:f.parts.map(item),
                block:p.window.blocks.get(f) ?? '' })),
            run:mode => run(mode,valid) };
    }
    return { enabled, open, committed, attach, extract, prepare };
}
