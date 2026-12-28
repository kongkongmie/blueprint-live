import { showVisitArrival } from './screens/bond/visit-arrival.js';
// 空明手札 · 版式包定义（kongming-folio）。按 界面\版式包接口草案 §三 注册：只给长相，不碰存档与请求。
import { openWorkshop } from './screens/prompt-workshop.js';
import { isApiDetour } from '../../src/apps/life-view.js';
import { seedsFor } from '../../src/ui/theme.js';
import { applyAppearance, fonts, releaseMaterials } from './materials.js';
import { icon } from './icons.js';
import { STICKERS, agreementCandidateCard, agreementPin, empty, esc, imageCard, meetPreviewHeader, messageBubble, portrait, share, sticker, timeSeparator, typingIndicator } from './parts.js';
import { BUBBLES } from './looks/bubbles.js';
import { applyOwnStyle } from './looks/own-style.js';
import { FRAMES } from './looks/frames.js';
import { DEFAULT_LAYOUT, layoutCodec } from './home-pages.js';
import { screens } from './screens.js';
import { btn } from './parts.js';
import { splitTime, wire } from './screens/shared.js';
import { attachOpening, detachOpening, playOpening } from './opening.js';

const opening = new WeakSet();
const guided = new WeakSet();

async function ensureFirstContact(ctx) {
    const { data, ui } = ctx;
    if (opening.has(data) || !ui.canShowSheet() || !data.isEnabled()) return;
    // 人生和开局页跟酒馆当前聊天无关，不往里添当前角色卡。
    // 开局途中绕去接副 API 时也一样：添了联系人，原手机就会被当成老数据迁成人生，开局锁定随之失效。
    if (data.context?.get().type === 'life' || ui.route?.id === 'start' || isApiDetour(ui.route?.path)) return;
    const showFloorIntro = () => {
        const floor = data.floor?.status?.();
        if (!floor?.gated || floor.historical || guided.has(data) || !ui.canShowSheet()) return;
        guided.add(data);
        ui.toast('手机消息跟随正文楼，时间沿用当前剧情。');
    };
    showFloorIntro();
    const initial = data.shouldPromptCardClean?.();
    if (!initial?.shouldPrompt) return;
    opening.add(data);
    try {
        const contact = await data.ensureCurrentCardContact();
        showFloorIntro();
        if (contact && ui.canShowSheet() && initial.needsContact) ui.refresh();
    } catch (error) {
        ui.toast(error.message || '未能添加当前联系人');
    } finally { opening.delete(data); }
}

const capsuleSignal = `<svg width="16" height="16" viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="9" y="3.5" width="14" height="25" rx="4"/><path d="M14 7h4m-4 18h4"/><path d="m12.2 15.9 3.8-4 3.8 4-3.8 4-3.8-4Z" fill="currentColor" stroke="none"/></svg>`;

function deriveTokens(base, _seeds, mode, { get, mix, legible }) {
    const night = mode === 'night';
    // 中间调的主题色上，黑白对比度差不多，兜底会退到纯黑；小图标用白的才看得清
    const dim = base['--lv-on-accent'] === '#000000' && legible('#ffffff', base['--lv-accent'], 3) === '#ffffff';
    return Object.fromEntries(Object.entries({
        plate: night ? mix('surface', 'accent', 78) : mix('accent', 'ink', 78),
        leaf: night ? mix('ink', 'highlight', 53) : mix('surface', 'highlight', 75),
        carriage: night ? mix('ink', 'accent', 70) : get('surface'),
        sky: night ? mix('highlight', 'sheet', 72) : mix('surface', 'highlight', 68),
        hill: mix('folio-plate', 'folio-sky', 38), flare: mix('gold', 'highlight', night ? 64 : 57),
        frame: night ? mix('surface', 'ink', 94) : mix('ink', 'accent', 84), glass: mix('sheet', 'ink', 92),
        'send-ink': dim ? '#ffffff' : get('on-accent'),
        'frame-r': '38px', 'panel-r': '32px', 'photo-ink': mix('accent-ink', 'ink', 78), 'photo-paper': get('accent-soft'),
        record: `repeating-radial-gradient(circle, ${get('folio-plate')} 0 2px, ${get('folio-hill')} 2.3px 2.8px, ${get('folio-plate')} 3px 5px)`,
    }).map(([k, v]) => [`--lv-folio-${k}`, v]));
}

const restorable = f => f?.gated && !f.readOnly && !f.historical && !f.generating && f.canRestoreSummary === true;

