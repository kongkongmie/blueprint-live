import { activeMeetRow, resumeActiveMeet } from './active-meet.js';
// 空明手札 · 主屏：底下是星环或壁纸，上面是能左右翻的几页，每行四格；每页放什么由用户自己摆（home-edit.js）。
import { homeBackdrop, mountHome, openGallery } from './backgrounds.js';
import { storyPending } from '../../../src/apps/life-view.js';
import { STATUS_TEXT } from '../../../src/apps/chat-controller.js';
import { buildToday } from '../../../src/apps/today-view.js';
import { buildWeatherView } from '../../../src/apps/weather-view.js';
import { btn, esc, go, icon, modeButton } from '../parts.js';
import { SHORTCUTS, packDefaultCells } from '../home-pages.js';
import { editHome, editing, fillItem, startEdit } from './home-edit.js';
import { badge, calendarDay, drawItem, pageDots, weatherBody } from './home-items.js';
import { openDaily, startDaily, watchDaily } from './daily.js';
import { morningRow } from './morning.js';
import { openPeek } from './peek.js';
import { askRoutine, lineNote } from './line-check.js';
import { openStoryImportSheet, storyImportNote } from './story-import.js';
import { openCardCleanSheet, openProfileDeckSheet } from './profile-deck.js';
import { USER_STATUS_PRESETS, dock, formatClockDisplay, offNote, openBrain, pickContact, showError, unreadOf, wire } from './shared.js';

const seen = new WeakMap(); // 每部手机停在第几页、帮我选挑中了什么；重画时不跳回第一页
export const homeMemory = data => { if (!seen.has(data)) seen.set(data, { page: 0, picked: new Map() }); return seen.get(data); };

const PHONES = {
    story: ['剧情里的手机', '这部手机跟着正文走：时间是剧情里的时间，你们聊的会写进故事。'],
    life: ['我的手机', '这部手机是你自己的：TA 和你过现实里的日子，跟正文互不影响。'],
};

import { cardPeopleHint, pickWorldCardPeople } from './world-card-people.js';

