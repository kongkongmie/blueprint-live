// 蓝图 Live 扩展入口（浏览器原生 ESM，零构建）。
// 只做装配：宿主适配 -> createLive -> 挂 window.BlueprintLive（版式包 / 预设桥使用）。界面由版式包接入（子任务 B）。
import { createSillyTavernHost } from './src/core/host-st.js';
import { createLive } from './src/core/live.js';
import { createUpdater } from './src/core/update-st.js';
import { buildLiveRecent } from './src/bridge/live-recent.js';
import { registerBuiltinApps } from './src/apps/builtin.js';
import { sameStoryChat } from './src/core/story-chat-key.js';
import { isGreetingRow } from './src/storage/floor-replay.js';
import { openMeetContact, sameMeetContact } from './src/ui/meet-navigation.js';
import { createShell } from './src/ui/shell.js';
import { mountInline, registerPacks } from './packs/index.js';

const VERSION = '0.3.65';
const MIN_TAVERN = '1.15.0'; // 1.13.5 真跑过：楼层里发出去收不到回信

// 楼层入口独立建档，不依赖主屏的清洗引导。锁屏时由 shell.navigate 保存解锁后的目标。
export function createFloorOpener({ api, host, shell }) {
    let serial = 0;
    let preparing;
    return async index => {
        const ticket = ++serial;
        const chatId = host.getChatId();
        const row = host.getChat()?.[index];
        if (!api.isEnabled() || !row || api.lifeMeet?.isDedicatedChat()) return;
        shell.enterStory?.();
        const swipe = row.swipe_id;
        const current = () => ticket === serial && api.isEnabled() && chatId === host.getChatId()
            && row === host.getChat()?.[index] && row.swipe_id === swipe;
        // 先清除前一张卡的页面和待解锁路由，避免展开时显示旧对话。
        shell.navigate('home', { initial: true });
        const status = api.floor.focus(index);
        if (!status.active || status.floorIndex !== index) {
            shell.open({ expanded: true });
            shell.toast(status.unsupportedGroup ? '同层手机暂不支持酒馆原生群聊' : '当前聊天没有可用的角色正文楼');
            return;
        }
        try {
            if (!status.contactId) {
                if (preparing?.chatId !== chatId) {
                    const task = { chatId, promise: api.ensureCurrentCardContact() };
                    preparing = task;
                    try { await task.promise; }
                    finally { if (preparing === task) preparing = null; }
                } else await preparing.promise;
            }
            if (!current()) return;
            const target = api.floor.status();
            if (!target.gated || !target.contactId || target.floorIndex !== status.floorIndex) {
                throw new Error('当前楼层或联系人已变化，请重新打开手机');
            }
            shell.open({ expanded: true });
            if (api.getContact(target.contactId)) shell.navigate('chat/' + target.contactId);
        } catch (error) {
            if (!current()) return;
            shell.open({ expanded: true });
            shell.toast(error.message || '未能打开同层手机');
        }
    };
}

export function createMeetOpener({ api, host, shell }) {
    let serial = 0;
    return async () => {
        const ticket = ++serial;
        const home = host.getHomeChatRef?.();
        const target = api.lifeMeet.dedicatedChat();
        const off = api.on('chat:switched', () => { serial++; });
        const current = () => ticket === serial && sameStoryChat(home, host.getHomeChatRef?.())
            && sameMeetContact(target, api.lifeMeet.dedicatedChat());
        try {
            await openMeetContact(api, shell, target, { current, beforeNavigate: () => { shell.enterStory(); shell.open({ expanded: true }); } });
        } finally { off(); }
    };
}

const isStoryRow = row => row && !row.is_user && !row.is_system && row.extra?.type !== 'narrator' && !isGreetingRow(row) && !row.is_hidden && !row.extra?.isHidden;

/** 桌面手机里「去剧情里的手机」要用：当前聊天有没有可用的同层楼。线下模式用的专属聊天不算。 */
export function createStoryDoor({ api, host, open }) {
    const latest = () => host.getChat?.()?.findLastIndex(isStoryRow) ?? -1;
    return {
        available() {
            if (!api.isEnabled()) return false;
            const home = host.getHomeChatRef?.();
            if (!home || home.isGroup || !(home.avatar || home.charName)) return false;
            if (api.lifeMeet?.isDedicatedChat()) return false;
            return latest() >= 0;
        },
        open: () => open(latest()),
    };
}

export { createCardSource } from './src/core/host-st.js';

