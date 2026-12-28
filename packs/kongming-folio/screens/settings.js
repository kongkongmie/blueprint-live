import { plazaSettings } from './plaza/access.js';
// 空明手札 · 设置：第一层只有常用五项，其余收进「高级」，每类一页（settings-model / settings-feed / settings-more）。
import { buildSettingsView } from '../../../src/apps/settings-view.js';
import { feedLabel } from '../../../src/apps/feed-view.js';
import { isApiDetour } from '../../../src/apps/life-view.js';
import { btn, esc, go, heading, icon } from '../parts.js';
import { linesScreen } from './lines/index.js';
import { fillDrawStatus, linesBlock } from './lines/status.js';
import { feedSettings } from './settings-feed.js';
import { apiDetour, modelSettings } from './settings-model.js';
import { moreSettings } from './settings-more.js';
import { saveSettings } from './settings-save.js';
import { developerSettings } from './settings-developer.js';
import { soundSettings } from './settings-sound.js';
import { intro, showError, sw, wire } from './shared.js';

const ADVANCED = ['plaza', 'save', 'usage', 'me', 'time', 'chat', 'model', 'images', 'stickers', 'trouble', 'developer'];
const choice = (act, rows, current) => `<div class="lv-setpick" role="group">${rows.map(([key, title, note]) => btn(`${act}:${key}`, `<b>${title}</b><small>${note}</small>`, current === key ? 'lv-selected' : '').replace('<button ', `<button aria-pressed="${current === key}" `)).join('')}</div>`;

