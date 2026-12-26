// 空明手札 · 线下模式预览底部抽屉：同世两档时间锚、平行陪伴只带勾选纪事、正文失败保留草稿与重试。
import { shownName } from '../../../src/apps/kit.js';
import { btn, esc, icon, meetRoute } from '../parts.js';
import { run, wire } from './shared.js';

function fitLine(t) {
    t.style.height = 'auto';
    t.style.height = `${t.scrollHeight + 2}px`;
}

// 键盘压低视口时，浏览器可能还按弹出前的高度定位光标。
function followField(sheet) {
    const fields = sheet.querySelector('.lv-meetfields');
    const Observer = sheet.ownerDocument?.defaultView?.ResizeObserver;
    if (!fields || !Observer) return;
    fields.addEventListener('focusin', ({ target }) => {
        if (!target.matches('textarea')) return;
        const observer = new Observer(() => {
            if (!target.isConnected) return observer.disconnect();
            target.scrollIntoView({ block: 'nearest' });
        });
        observer.observe(fields);
        target.addEventListener('blur', () => observer.disconnect(), { once: true });
    });
}

export function openMeetSheet(ctx, ctl, contactId) {
    const { data, ui } = ctx;
    const v = ctl.view();
    if (!v.contact) return;
    const draft = v.meeting.draft ?? { anchor: 'continue_story', lines: [] };
    let lines = [...draft.lines];
    let intent = draft.intent ?? '';
    const mode = data.getWorldState().worldMode;

    const anchorArea = () => {
        if (mode === 'co_world') {
            return `<fieldset><legend>这一段的时间</legend><div class="lv-anchors">${[['continue_story', '延续正文时间'], ['real_now', '按现实此刻']].map(([k, t]) => btn(`anchor:${k}`, t, draft.anchor === k ? 'lv-selected' : '')).join('')}</div></fieldset>`;
        }
        if (mode === 'parallel') {
            return '<p class="lv-note">自定义时间：沿用正文时间，只带入你在约定账本里允许进正文的纪事，以及下面你确认过的几行。</p>';
        }
        return '<p class="lv-note">跟着剧情走：沿用正文时间，只把你确认过的几行近况带进去。</p>';
    };

    let shut; // 写作中和失败后会重画，收起时认最新那张
    const paint = (busy = false, error = '') => {
        const sheetEl = ui.sheet(`<div class="lv-meetfields"><div class="lv-meethead"><small>手札　/　${esc(shownName(v.contact))}</small><h1>线下模式${icon('book', 26)}</h1></div>`
            + `<label class="lv-field">这段想写什么（选填）<textarea rows="3" maxlength="300" data-intent placeholder="不填就接着当前剧情写" ${busy ? 'disabled' : ''}>${esc(intent)}</textarea></label>`
            + anchorArea()
            + meetRoute(v.pin)
            + (lines.length ? '<div class="lv-listhead"><b>带进正文</b><small>点文字可改，也可以全删</small></div>' : '')
            + `<div class="lv-lines">${lines.map((s, i) => `<div><span>${i + 1}</span><textarea rows="1" maxlength="260" aria-label="第 ${i + 1} 条近况" data-line="${i}" ${busy ? 'disabled' : ''}>${esc(s)}</textarea>${btn(`del:${i}`, icon('close', 15), 'lv-del', `删除第 ${i + 1} 条`)}</div>`).join('')}</div>`
            + `<button type="button" class="lv-paperbtn" data-act="addline" ${lines.length >= 5 || busy ? 'disabled' : ''}>+ 添加一条近况</button></div>`
            + (error ? `<p class="lv-warning" role="status">${esc(error)}</p>` : '')
            + `<div class="lv-sheetactions">${btn('close', '返回手机')}<button class="lv-primary" type="button" data-act="meetok" ${busy || !data.isEnabled() ? 'disabled' : ''}>${busy ? '正文写作中…' : error ? '重试写入' : '开始这一段'} ${icon('arrow', 17)}</button></div>`, {
            ariaLabel: '线下模式预览',
            wire: (s, close) => {
                shut = close;
                const sync = () => {
                    lines = [...s.querySelectorAll('[data-line]')].map(t => t.value);
                    intent = s.querySelector('[data-intent]')?.value ?? intent;
                };
                const save = async () => {
                    const saved = await ctl.act('setLines', lines);
                    return saved.ok ? ctl.act('setIntent', intent) : saved;
                };
                wire(s, {
                    anchor: async k => { sync(); await save(); await run(ctx, ctl.act('setAnchor', k)); draft.anchor = k; paint(); },
                    del: i => { sync(); lines.splice(Number(i), 1); paint(); },
                    addline: () => { sync(); if (lines.length < 5) lines.push(''); paint()?.querySelectorAll('[data-line]')[lines.length - 1]?.focus(); },
                    meetok: async () => {
                        sync();
                        const saved = await save();
                        if (!saved.ok) { paint(false, saved.error.message); return; }
                        paint(true);
                        const r = await ctl.act('confirmMeet');
                        if (r.ok) { shut(); ui.toast(r.value.lines.length ? `已带入 ${r.value.lines.length} 条近况` : '已开始这一段'); ui.navigate(`chat/${contactId}`); }
                        else paint(false, r.error?.message ?? '没写成');
                    },
                }, { input: e => { if (e.target.matches('[data-line]')) fitLine(e.target); } });
            },
        });
        sheetEl?.querySelectorAll('[data-line]').forEach(fitLine);
        if (sheetEl) followField(sheetEl);
        return sheetEl;
    };
    paint(false, v.meeting.error);
}

/** 预览弹层的钩子：chat 渲染后由 chat() 设置的钩子打开弹层 */
export function meetSheetHook(_el, ctx) {
    ctx.ui.afterRender?.();
    ctx.ui.afterRender = null;
}
