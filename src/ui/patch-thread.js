// 长列表重画：只换有变化的那几条。没变的节点原样留着，图片不重载、展开的不收起，也不用整页重新排版。
// 认变化靠「放进去时的 HTML」，之后别人在节点上补的图和状态不算变化。
const sources = new WeakMap();
const sourceOf = node => (node.nodeType === 1 ? node.outerHTML : node.nodeType + node.nodeValue);

/** 刚用 innerHTML 画完就记一遍，别等素材层动过再记。 */
export function rememberRows(root, list) {
    for (const node of [...(root?.childNodes ?? []), ...(root?.querySelector?.(list)?.childNodes ?? [])]) sources.set(node, sourceOf(node));
}

function reusable(node, source, stale) {
    if (sources.get(node) !== source) return false;
    if (node.nodeType !== 1) return true;
    // 点过之后被临时停用的按钮，重画要能恢复。
    return !stale?.(node) && (source.includes('disabled') || !node.querySelector(':disabled'));
}

/** 把 parent 里的 before 换成 after：两头一样的留下，只动中间。 */
function patch(parent, before, after, end, stale) {
    const next = after.map(sourceOf);
    let head = 0, tail = 0;
    while (head < before.length && head < after.length && reusable(before[head], next[head], stale)) head++;
    while (tail < before.length - head && tail < after.length - head
        && reusable(before[before.length - 1 - tail], next[next.length - 1 - tail], stale)) tail++;
    const anchor = tail ? before[before.length - tail] : end;
    for (const node of before.slice(head, before.length - tail)) node.remove();
    for (let i = head; i < after.length - tail; i++) {
        sources.set(after[i], next[i]);
        parent.insertBefore(after[i], anchor);
    }
}

/** root 里有一条滚动列表（选择器 list）。列表本身不搬动，滚动位置就不会丢。 */
export function patchRows(root, html, list, { stale } = {}) {
    const template = root.ownerDocument?.createElement?.('template');
    if (!template?.content) { root.innerHTML = html; return; }
    template.innerHTML = html;
    const old = root.querySelector(list), next = template.content.querySelector(list);
    if (!old || !next || old.parentNode !== root || next.parentNode !== template.content || old.className !== next.className) {
        root.replaceChildren(template.content);
        rememberRows(root, list);
        return;
    }
    const split = (nodes, at) => { const all = [...nodes], i = all.indexOf(at); return [all.slice(0, i), all.slice(i + 1)]; };
    const [oldTop, oldEnd] = split(root.childNodes, old), [nextTop, nextEnd] = split(template.content.childNodes, next);
    patch(root, oldTop, nextTop, old, stale);
    patch(root, oldEnd, nextEnd, null, stale);
    patch(old, [...old.childNodes], [...next.childNodes], null, stale);
}
