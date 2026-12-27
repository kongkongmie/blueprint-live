// 只接受当前沙箱自身报来的高度，跨页清掉观察者和窗口引用。
export function frameHeight(frame, event) {
    const h = event.data?.lvMeetHeight;
    return event.source && event.source === frame.contentWindow && Number.isFinite(h) && h >= 12 && h <= 12000 ? Math.ceil(h) : 0;
}

const reporter = `<script>
(() => {
    const body = document.currentScript.parentElement;
    const root = body.parentElement;
    addEventListener('load', () => { root.dataset.bpMode = 'LV_MODE'; report(); }, { once: true });
    root.style.colorScheme = 'LV_SCHEME';
    const report = () => {
        if (!body.innerText.trim() && !body.querySelector('img,svg,canvas')) return;
        const h = Math.ceil(body.getBoundingClientRect().bottom + parseFloat(getComputedStyle(body).marginBottom));
        parent.postMessage({lvMeetHeight:h, dark:root.dataset.bpMode === 'night'}, '*');
    };
    new MutationObserver(report).observe(root, { attributes:true, attributeFilter:['data-bp-mode'] });
    new ResizeObserver(report).observe(body);
    report();
})();
</script>`;

export function mountFrames({ win, page, s, api, card }) {
    const nodes = page.querySelectorAll?.('[data-slot]');
    if (!nodes?.length || card || !api.pages || !win.IntersectionObserver) return;
    const pending = new Map(), frames = new Map();
    let gone = false;
    function receive(event) {
        const frame = frames.get(event.source);
        if (!frame) return;
        const h = frameHeight(frame, event);
        if (!h) return;
        frame.dataset.dark = event.data.dark === true ? 'yes' : 'no';
        frame.style.height = h + 'px';
        frame.style.position = 'static';
        frame.style.visibility = 'visible';
        frame.previousElementSibling.hidden = true;
    }
    win.addEventListener('message', receive);
    async function show(node) {
        const floor = Number(node.dataset.floor);
        const x = s.segments.find(item => item.floor === floor);
        if (!x) return;
        if (!pending.has(floor)) pending.set(floor, api.pages({ sessionId: s.sessionId, floor, swipeId: x.swipeId }).catch(() => []));
        const html = (await pending.get(floor))[node.dataset.slot];
        if (!html || gone || !node.isConnected) return;
        const frame = node.ownerDocument.createElement('iframe');
        frame.title = node.parentElement.querySelector('summary').textContent;
        frame.setAttribute('sandbox', 'allow-scripts');
        frame.referrerPolicy = 'no-referrer';
        const night = page.closest('#bp-live-root')?.dataset.mode === 'night';
        const script = reporter.replace('LV_MODE', night ? 'night' : 'day').replace('LV_SCHEME', night ? 'dark' : 'light');
        frame.srcdoc = html.replace(/<\/body\s*>/i, () => script + '</body>');
        node.append(frame);
        frames.set(frame.contentWindow, frame);
    }
    const observer = new win.IntersectionObserver(entries => {
        for (const { target, isIntersecting } of entries) {
            if (!isIntersecting || !target.parentElement.open) continue;
            observer.unobserve(target);
            void show(target);
        }
    }, { rootMargin: '120px' });
    const watch = event => {
        const node = event.currentTarget.querySelector('[data-slot]');
        if (event.currentTarget.open && !node.querySelector('iframe')) observer.observe(node);
    };
    nodes.forEach(node => {
        if (node.parentElement.open) observer.observe(node);
        else node.parentElement.addEventListener('toggle', watch);
    });
    return () => {
        gone = true;
        observer.disconnect();
        nodes.forEach(node => node.parentElement?.removeEventListener('toggle', watch));
        win.removeEventListener('message', receive);
        frames.clear();
    };
}