function openFloorInfo({ data, ui }) {
    if (!ui.canShowSheet() || !data.isEnabled()) return;
    const floor = data.floor.status();
    if (!floor.gated) return;
    const { chatId, floorIndex, swipeId, summaryVersion } = floor;
    const target = { chatId, floorIndex, swipeId, summaryVersion };
    const time = data.floor.storyTime()?.text || '正文暂未标明时间';
    const state = floor.historical ? '历史楼只读。回到最新楼后才能发送消息。'
        : floor.generating ? '正文生成中。消息会先存为草稿，正文写完后发出。'
        : floor.readOnly ? esc(floor.note) + '。'
        : '本楼可写。你可以继续和角色聊天。';
    const check = () => {
        if (!data.isEnabled() || data.privacyLock.isLocked()) return false;
        const now = data.floor.status();
        if (restorable(now) && Object.keys(target).every(k => target[k] === now[k])) return true;
        ui.closeSheet();
        ui.toast('楼层、候选或摘要已变化，请重新打开楼层说明');
        return false;
    };
    function confirm() {
        if (!check()) return;
        ui.sheet(`<h2>撤回本楼手机摘要？</h2><p>${esc(floor.label)} · 只恢复摘要中的 phone 字段，保留手机消息和你对其他字段的手动修改。</p>
            <p class="lv-note">下次在本楼互动时，手机纪事会重新写入摘要。</p>
            <div class="lv-sheetactions">${btn('close', '取消', 'lv-link')}${btn('confirm-restore-summary', '确认撤回', 'lv-primary')}</div>`, {
            ariaLabel: '确认撤回本楼手机摘要',
            wire: (sheet, close) => wire(sheet, {
                'confirm-restore-summary': async (_, button) => {
                    if (!check()) return;
                    button.disabled = true;
                    try {
                        await data.floor.restoreSummary(target);
                        if (!sheet.isConnected || data.privacyLock.isLocked()) return;
                        close();
                        ui.refresh();
                        ui.toast('本楼手机摘要已撤回，手机消息已保留');
                    } catch {
                        if (!sheet.isConnected || data.privacyLock.isLocked()) return;
                        close();
                        ui.toast('未能撤回，请重新打开楼层说明后再试');
                    }
                },
            }),
        });
    }
    ui.sheet(`<h2>${esc(floor.label)}</h2><p class="lv-floor-time">剧情时间 · ${esc(time)}</p>
        <p>${state}</p><p class="lv-note">手机纪事会写入本楼正文摘要，供后续剧情使用。切换正文候选时，手机记录也会随之切换。</p>
        <div class="lv-sheetactions">${restorable(floor) ? btn('restore-summary', '撤回本楼手机摘要', 'lv-paperbtn') : ''}${btn('close', '知道了', 'lv-primary')}</div>`, {
        ariaLabel: '楼层说明',
        wire: sheet => wire(sheet, { 'restore-summary': confirm }),
    });
}

function renderShell(el) {
    el.innerHTML = `<div class="lv-handset"><section class="lv-device" aria-label="蓝图 Live 虚拟手机"><div class="lv-screen"><div class="lv-status"><span><button type="button" class="lv-btn lv-statusback" data-act="collapse" aria-label="收起手机，回到正文">${icon('back', 14)}收起</button><b class="lv-clock"></b></span><div class="lv-sensor"></div><span class="lv-window-controls"><button type="button" class="lv-floortag" hidden></button><span class="lv-runtime-version" hidden></span><button type="button" class="lv-btn lv-statuslock" data-act="lock" aria-label="锁屏" title="锁屏" hidden>${icon('lock', 14)}</button><i class="lv-signal">${icon('signal', 13)}</i> ${icon('battery', 19)}</span></div><div class="lv-page"></div><div class="lv-overlay"></div><div class="lv-toast" role="status"></div><div class="lv-chin"><i></i></div></div></section></div>`
        + `<button type="button" class="lv-btn lv-capsule" data-act="expand" aria-label="打开手机"></button>`;
    attachOpening(el);
    const q = s => el.querySelector(s);
    return { statusEl: q('.lv-status'), windowControlsEl: q('.lv-window-controls'), pageEl: q('.lv-page'), overlayEl: q('.lv-overlay'), toastEl: q('.lv-toast'), capsuleEl: q('.lv-capsule') };
}

