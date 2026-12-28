// 楼内入口：只放「同层 · N 楼」小胶囊，点开就是完整的空明手札小手机并定位到该楼。
// 小手机本体（通讯录、私聊、富消息……）仍是同一套外壳与页面，数据来自当前楼层路径。
// 入口贴在故事最后一段下面，排在摘要、成就、捡手机这些附件之前；只插一个节点，正文文字不动。
const css = new URL('./floor-phone.css', import.meta.url).href;

function hasPhone(text) {
    if (/【(?!弹幕)[^【】@｜\n]{1,40}@[^\n】]+[：:][^\n】]+】|<title>手机消息<\/title>/.test(text.textContent)) return true;
    return [...text.querySelectorAll('iframe')].some(frame =>
        frame.title === '手机消息' || frame.srcdoc.includes('<title>手机消息</title>') ||
        frame.contentDocument?.title === '手机消息');
}

const isPhoneFrame = el => [el, ...el.querySelectorAll('iframe')].some(f => f.tagName === 'IFRAME' && (f.title === '手机消息' || f.srcdoc.includes('<title>手机消息</title>')));
/** 故事的最后一段：正文里最末的顶层段落或手机消息气泡。找不到（整楼都是卡片）就返回 null。 */
export function lastStoryBlock(text) {
    return [...text.children].reverse().find(el => (/^(P|BLOCKQUOTE)$/.test(el.tagName) && el.textContent.trim() && !el.querySelector('iframe,details,[class*="bp-"],[class*="meow-"]')) || isPhoneFrame(el)) ?? null;
}

export function mountFloorPhone({ doc, api, theme, openPhone, openMeet }) {
    if (!api.floor || !doc.defaultView?.MutationObserver) return;
    const { MutationObserver } = doc.defaultView;
    const entries = new Map();
    let chat, disposed = false;
    const enabled = () => !disposed && api.isEnabled();
    function node(tag, cls, text) {
        const el = doc.createElement(tag);
        el.className = 'lv-' + cls;
        if (text != null) el.textContent = text;
        return el;
    }
    function tint(root) {
        const source = theme();
        if (!source) return;
        for (const k of source.style) {
            if (/^--lv-(ink|sheet|accent|on-accent|surface|gold|border|danger|bubble|shadow)/.test(k))
                root.style.setProperty(k, source.style.getPropertyValue(k));
        }
    }
    function island() {
        const host = node('div', 'floor-host');
        const shadow = host.attachShadow({ mode: 'open' });
        const link = doc.createElement('link');
        link.rel = 'stylesheet';
        link.href = css;
        const root = node('div', 'floor');
        root.id = 'bp-live-root';
        tint(root);
        shadow.append(link, root);
        return { host, root };
    }
    function sync(records) {
        if (!enabled()) return;
        const changed = Array.isArray(records) ? new Set(records.map(r =>
            (r.target.nodeType === 1 ? r.target : r.target.parentElement)?.closest('.mes_text'))) : null;
        const wanted = new Map();
        for (const row of chat.querySelectorAll('.mes[mesid]:not([is_user="true"]):not([is_system="true"])')) {
            if (!/^\d+$/.test(row.getAttribute('mesid'))) continue;
            const index = Number(row.getAttribute('mesid'));
            const text = row.querySelector('.mes_text');
            if (!text) continue;
            if (api.floor.hasPhone?.(index) === false) continue; // 酒馆欢迎语混进来的那条
            wanted.set(text, index);
        }
        if (Array.isArray(records) && records.some(r => r.attributeName === 'is_system')) api.floor.refresh?.();
        const target = api.lifeMeet?.dedicatedChat();
        const name = target && api.lifeMeet.contactName(target);
        if (target || api.lifeMeet?.isDedicatedChat()) {
            const last = [...wanted].at(-1);
            wanted.clear();
            if (last && name) wanted.set(...last);
        }
        for (const [anchor, e] of entries) {
            if (wanted.get(anchor) === e.index && e.name === name) continue;
            e.host.remove();
            entries.delete(anchor);
        }
        for (const [anchor, index] of wanted) {
            let e = entries.get(anchor);
            if (e?.host.isConnected && changed && !changed.has(anchor)) continue;
            if (!e) {
                e = { index, name, ...island() };
                const button = node('button', 'entry');
                button.type = 'button';
                button.append(node('span', 'device'), node('span', 'open', name ? '回到线下模式' : '打开手机'),
                    node('span', 'number', name || '同层 · ' + index + ' 楼'));
                button.onclick = event => {
                    event.stopPropagation();
                    if (enabled()) (name ? openMeet() : openPhone(index));
                };
                e.root.append(button);
                entries.set(anchor, e);
                e.trigger = button;
            }
            const last = lastStoryBlock(anchor);
            if (last ? last.nextElementSibling !== e.host : anchor.nextElementSibling !== e.host) (last ?? anchor).after(e.host);
            const marked = !name && hasPhone(anchor);
            e.trigger.classList.toggle('lv-has-phone', marked);
            e.trigger.title = name ? '回到线下模式 · ' + name : marked ? '本楼正文含手机消息，打开手机查看' : '打开小手机，定位到第 ' + index + ' 楼';
        }
    }
    const observer = new MutationObserver(sync);
    const colors = new MutationObserver(() => { for (const e of entries.values()) tint(e.root); });
    function stop() {
        observer.disconnect();
        colors.disconnect();
        chat?.removeEventListener('load', sync, true);
        for (const e of entries.values()) e.host.remove();
        entries.clear();
    }
    function start() {
        stop();
        chat = doc.querySelector('#chat');
        if (!enabled() || !chat) return;
        if (theme()) colors.observe(theme(), { attributes: true, attributeFilter: ['style', 'data-mode'] });
        sync();
        observer.observe(chat, { childList: true, characterData: true, subtree: true, attributes: true, attributeFilter: ['mesid', 'is_user', 'is_system', 'srcdoc'] });
        chat.addEventListener('load', sync, true);
    }
    const off = [api.on('enabled:changed', start), api.on('chat:switched', start), ...['lifeMeet:entered', 'lifeMeet:left', 'contact:changed', 'lives:changed'].map(event => api.on(event, () => { if (chat) sync(); }))];
    start();
    return () => { disposed = true; stop(); off.forEach(fn => fn()); };
}