export async function bootstrap(root = globalThis) {
    if (root.BlueprintLive?.dispose) await root.BlueprintLive.dispose(); // 重复加载先清旧实例
    const host = createSillyTavernHost({ getContext: () => root.SillyTavern.getContext(), win: root });
    await host.checkTavern(MIN_TAVERN);
    const opened = await host.save.open({ version: VERSION });
    if (opened.restored) console.warn('[蓝图Live] 最新存档读不出来，已用自动备份');
    const live = createLive({ host, version: VERSION, updates: createUpdater({ win: root, ctx: () => root.SillyTavern.getContext(), version: VERSION, base: import.meta.url }) });
    registerBuiltinApps(live.api.registerApp);
    registerPacks(live.api);
    const doc = root.document;
    let openFloor = () => {};
    const story = createStoryDoor({ api: live.api, host, open: index => openFloor(index) });
    const shell = createShell({ live, doc, win: root, baseUrl: import.meta.url, query: new URLSearchParams(root.location?.search ?? ''), story });
    if (opened.journalClash) shell.toast('上次离页前的改动有冲突，原稿会保存在自动备份里。');
    let seeds = null;
    // 蓝图主脑靠这几个事件刷新面板上的开关和按钮。
    const announce = name => doc?.dispatchEvent?.(new root.CustomEvent('bp:live-' + name));
    let disposeFloor;
    root.BlueprintLive = {
        version: VERSION,
        writesRecent: true, // 声明自己写 Live近况：蓝图扩展桥见到后不再写，Live 的 bridge 是唯一写入方
        api: live.api,
        live,
        shell,
        // 蓝图主脑扩展桥会调用的口（见其 liveApi()）：
        getState: () => ({ enabled: live.kernel.isEnabled() }),
        /** 主脑面板上的开关：打开就把手机亮出来。 */
        async setEnabled(on) {
            await live.api.setEnabled(!!on);
            if (on) shell.openDesktop(); else shell.unmount();
            return live.kernel.isEnabled();
        },
        /** 预设的奖杯柜来读的次数；它自己判断够不够数。 */
        trophies: () => live.api.feats.tally(),
        getRecent: opts => live.bridge.getRecent(opts),
        buildRecentFor: state => buildLiveRecent(state),
        async open() {
            if (!live.kernel.isEnabled()) await live.api.setEnabled(true);
            return shell.openDesktop();
        },
        async toggle() {
            if (!live.kernel.isEnabled()) {
                await live.api.setEnabled(true);
                return shell.openDesktop();
            }
            return shell.toggleDesktop();
        },
        setBlueprintSeeds(next) { seeds = next; shell.setHostSeeds(next); },
        getBlueprintSeeds: () => seeds,
        registerApp: live.api.registerApp, registerWidget: live.api.registerWidget, registerLayoutPack: live.api.registerLayoutPack, registerSticker: live.api.registerSticker,
        dispose: async () => { announce('gone'); disposeFloor?.(); shell.unmount(); root.__bpLivePanelOff?.(); await live.dispose(); delete root.BlueprintLive; },
    };
    await live.start();
    if (doc) { // Node 测试里没有 document：只有内核，没有界面
        live.api.on('enabled:changed', () => announce('state'));
        live.api.on('enabled:changed', ({ enabled }) => { if (enabled && !shell.isMounted()) shell.mount({ expanded: false }); });
        if (live.kernel.isEnabled()) {
            shell.mount({ expanded: false });
            if (root.location?.search.includes('open=1')) {
                shell.openDesktop();
                const screen = new URLSearchParams(root.location.search).get('screen');
                if (screen) shell.navigate(screen);
            }
        }
        mountPanel(root, doc, live, shell);
        openFloor = createFloorOpener({ api: live.api, host, shell });
        disposeFloor = mountInline({ doc, api: live.api, theme: () => shell.root, openPhone: openFloor, openMeet: createMeetOpener({ api: live.api, host, shell }) });
        announce('ready');
    }
    return root.BlueprintLive;
}

if (globalThis.SillyTavern?.getContext) bootstrap().catch(error => {
    console.error('[蓝图Live] 启动失败', error);
    showStartError(globalThis, error);
});

