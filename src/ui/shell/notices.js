export function createNotices({ api, privacy, hostWin, state }) {
    function toast(text) {
        const el = state.slots?.toastEl;
        if (!el) return;
        el.textContent = privacy.isLocked() ? '蓝图 Live 有新提醒' : text;
        el.classList.add('lv-show');
        hostWin.clearTimeout(state.toastTimer);
        state.toastTimer = hostWin.setTimeout(() => { el.classList.remove('lv-show'); if (text === featLine) featLine = ''; showFeats(); }, 2600);
    }
    // 拿到成就只在底部说一行；别的提示先说完，锁着、收着、线下模式中先攒着。
    let featLine = '';
    function showFeats() {
        if (!state.root || !state.slots?.toastEl || state.root.dataset.collapsed === 'yes' || privacy.isLocked() || state.route.id === 'meet' || state.route.path?.includes('/pages')) return;
        if (!featLine) {
            const { names = [], old } = api.feats?.takeNews() ?? {};
            if (!names.length) return;
            featLine = old ? `补发了 ${names.length} 枚成就，在主屏「成就」里` : `成就 · ${names.slice(0, 3).join('、')}${names.length > 3 ? `等 ${names.length} 枚` : ''}`;
        }
        if (!state.slots.toastEl.classList.contains('lv-show')) toast(featLine);
    }
    function phoneOpened() {
        if (!state.root || state.root.dataset.collapsed === 'yes' || privacy.isLocked()) return;
        api.feats?.opened();
        showFeats();
    }
    // 「进行中」细纸条：版式包通用；返回收尾函数，可多处并发（显示最新一条文字）。
    const busyTasks = [];
    function busy(text) {
        const task = { text: String(text || '处理中…') };
        busyTasks.push(task);
        paintBusy();
        return () => {
            const i = busyTasks.indexOf(task);
            if (i >= 0) busyTasks.splice(i, 1);
            paintBusy();
        };
    }
    function paintBusy() {
        const host = state.slots?.pageEl?.parentElement;
        if (!host) return;
        let bar = host.querySelector(':scope > .lv-busybar');
        if (!busyTasks.length) { bar?.remove(); return; }
        if (!bar) {
            bar = state.doc.createElement('div');
            bar.className = 'lv-busybar';
            bar.setAttribute('role', 'status');
            bar.innerHTML = '<i aria-hidden="true"></i><span></span>';
            state.slots.pageEl.before(bar);
        }
        bar.lastElementChild.textContent = busyTasks[busyTasks.length - 1].text;
    }

    return { toast, showFeats, phoneOpened, busy };
}