export function home(el, ctx) {
    const { data, ui } = ctx;
    const settings = data.getSettings();
    const world = data.getWorldState();
    const memory = homeMemory(data);
    const clockState = ui.clockState?.() ?? data.getClockState?.();
    const t = formatClockDisplay(clockState, ui.storyNow());
    const contacts = data.getContacts().filter(c => c.kind !== 'group' && !c.isBrain);
    const first = contacts.find(c => data.isContactInCurrentChat?.(c.id)) ?? contacts[0];
    const modeChosen = !!(world.modeChosen || world.worldMode !== 'story_attached' || world.routineEnabled || settings.realtime?.wizardSeen);
    const inLife = data.context?.get().type === 'life';
    const edit = editing(data);

    let wxView = buildWeatherView(data, { contactId: first?.id ?? null });
    const anniversaries = clockState?.upcomingAnniversaries ?? [];
    const userStatus = world.user?.status || '';
    const statusBar = `<button type="button" class="lv-btn lv-userstatus" data-act="edit-status" aria-label="编辑我的状态"><span>${esc(userStatus || '写一句此刻在做什么')}</span>${icon('edit', 14)}</button>`;

    const wizardBanner = !inLife && data.capabilities?.floor !== false && ctx.isEnabled() && !modeChosen
        ? `<div class="lv-wizard-banner"><div><b>初次启用</b><small>选一下时间怎么走、TA 会不会主动找你</small></div><div class="lv-options">${go('wizard', '去向导', 'lv-smallprimary')}${btn('skip-wizard', '保持默认', 'lv-paperbtn')}</div></div>`
        : '';

    // 去另一边：人生里只在当前聊天有同层楼时给，同层里总能回自己的手机。
    const here = inLife ? 'life' : 'story', there = inLife ? 'story' : 'life';
    const other = !ctx.isEnabled() || !ui.life || (inLife && !ui.life.storyAvailable()) ? ''
        : btn('switch-phone', `去${PHONES[there][0]} ${icon('right', 13)}`, 'lv-otherphone');

    // 剧情开局没整理完时的入口，只放在这段人生的主屏。
    const lifeId = inLife ? data.context.get().lifeId : null;
    const pending = lifeId && data.lives ? storyPending(data, lifeId) : null;
    const resume = pending ? go('start/clean', `${pending.phase === 'running' ? '正在整理剧情…' : '继续整理剧情'}${icon('right', 13)}`, 'lv-story-resume') : '';
    if (pending) ctx.on?.('lifeStory:clean', state => { if (state.lifeId === lifeId) ui.refresh(); });

    const prompt = ctx.isEnabled() && data.shouldPromptCardClean?.();
    // 世界卡没整理前加不了好友，说清楚；这时也先不问主动联系。
    const worldFirst = prompt?.canClean && prompt.kind === 'world' && prompt.requiresClean && !prompt.cleanFailed && !prompt.missing?.length;
    const cleanBanner = worldFirst ? `<div class="lv-homeask"><span><b>先整理这张世界卡</b><small>整理完就能挑里面的人加好友。</small></span>${btn('clean-pick', '去整理', 'lv-smallprimary')}</div>`
        : prompt?.canClean ? `<div class="lv-note">${btn('clean-pick', prompt.cleanFailed || prompt.missing?.length ? '重新整理' : '整理设定卡', 'lv-link')}</div>` : '';
    const notes = `${offNote(ctx)}${lineNote(ctx)}${worldFirst ? '' : askRoutine(ctx)}${data.capabilities?.storyInjection === false ? '' : storyImportNote(ctx)}${wizardBanner}${ctx.isEnabled() ? cardPeopleHint(data) : ''}${cleanBanner}${resume}`;

    const shortcuts = {
        peek: () => pickContact(ctx, '看谁的手机？', async id => {
            if (id === 'brain' && data.context?.get()?.lifeId !== 'brain') await openBrain(ctx, 'home');
            if (id !== 'brain' || data.context?.get()?.lifeId === 'brain') openPeek(ctx, id);
        }, { brain: true }),
        meet: () => pickContact(ctx, '这段故事和谁有关？', id => ui.navigate(`chat/${id}/pages`)),
        brain: () => openBrain(ctx, 'home'),
        morning: () => ui.navigate('morning'),
    };
    const env = {
        data, first, wx: wxView, inLife, picked: memory.picked,
        apps: new Map(ui.apps().filter(a => !a.hideFromHome && !a.disabled && (inLife || !a.lifeOnly)).map(a => [a.id, a])),
        widgets: ui.widgets?.() ?? [],
        can: ref => (inLife || !SHORTCUTS[ref].life) && !!{ peek: data.peek, meet: data.lifeMeet, brain: data.brain, morning: data.morning }[ref],
        status: first ? STATUS_TEXT[first.presence] ?? '在线' : '',
        today: buildToday(data, { anniversaries, inLife }),
        anniversary: anniversaries[0],
        day: calendarDay(t.date),
    };
    const layout = env.layout = edit?.layout ?? ui.homeLayout.get();
    if (!edit) startDaily(ctx, layout);
    const cell = (item, drawn = drawItem(env, item), position = '') => drawn ? `<div class="lv-cell" data-kind="${item.kind}" data-item="${item.id}" ${drawn.bare ? 'data-bare' : ''} style="--w:${drawn.w};--h:${drawn.h}${position}">${drawn.html}</div>` : '';
    let editLayout = layout;
    const dateLine = [t.date !== t.clock && t.date, t.weekday].filter(Boolean).join(' ');
    const header = `<header class="lv-home-date"><h1>${t.clock ? `<b class="lv-homeclock">${esc(t.clock)}</b>` : ''}<time>${esc(dateLine || '手札')}${t.festival ? ` · ${esc(t.festival)}` : ''}</time></h1>${ctx.isEnabled() ? btn('edit-home', icon('apps'), 'lv-iconbtn', '整理主屏') : ''}${modeButton(ctx.theme.mode)}</header><div class="lv-homeline">${statusBar}${other}</div>${activeMeetRow(ctx)}${morningRow(ctx)}${notes}`;

    if (edit) editHome(el, ctx, { env, memory, backdrop: homeBackdrop(ctx) });
    else {
        const pageMarkup = (html, i) => `<section class="lv-homepage" aria-label="第 ${i + 1} 页">${i ? '' : header}<div class="lv-homegrid">${html}</div></section>`;
        const screenMarkup = pages => `${homeBackdrop(ctx)}<div class="lv-home"${layout.automatic ? ' data-automatic' : ''}><div class="lv-homepages" tabindex="0" aria-label="主屏，可以左右翻">${pages.map(pageMarkup).join('')}</div>${pageDots(pages.length, memory.page)}</div>${dock('home', unreadOf(ctx))}`;
        if (layout.automatic) {
            // 先测第一屏实际剩余高度（向导、提示、日期都可能变化），再铺满整行。
            el.innerHTML = screenMarkup(['']);
            const items = layout.pages.flat(), visible = items.map(item => ({ item, drawn: drawItem(env, item) })).filter(c => c.drawn);
            const pages = packDefaultCells(visible, ...pageCapacity(el));
            const shown = new Set(visible.map(c => c.item.id));
            const draftPages = pages.map(page => page.map(c => c.item));
            draftPages.at(-1).push(...items.filter(item => !shown.has(item.id)));
            editLayout = { ...layout, pages: draftPages };
            const contents = pages.map(page => page.map(({ item, drawn, x, y }) => cell(item, drawn, `;grid-column:${x + 1}/span ${drawn.w};grid-row:${y + 1}/span ${drawn.h}`)).join(''));
            memory.page = Math.min(memory.page, contents.length - 1);
            const pager = el.querySelector('.lv-homepages'), dots = el.querySelector('.lv-homedots');
            if (pager && dots && el.ownerDocument?.defaultView) {
                pager.innerHTML = contents.map(pageMarkup).join('');
                dots.outerHTML = pageDots(contents.length, memory.page);
            } else el.innerHTML = screenMarkup(contents);
        } else {
            const pages = layout.pages.map(items => items.map(item => cell(item)).join('')).filter((html, i) => !i || html);
            memory.page = Math.min(memory.page, pages.length - 1);
            el.innerHTML = screenMarkup(pages);
        }
    }
    mountHome(el, ctx);
    const pager = el.querySelector('.lv-homepages');
    const flip = wirePager(el, pager, memory, edit ? null : () => { if (ctx.isEnabled()) { startEdit(ctx, editLayout); ui.refresh(); } });
    if (edit) return;
    watchDaily(el, ctx, env);
    if (ctx.isEnabled()) data.updates?.check().then(() => {
        const next = data.updates.tell();
        if (next) ui.toast(`蓝图 Live 有新版 ${next}，去「设置」里更新`);
    });

    for (const slot of el.querySelectorAll('[data-ext]')) {
        try { env.widgets.find(w => w.id === slot.dataset.ext).render(slot, ctx); } catch { slot.textContent = '这个小组件打不开了'; }
    }
    if (data.feed) ui.onLeave(data.feed.onChange(() => {
        for (const app of ['moments', 'weibo']) {
            const slot = el.querySelector(`.lv-app[data-act="go:${app}"] span`);
            if (!slot) continue;
            slot.querySelector('.lv-feed-dot')?.remove();
            slot.insertAdjacentHTML('beforeend', badge(data, app));
        }
    }));

    const openStatusSheet = () => {
        const presets = settings.realtime?.statusPresets?.length ? settings.realtime.statusPresets : USER_STATUS_PRESETS;
        ui.sheet(`<h2>我的此刻状态</h2><p class="lv-note">TA 找你、回你的时候会参考这个状态。</p><div class="lv-options">${presets.map(p => btn(`pick-status:${p}`, esc(p), p === userStatus ? 'lv-choice lv-selected' : 'lv-choice')).join('')}</div><form class="lv-inlineform" data-form="userstatus"><input name="status" maxlength="60" aria-label="自定义我的状态" value="${esc(userStatus)}" placeholder="写一句现在在忙什么…"><button class="lv-primary">保存</button></form><div class="lv-sheetactions">${btn('clear-status', '清空状态', 'lv-paperbtn')}${btn('close', '取消')}</div>`, {
            ariaLabel: '编辑我的状态',
            wire: (s, close) => wire(s, {
                'pick-status': async val => { try { await data.setUserStatus(val); ui.toast(`状态已设为「${val}」`); close(); ui.refresh(); } catch (e) { showError(ctx, e); } },
                'clear-status': async () => { try { await data.setUserStatus(''); ui.toast('已清空我的状态'); close(); ui.refresh(); } catch (e) { showError(ctx, e); } },
            }, {
                submit: async e => {
                    try {
                        const val = e.target.elements.status.value;
                        await data.setUserStatus(val);
                        ui.toast(val.trim() ? '我的状态已更新' : '已清空我的状态');
                        close();
                        ui.refresh();
                    } catch (err) { showError(ctx, err); }
                },
            }),
        });
    };

    const crossOver = () => (inLife ? ui.life.goStory() : ui.life.goLife());
    wire(el, {
        'resume-meet': () => resumeActiveMeet(ctx),
        storyimport: () => openStoryImportSheet(ctx, { onChanged: () => ui.refresh() }),
        page: i => flip(Number(i)),
        'edit-home': () => { startEdit(ctx, editLayout); ui.refresh(); },
        do: ref => shortcuts[ref]?.(),
        daily: kind => openDaily(ctx, kind),
        fill: id => fillItem(ctx, id),
        pick: (id, button) => {
            const { options } = layout.pages.flat().find(item => item.id === id);
            const rest = options.length > 1 ? options.filter(o => o !== memory.picked.get(id)) : options;
            const got = rest[Math.floor(Math.random() * rest.length)];
            memory.picked.set(id, got);
            button.innerHTML = `<small>就这个</small><b>${esc(got)}</b>`;
        },
        // 头一回换手机时说清两部的区别，之后直接过去。
        'switch-phone': () => {
            if (settings.realtime?.phonesTold) return crossOver();
            ui.sheet(`<h2>你有两部手机</h2><dl class="lv-twophones">${[here, there].map(key => `<div data-phone="${key}"><dt>${PHONES[key][0]}${key === here ? '<small>现在这部</small>' : ''}</dt><dd>${PHONES[key][1]}</dd></div>`).join('')}</dl>
                <p class="lv-note">看小手机顶部区分：剧情同层手机，顶栏整条上色，标明第几楼。</p>
                <div class="lv-sheetactions">${btn('close', '先不去', 'lv-paperbtn')}${btn('cross', '知道了，过去', 'lv-primary')}</div>`, {
                ariaLabel: '两部手机', wire: (sheet, close) => wire(sheet, { cross: async () => {
                    close();
                    await data.updateSettings({ realtime: { phonesTold: true } }).catch(() => {});
                    crossOver();
                } }),
            });
        },
        'ask-routine': async answer => {
            try {
                await data.updateChatWorld({ routineEnabled: answer === 'yes', modeChosen: true });
                ui.toast(answer !== 'yes' ? '好，等你先开口。想改去「设置」' : data.getTransportStatus().backgroundAllowed ? '好，TA 想起你就会来找你' : '记下了，接好后台模型 TA 就会来');
                ui.refresh();
            } catch (error) { showError(ctx, error); }
        },
        'pick-card-people': () => pickWorldCardPeople(ctx, ui.refresh, { quick: true }),
        'clean-pick': async (_value, button) => {
            button.disabled = true;
            try {
                const contact = prompt.needsContact ? await data.ensureCurrentCardContact?.() : null;
                const id = contact?.id ?? prompt.contactId;
                if (!id) return;
                ui.refresh();
                openCardCleanSheet(ctx, id, { firstRun: prompt.shouldPrompt, onDone: () => {
                    ui.refresh();
                    openProfileDeckSheet(ctx, id);
                } });
            } catch (e) { showError(ctx, e); }
            finally { button.disabled = false; }
        },
        'edit-status': openStatusSheet,
        wallpaper: () => openGallery(ctx, 'home'),
        'skip-wizard': async () => {
            try {
                await data.updateChatWorld({ modeChosen: true });
                await data.updateSettings({ realtime: { wizardSeen: true } });
                ui.toast('已沿用默认设置，可随时在设置里调整');
                ui.refresh();
            } catch (e) { showError(ctx, e); }
        },
    });

    // 异步刷新天气小组件（仅在开启、非平行且设置了城市时）
    let active = true;
    ui.onLeave(() => { active = false; });
    const wxSlot = el.querySelector('[data-kind=weather]');
    if (wxSlot && ctx.isEnabled() && typeof data.getWeather === 'function') {
        data.getWeather({ contactId: first?.id ?? null }).then(res => {
            if (!active || !res) return;
            wxView = buildWeatherView(data, { contactId: first?.id ?? null, weatherResult: res });
            wxSlot.innerHTML = weatherBody(wxView, wxSlot.style?.getPropertyValue?.('--w') === '2');
        }).catch(() => {});
    }
}

