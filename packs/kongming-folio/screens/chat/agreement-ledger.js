import { btn, empty, esc } from '../../parts.js';
import { run, wire } from '../shared.js';

export function agreementHandlers({ ctx, ui, ctl, locked }) {
    const ledger = () => {
        const v = ctl.view();
        const readOnly = locked();
        const chrHTML = v.chronicles.map(c => {
            const allowToggle = v.isParallel && c.status === 'active';
            const toggleBtn = allowToggle && !readOnly
                ? btn(`toggle-story:${c.id}:${c.parallelAllowedInStory ? '0' : '1'}`, c.parallelAllowedInStory ? '已允许带进正文（点此撤回）' : '仅留手机（点此允许进正文）', c.parallelAllowedInStory ? 'lv-paperbtn lv-selected' : 'lv-paperbtn')
                : '';
            const storyTag = { summarized: '已进大总结', recorded: '已记入剧情' }[c.storyState] ?? '';
            const recordBtn = c.storyState === 'recordable' && !readOnly ? btn(`record-story:${c.id}`, '记入剧情', 'lv-paperbtn') : '';
            const opts = toggleBtn || recordBtn ? `<div class="lv-options">${toggleBtn}${recordBtn}</div>` : '';
            return `<section class="lv-chronicle"><small>${esc(c.storyTime || '')} ${c.status === 'active' ? '' : '已停用'}${storyTag ? `<span class="lv-chr-tag">${storyTag}</span>` : ''}</small><p>${esc(c.text)}</p>${opts}</section>`;
        }).join('');
        ui.sheet(`<h2>约定账本</h2>${v.ledger.map(a => `<section class="lv-chronicle"><small>${{ active: '有效', fulfilled: '已兑现', cancelled: '已取消' }[a.state] ?? a.state}</small><p>${esc(a.text)}</p>${a.meta ? `<small>${esc(a.meta)}</small>` : ''}${a.history.map(h => `<small>${esc({ rescheduled: '改期前', cancelled: '取消前', fulfilled: '兑现前' }[h.reason] ?? '')}：${esc(h.text)}</small>`).join('')}${a.state === 'active' && !readOnly ? `<div class="lv-options">${v.floor ? btn(`edit-agreement:${a.id}`, '修改一句', 'lv-paperbtn') : ''}${btn(`fulfill:${a.id}`, '已兑现', 'lv-paperbtn')}${btn(`voidag:${a.id}`, '取消约定', 'lv-paperbtn')}</div>` : ''}</section>`).join('') || empty({ title: '暂无约定', desc: '确认过的约定会留在这里。' })}<h2>手机纪事</h2>${v.isParallel ? '<p class="lv-note">自定义时间时：勾选允许后，该条才会带进「线下模式」。</p>' : ''}${v.recordableCount && !readOnly ? `<p class="lv-note">「记入剧情」会在正文末尾写一条只有你们俩知道的旁白；之后喵喵大总结整理到它，就算收录了。关掉 Live 也不会忘。</p><div class="lv-options">${btn('record-story-all', `全部记入剧情（${v.recordableCount} 条）`, 'lv-paperbtn')}</div>` : ''}${chrHTML || '<p class="lv-note">还没有纪事。确认约定、改期或散场后会自动记一条。</p>'}${btn('close', '完成', 'lv-primary')}`, {
            ariaLabel: '约定账本与手机纪事',
            wire: s => wire(s, {
                'edit-agreement': a => editAgreement(a, ledger),
                fulfill: async a => { await run(ctx, ctl.act('fulfill', a)); ledger(); },
                voidag: async a => { await run(ctx, ctl.act('cancelAgreement', a)); ledger(); },
                'record-story': async cid => {
                    const r = await run(ctx, ctl.act('recordToStory', [cid]));
                    if (r?.ok !== false) ui.toast('已记入剧情');
                    ledger();
                },
                'record-story-all': async () => {
                    const r = await run(ctx, ctl.act('recordToStory', null));
                    if (r?.ok !== false) ui.toast('已记入剧情');
                    ledger();
                },
                'toggle-story': async arg => {
                    const pos = arg.lastIndexOf(':');
                    const cid = arg.slice(0, pos);
                    const flag = arg.slice(pos + 1);
                    const r = await run(ctx, ctl.act('toggleChronicleForStory', cid, flag === '1'));
                    if (r?.ok !== false) ui.toast(flag === '1' ? '已允许带进正文' : '已设为仅留手机');
                    ledger();
                },
            }),
        });
    };

    // 约定改一句：候选改措辞，有效约定即改期。
    const editAgreement = (agreementId, done = () => ui.closeSheet()) => {
        const v = ctl.view();
        const target = [...v.candidates, ...v.activeAgreements].find(a => a.id === agreementId);
        if (!target) return ui.toast('这条约定已变化，请刷新后重试');
        ui.sheet(`<form class="lv-richform"><h2>修改约定</h2><label class="lv-field">约定内容<textarea name="text" rows="3" maxlength="200" required>${esc(target.text)}</textarea></label>`
            + (target.meta ? `<p class="lv-note">原先记的「${esc(target.meta)}」不再沿用，需要的话请写进这句里。</p>` : '')
            + `<div class="lv-sheetactions">${btn('back', '取消', 'lv-paperbtn')}<button type="submit" class="lv-btn lv-primary">保存</button></div></form>`, {
            ariaLabel: '修改约定',
            wire: sheet => wire(sheet, { back: () => done() }, {
                submit: async e => {
                    const submit = e.target.querySelector('[type=submit]');
                    if (submit.disabled) return;
                    submit.disabled = true;
                    const r = await run(ctx, ctl.act('editAgreement', agreementId, e.target.elements.text.value));
                    submit.disabled = false;
                    if (r.ok && sheet.isConnected) { done(); ui.toast('约定已改好'); }
                },
            }),
        });
    };

    return {
        accept: async a => { const r = await run(ctx, ctl.act('accept', a)); if (r.ok) ui.toast('已记进约定账本'); },
        'edit-agreement': a => editAgreement(a),
        ignore: a => run(ctx, ctl.act('ignore', a)),
        ledger,
    };
}