export const kongmingFolio = {
    id: 'kongming-folio', name: '空明手札', version: '1.0.0', apiVersion: 1, author: 'KKM', description: '蓝晒封面、银杏、纸页风格的小手机。',
    styles: ['pack.css', 'peek.css', 'eavesdrop.css', 'privacy-lock.css', 'folio.css', 'my-info.css', 'lock.css', 'home.css', 'home-items.css', 'daily.css', 'meet.css', 'screens/life-meet/plot-blocks.css', 'stage.css', 'workshop.css', 'chat-tools.css', 'call.css', 'round.css', 'feats.css', 'mail.css', 'stay.css', 'fruit-time.css', 'diary.css', 'draw.css', 'morning.css', 'notes.css', 'thread.css', 'word-card.css', 'translation.css', 'link-card.css', 'feed-follow.css', 'chat-header.css', 'file-pick.css', 'opening.css', 'bond.css', 'plaza.css', 'outlink.css', 'screens/avatar/box.css', 'looks/frames.css', 'looks/bubbles.css', 'looks/bubble-design.css', 'screens/looks/looks.css', 'screens/looks/designer.css'],
    capabilities: {
        palettes: ['fern', 'plum'].map(id => ({ id, name: id === 'fern' ? '月台青' : '梅子灰', kind: 'builtin', day: seedsFor(id, 'day'), night: seedsFor(id, 'night') })),
        bubbles: BUBBLES, frames: FRAMES.map(({ id, name }) => ({ id, name })),
        fonts,
        iconStyles: [{ id: 'tile', name: '底板图标' }, { id: 'line', name: '线条图标' }],
        homeEditMode: 'grid',
    },
    defaults: { theme: 'blueprint', blueprint: 'empty', bubble: 'soft', font: 'A', icons: 'tile', layout: DEFAULT_LAYOUT },
    deriveTokens, renderShell, applyAppearance(root, prefs, enabled, api) { applyAppearance(root, prefs, enabled, api); applyOwnStyle(root, prefs.bubbleCss); }, onOpen(ctx) { playOpening(ctx, { opened: true }); return ensureFirstContact(ctx); },
    openPrompts: (el, ctx, options) => openWorkshop(el, ctx, '', options),
    unmountShell(el) { detachOpening(); releaseMaterials(el); el.replaceChildren(); },
    renderStatus(el, ctx) {
        const lockButton = el.querySelector('.lv-statuslock');
        if (lockButton) lockButton.hidden = !ctx.canLock;
        const tag = el.querySelector('.lv-floortag');
        if (tag) {
            // 同层显示楼号与只读状态，人生显示运行版本，点开仍是人生列表。
            const life = ctx.life ?? null;
            const f = !life && ctx.floor?.gated ? ctx.floor : null;
            tag.hidden = !f && !life;
            const version = life && ctx.app?.data?.updates?.state().version;
            const label = el.querySelector('.lv-runtime-version');
            if (label) {
                label.hidden = !version;
                label.textContent = version ? ' ' + version : '';
            }
            tag.textContent = life ? 'Live' : f ? f.label + (f.historical || f.readOnly ? ' · 只读' : '') : '';
            tag.toggleAttribute?.('data-life', !!life);
            el.dataset.phone = life ? 'life' : 'story';
            tag.title = life ? `人生列表 · 现在是「${life.name}」` : '';
            tag.onclick = life && ctx.app ? () => ctx.app.ui.navigate('lives') : f && ctx.app ? () => openFloorInfo(ctx.app) : null;
            tag.parentElement?.toggleAttribute?.('data-floor', !!(f || life));
        }
        const clock = el.querySelector('.lv-clock');
        if (!clock) return;
        clock.textContent = ctx.clockState?.clock || splitTime(ctx.storyNow?.time).clock;
    },
    renderCapsule(el, ctx) {
        const badge = ctx.enabled && ctx.unread ? `<i class="lv-capsule-badge">${ctx.unread > 99 ? '99+' : ctx.unread}</i>` : '';
        el.innerHTML = `<span class="lv-capsule-glass">${capsuleSignal}<span class="lv-capsule-word" aria-hidden="true">LIVE</span>${badge || '<span class="lv-capsule-idle" aria-hidden="true"></span>'}</span>`;
        el.title = ctx.enabled ? (ctx.unread ? `蓝图 Live · ${ctx.unread} 条未读` : '打开蓝图 Live 手机') : '蓝图 Live（点开即启用）';
        el.setAttribute?.('aria-label', el.title);
    },
    screens,
    parts: {
        icon, avatar: (c, size) => portrait(c, size === 's' ? 'lv-sm' : ''),
        header: o => `<header class="lv-top"><div><b>${esc(o.title)}</b>${o.subtitle ? `<small>${esc(o.subtitle)}</small>` : ''}</div>${o.rightHTML ?? ''}</header>`,
        empty: o => empty({ ...o, title: o.title }),
        timeSeparator, messageBubble, agreementPin, agreementCandidateCard, typingIndicator, meetPreviewHeader,
        photoCard: o => `<figure class="lv-text-photo"><figcaption>${esc(o.meta ?? '')}</figcaption><blockquote>${esc(o.caption ?? '')}</blockquote></figure>`,
        sticker, share, imageCard,
    },
    layoutCodec, showVisitArrival,
};

/** 把版式包与它的表情登记进内核（由 index.js 调用；换版式包就换这一行）。 */
export function registerKongmingFolio(api, baseUrl) {
    for (const name of STICKERS) api.registerSticker(name);
    return api.registerLayoutPack({ ...kongmingFolio, baseUrl });
}