export function settings(el, ctx, route) {
    const { data, ui } = ctx, local = !!data.capabilities?.localTools;
    const path = route?.path ?? ui.route?.path ?? 'settings';
    if (isApiDetour(path)) return apiDetour(el, ctx, path);
    const [, sub = '', focus = ''] = path.split('/');
    // 「识图」的旧地址直接落到接口页的识图那一段。
    if (sub === 'lines' || sub === 'vision') return linesScreen(el, ctx, sub === 'vision' ? 'vision' : focus);
    const page = sub;
    const v = buildSettingsView(data);
    function refreshInPlace() {
        const scroll = el.querySelector('.lv-folio').scrollTop;
        ui.refresh();
        el.querySelector('.lv-folio').scrollTop = scroll;
    }
    // 设置写入后还会收到 storage:saved，二次刷新也要保留当前档位的位置。
    ui.onRefresh?.(() => { if (ui.canShowSheet()) refreshInPlace(); });
    async function saveSection(patch) {
        try {
            await data.updateSettings(patch);
            if (ui.route.id === 'settings') refreshInPlace();
        } catch (e) { showError(ctx, e); }
    }
    const env = { ctx, v, local, el, saveSection, refreshInPlace };
    const model = modelSettings(env), sound = soundSettings(env), parts = [model, plazaSettings(env), sound, feedSettings(env), moreSettings(env), saveSettings(env), developerSettings(env)];
    const pages = Object.assign({}, ...parts.map(part => part.pages));

    // ———— 第一层
    const { life } = v, attached = v.worldMode === 'story_attached';
    const some = life && life.active > 0 && life.active < life.total;
    const routineNote = attached ? '现在跟着剧情走，TA 只在剧情里出现' : some ? `${life.total} 位里有 ${life.active} 位会主动，点一下全部打开`
        : v.worldState.routineEnabled ? `TA 想起你就会来${life ? '，新加的人也一样' : ''}` : 'TA 只在你开口后回你';
    function first() {
        const fresh = v.enabled && data.updates?.state().newer;
        return `${intro('手机偏好', '设置')}${fresh ? `<section class="lv-setblock"><h3>有新版 ${esc(fresh)}</h3><p class="lv-note">更新完会刷新酒馆页面，聊天和设置都在。</p>${btn('update-run', '更新', 'lv-primary')}</section>` : ''}${sw('toggle-enabled', '蓝图 Live', v.enabled ? '开着' : '关着 · 不收发消息，不请求模型，也不写进正文；存过的都还能看', v.enabled)}
            ${linesBlock(data)}
            <section class="lv-setblock"><h3>TA 主动找我</h3>${sw('toggle-routine', '让 TA 主动来找我', routineNote, !attached && !!v.worldState.routineEnabled, attached)}
                ${attached ? go('settings/time', '改时间怎么走', 'lv-link') : ''}
                <label class="lv-field">每天最多用几次额度 <output data-budget>${v.budget.limit} 次（今天用了 ${v.budget.used} 次）</output><input type="range" min="0" max="30" value="${v.budget.limit}" name="budget" data-setting></label>
                ${v.worldState.routineEnabled && !v.transport.backgroundAllowed ? '<p class="lv-warning">还没接好模型，TA 暂时来不了。</p>' : v.budget.remaining <= 0 ? '<p class="lv-note">今天的次数用完了，你找 TA 聊天不受影响。</p>' : ''}</section>
            <section class="lv-setblock"><h3>回信快慢</h3>${choice('cadence', [['realistic', '像真人', '在忙、睡着时晚点回'], ['instant', '马上回', '什么时候都立刻回']], v.rules.replyCadence)}
                ${sw('toggle-queue', '攒几句一起发', v.rules.sendMode === 'queue' ? '回车先攒着，点发送才一起发出去' : '现在按回车就发出去', v.rules.sendMode === 'queue')}</section>
            <section class="lv-setblock"><h3>动态</h3>${sw('toggle-feed', `TA 会发${feedLabel(data, 'moments')}和${feedLabel(data, 'weibo')}`, '跟着聊天一起更新', data.getSettings().feed.enabled)}${go('settings/feed', '频率、小号和路人', 'lv-link')}</section>
            ${sound.row()}
            <section class="lv-setblock"><h3>外观</h3>${go('diy', `<span><b>配色、字体、壁纸</b><small>主屏上长按空白处，可以自己摆图标</small></span>${icon('right', 16)}`, 'lv-setlink')}</section>
            ${data.privacyLock ? `<section class="lv-setblock"><h3>锁屏</h3>${go('settings/lock', `<span><b>锁屏密码</b><small>${data.privacyLock.status().hasPasscode ? '开着 · 点进去可以取消' : '没有设，打开就能用'}</small></span>${icon('right', 16)}`, 'lv-setlink')}</section>` : ''}
            ${go('settings/advanced', `<span><b>高级</b><small>备份、用量、记忆、排障及开发者模式</small></span>${icon('right', 16)}`, 'lv-setlink')}
            ${v.pendingSave ? '<p class="lv-warning">有一次保存没成功，改动还在内存里。请重试或重新打开聊天。</p>' : ''}`;
    }
    const advanced = () => ADVANCED.filter(key => pages[key]).map(key => go('settings/' + key, `<span><b>${pages[key].title}</b><small>${pages[key].note}</small></span>${icon('right', 16)}`, 'lv-setlink')).join('');
    const shown = page === 'advanced' ? { title: '高级', html: advanced } : pages[page];
    const back = !shown ? undefined : ADVANCED.includes(page) && !(page === 'images' || page === 'trouble') ? 'settings/advanced' : 'settings';
    el.innerHTML = `${heading({ ...(back && { back }), title: shown?.title ?? '设置', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll lv-settings">${shown ? shown.html() : first()}</div>`;

    const confirmOff = () => {
        if (v.hasUnorganized) {
            ui.sheet(`<h2>关闭前整理消息？</h2><p class="lv-note">检测到有尚未整理成小结的新对话，建议先整理好再关闭。</p>${!v.transport.backgroundAllowed ? '<p class="lv-warning">还没接好后台模型，没法整理，会直接跳过。</p>' : ''}<div class="lv-sheetactions">${btn('close', '先不关')}${btn('off-direct', '直接关闭', 'lv-paperbtn')}${btn('off-consolidate', '先整理再关闭', 'lv-primary')}</div>`, {
                ariaLabel: '关闭确认',
                wire: s => wire(s, {
                    'off-direct': async () => { await data.setEnabled(false, { consolidate: false }); ui.closeSheet(); ui.refresh(); },
                    'off-consolidate': async () => { await data.setEnabled(false, { consolidate: true }); ui.closeSheet(); ui.toast('已整理并关闭'); ui.refresh(); },
                }),
            });
            return;
        }
        ui.sheet(`<h2>关闭蓝图 Live？</h2><p class="lv-note">关闭后不再收发消息，不再给正文写近况，也不发任何请求。已存的手机纪事仍可查看。</p><div class="lv-sheetactions">${btn('close', '先不关')}${btn('offok', '关闭', 'lv-primary')}</div>`, {
            ariaLabel: '关闭确认',
            wire: s => wire(s, { offok: async () => { await data.setEnabled(false); ui.closeSheet(); ui.refresh(); } }),
        });
    };

    const inputs = Object.assign({ budget: (value, put) => put('[data-budget]', `${value} 次（今天用了 ${v.budget.used} 次）`) }, ...parts.map(part => part.input));
    const changes = Object.assign({ budget: value => data.updateSettings({ rules: { dailyBackgroundBudget: Number(value) } }) }, ...parts.map(part => part.change));
    const forms = Object.assign({}, ...parts.map(part => part.submit));
    wire(el, {
        ...Object.assign({}, ...parts.map(part => part.handlers)),
        'toggle-enabled': async () => { if (v.enabled) confirmOff(); else { await data.setEnabled(true); ui.refresh(); } },
        'toggle-routine': async () => {
            try { await data.updateChatWorld({ routineEnabled: !v.worldState.routineEnabled, modeChosen: true }); ui.refresh(); }
            catch (e) { showError(ctx, e); }
        },
        cadence: replyCadence => saveSection({ rules: { replyCadence } }),
        'toggle-queue': () => saveSection({ rules: { sendMode: v.rules.sendMode === 'queue' ? 'now' : 'queue' } }),
    }, {
        input: e => inputs[e.target.name]?.(e.target.value, (selector, text) => { const out = el.querySelector(selector); if (out) out.textContent = text; }),
        change: async e => {
            try {
                if (e.target?.matches?.('[data-privacy-idle]')) return void await data.privacyLock.updatePreferences({ idleMinutes: Number(e.target.value) });
                if (!Object.hasOwn(changes, e.target.name)) return;
                await changes[e.target.name](e.target.value);
                if (e.target.type === 'file') return; // 弹层刚打开，别把它刷掉
                if (ui.route?.id === 'settings' || !ui.route) refreshInPlace();
            } catch (err) { showError(ctx, err); }
        },
        submit: async e => {
            try { await forms[e.target.dataset.form]?.(e.target.elements); }
            catch (err) { showError(ctx, err); }
        },
    });
    fillDrawStatus(el, data);
}