/** 网格一行的真实高度和间距。短屏至少保留「今天」+一整排入口，可向下滚。 */
function pageCapacity(el) {
    const page = el.querySelector('.lv-homepage'), grid = page?.querySelector?.('.lv-homegrid'), win = el.ownerDocument?.defaultView;
    if (!grid || !win?.getComputedStyle || !page.clientHeight) return [4, 6];
    const p = win.getComputedStyle(page), g = win.getComputedStyle(grid);
    const row = parseFloat(g.gridAutoRows), gap = parseFloat(g.rowGap) || 0;
    if (!row) return [4, 6];
    const box = page.getBoundingClientRect(), scale = box.height / page.offsetHeight || 1;
    const bottom = parseFloat(p.paddingBottom) || 0, top = parseFloat(p.paddingTop) || 0;
    const fit = h => Math.max(3, Math.min(8, Math.floor((h + gap) / (row + gap))));
    return [fit((box.bottom - grid.getBoundingClientRect().top) / scale - bottom), fit(page.clientHeight - top - bottom)];
}

/** 翻页：手指靠浏览器自带的滚动；鼠标能拖，也能点下面的圆点。长按空处或图标进整理。返回翻到第几页的函数。 */
function wirePager(el, pager, memory, onHold) {
    if (!pager?.addEventListener) return () => {};
    const win = el.ownerDocument.defaultView;
    const width = () => pager.clientWidth || 1;
    const flip = (page, smooth = true) => pager.scrollTo({ left: page * width(), behavior: smooth ? 'smooth' : 'instant' });
    flip(memory.page, false);
    pager.addEventListener('scroll', () => {
        const page = Math.round(pager.scrollLeft / width());
        if (page === memory.page || !pager.isConnected) return;
        memory.page = page;
        el.querySelectorAll('.lv-homedots button').forEach((b, i) => b.setAttribute('aria-current', String(i === page)));
    }, { passive: true });
    pager.addEventListener('keydown', e => {
        if (e.target !== pager || !['ArrowLeft', 'ArrowRight'].includes(e.key)) return;
        e.preventDefault();
        flip(memory.page + (e.key === 'ArrowRight' ? 1 : -1));
    });
    if (!onHold) return flip;
    let from = null, hold = 0, dragged = false;
    const drop = () => {
        win.clearTimeout(hold);
        if (from && dragged) {
            const moved = pager.scrollLeft - from.left;
            pager.style.scrollSnapType = '';
            flip(from.page + (Math.abs(moved) > width() * .15 ? Math.sign(moved) : 0));
        }
        from = null;
    };
    pager.addEventListener('pointerdown', e => {
        if (e.button || e.target.closest('input,textarea,select')) return;
        dragged = false;
        from = { x: e.clientX, y: e.clientY, left: pager.scrollLeft, page: memory.page, mouse: e.pointerType === 'mouse' };
        hold = win.setTimeout(() => { if (from && !dragged && pager.isConnected) { from = null; onHold(); } }, 600);
    });
    pager.addEventListener('pointermove', e => {
        if (!from) return;
        if (Math.hypot(e.clientX - from.x, e.clientY - from.y) > 8) win.clearTimeout(hold);
        if (!from.mouse || (!dragged && Math.abs(e.clientX - from.x) < 8)) return;
        dragged = true;
        pager.style.scrollSnapType = 'none';
        pager.scrollLeft = from.left - (e.clientX - from.x);
    });
    for (const name of ['pointerup', 'pointercancel', 'pointerleave']) pager.addEventListener(name, drop);
    pager.addEventListener('click', e => { if (dragged) { e.preventDefault(); e.stopPropagation(); dragged = false; } }, true);
    pager.addEventListener('dragstart', e => e.preventDefault());
    return flip;
}