/** 没启动起来时在扩展面板里说清楚，不让人对着空白猜。存档没有动过。 */
function showStartError(root, error) {
    const doc = root.document, host = doc?.querySelector('#extensions_settings2') ?? doc?.querySelector('#extensions_settings');
    if (!host) return;
    doc.querySelector('#bp_live_failed')?.remove();
    const box = doc.createElement('div');
    box.id = 'bp_live_failed';
    const text = doc.createElement('p');
    text.textContent = `蓝图 Live ${VERSION} 没能启动：${error?.message ?? error}。存档没有动过，可以再试一次；还不行就把这句话发给作者。`;
    const retry = doc.createElement('button');
    retry.type = 'button';
    retry.className = 'menu_button';
    retry.textContent = '再试一次';
    retry.addEventListener('click', () => { box.remove(); bootstrap(root).catch(next => showStartError(root, next)); });
    box.append(text, retry);
    host.append(box);
}

/** 酒馆扩展面板独立提供总开关、打开入口与忘记密码恢复。 */
export function mountPanel(root, doc, live, shell) {
    const host = doc.querySelector('#extensions_settings2') ?? doc.querySelector('#extensions_settings');
    if (!host || doc.getElementById('bp_live_panel')) return;
    const box = doc.createElement('div');
    box.id = 'bp_live_panel';
    box.className = 'extension_container';
    box.innerHTML = '<div class="inline-drawer"><div class="inline-drawer-toggle inline-drawer-header"><b>蓝图 Live</b><div class="inline-drawer-icon fa-solid fa-circle-chevron-down down"></div></div>'
        + '<div class="inline-drawer-content"><label class="checkbox_label"><input type="checkbox" id="bp_live_enabled"><span>启用蓝图 Live（默认关闭；关闭时不发请求、不注入正文）</span></label>'
        + '<div class="flex-container"><input type="button" id="bp_live_open" class="menu_button" value="打开手机"><input type="button" id="bp_live_prompts" class="menu_button" value="提示词后台"></div>'
        + '<div id="bp_live_recovery" hidden><button type="button" id="bp_live_reset" class="menu_button">清除小手机密码</button>'
        + '<div id="bp_live_reset_confirmation" hidden><p>确定清除小手机密码？聊天和其他数据会保留。</p>'
        + '<button type="button" id="bp_live_reset_cancel" class="menu_button">取消</button> <button type="button" id="bp_live_reset_confirm" class="menu_button">确认清除</button></div></div>'
        + '<p id="bp_live_reset_result" role="status"></p></div></div>';
    host.appendChild(box);
    const toggle = box.querySelector('#bp_live_enabled');
    toggle.checked = live.kernel.isEnabled();
    const offState = live.api.on('enabled:changed', ({ enabled }) => { toggle.checked = enabled; });
    toggle.addEventListener('change', async () => {
        await live.api.setEnabled(toggle.checked);
        if (toggle.checked) shell.openDesktop(); else shell.unmount();
    });
    box.querySelector('#bp_live_open').addEventListener('click', async () => {
        if (!live.kernel.isEnabled()) {
            await live.api.setEnabled(true);
            toggle.checked = true;
        }
        shell.openDesktop();
    });
    const promptButton = box.querySelector('#bp_live_prompts');
    const syncDeveloper = () => { const on = live.api.getSettings().developerMode === true; promptButton.hidden = !on; promptButton.style.display = on ? '' : 'none'; };
    syncDeveloper();
    const offDeveloper = live.api.on('storage:saved', syncDeveloper);
    promptButton.addEventListener('click', () => shell.openPrompts());
    const privacy = live.api.privacyLock;
    const recovery = box.querySelector('#bp_live_recovery');
    const reset = box.querySelector('#bp_live_reset');
    const confirmation = box.querySelector('#bp_live_reset_confirmation');
    const confirm = box.querySelector('#bp_live_reset_confirm');
    const result = box.querySelector('#bp_live_reset_result');
    const off = privacy.onChange(({ hasPasscode }) => { recovery.hidden = !hasPasscode; });
    recovery.hidden = !privacy.status().hasPasscode;
    reset.addEventListener('click', () => {
        result.textContent = '';
        confirmation.hidden = false;
        confirmation.querySelector('#bp_live_reset_cancel').focus();
    });
    confirmation.querySelector('#bp_live_reset_cancel').addEventListener('click', () => {
        confirmation.hidden = true;
        reset.focus();
    });
    confirm.addEventListener('click', async () => {
        if (confirmation.hidden || recovery.hidden || confirm.disabled) return;
        confirm.disabled = true;
        try {
            await privacy.resetForgottenPasscode();
            confirmation.hidden = true;
            result.textContent = '已清除小手机密码。';
        } catch {
            result.textContent = '密码清除失败，请重试。';
        } finally {
            confirm.disabled = false;
        }
    });
    root.__bpLivePanelOff = () => { off(); offState(); offDeveloper(); box.remove(); };
}
