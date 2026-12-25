// 空明手札 · 见面预览底部抽屉：同世两档时间锚、平行陪伴只带勾选纪事、正文失败保留草稿与重试。
import { btn, esc, icon, meetRoute } from '../parts.js';
import { run, wire } from './shared.js';

export function openMeetSheet(ctx, ctl, contactId) {
    const { data, ui } = ctx;
    const v = ctl.view();
    if (!v.contact) return;
    const draft = v.meeting.draft ?? { anchor: 'continue_story', lines: [] };
    let lines = [...draft.lines];
    const mode = data.getWorldState().worldMode;

    const anchorArea = () => {
        if (mode === 'co_world') {
            return `<fieldset><legend>见面的时间</legend><div class="lv-anchors">${[['continue_story', '延续正文时间'], ['real_now', '按现实此刻']].map(([k, t]) => btn(`anchor:${k}`, t, draft.anchor === k ? 'lv-selected' : '')).join('')}</div></fieldset>`;
        }
        if (mode === 'parallel') {
            return '<p class="lv-note">自己过日子：见面沿用正文时间，只带入你在约定账本里允许进正文的纪事，以及下面你确认过的几行。</p>';
        }
        return '<p class="lv-note">跟着剧情走：见面沿用正文时间，只把你确认过的几行近况带进去。</p>';
    };

    const paint = (busy = false, error = '') => {
        const sheetEl = ui.sheet(`<div class="lv-meethead"><small>手札　/　见面预览</small><h1>去见${esc(v.contact.remark || v.contact.name)}${icon('book', 26)}</h1></div>`
            + meetRoute(v.pin)
            + anchorArea()
            + `<div class="lv-listhead"><b>带进正文</b><small>点文字可改，删掉不想带的</small></div><div class="lv-lines">${lines.map((s, i) => `<div><span>${i + 1}</span><textarea rows="1" maxlength="260" aria-label="第 ${i + 1} 条近况" data-line="${i}" ${busy ? 'disabled' : ''}>${esc(s)}</textarea>${btn(`del:${i}`, icon('close', 15), 'lv-del', `删除第 ${i + 1} 条`)}</div>`).join('')}</div>`
            + `<button type="button" class="lv-paperbtn" data-act="addline" ${lines.length >= 5 || busy ? 'disabled' : ''}>+ 添加一条近况</button>`
            + (error ? `<p class="lv-warning" role="status">${esc(error)}</p>` : '')
            + `<div class="lv-sheetactions">${btn('close', '返回手机')}<button class="lv-primary" type="button" data-act="meetok" ${busy || !data.isEnabled() ? 'disabled' : ''}>${busy ? '正文写作中…' : error ? '重试写入' : '确认见面'} ${icon('arrow', 17)}</button></div>`, {
            ariaLabel: '见面预览',
            wire: (s, close) => {
                const sync = () => { lines = [...s.querySelectorAll('[data-line]')].map(t => t.value); };
                wire(s, {
                    anchor: async k => { sync(); await ctl.act('setLines', lines); await run(ctx, ctl.act('setAnchor', k)); draft.anchor = k; paint(); },
                    del: i => { sync(); lines.splice(Number(i), 1); paint(); },
                    addline: () => { sync(); if (lines.length < 5) lines.push(''); paint(); s.querySelectorAll('[data-line]')[lines.length - 1]?.focus(); },
                    meetok: async () => {
                        sync();
                        const saved = await ctl.act('setLines', lines);
                        if (!saved.ok) { paint(false, saved.error.message); return; }
                        paint(true);
                        const r = await ctl.act('confirmMeet');
                        if (r.ok) { close(); ui.toast(`已带入 ${r.value.lines.length} 条近况`); ui.navigate(`chat/${contactId}`); }
                        else paint(false, r.error?.message ?? '见面没成');
                    },
                }, { input: e => { if (e.target.matches('[data-line]')) { e.target.style.height = 'auto'; e.target.style.height = `${e.target.scrollHeight + 2}px`; } } });
            },
        });
        sheetEl?.querySelectorAll('[data-line]').forEach(t => { t.style.height = 'auto'; t.style.height = `${t.scrollHeight + 2}px`; });
    };
    paint(false, v.meeting.error);
}

/** 见面路由：chat 渲染后由 chat() 设置的钩子打开弹层 */
export function meetSheetHook(_el, ctx) {
    ctx.ui.afterRender?.();
    ctx.ui.afterRender = null;
}
