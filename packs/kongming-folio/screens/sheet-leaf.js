// 弹层里再翻一页：从别的弹层打开时，原来的节点原样收着，返回时草稿、焦点和滚动位置都在。
export function sheetLeaf({ ui }, parent, label) {
    const sheet = parent || ui.sheet('', { ariaLabel: label });
    if (!sheet) return null;
    const scroll = sheet.scrollTop;
    const trigger = sheet.ownerDocument.activeElement;
    const previous = [...sheet.childNodes];
    const root = sheet.ownerDocument.createElement('div');
    root.className = 'lv-facebox';
    sheet.replaceChildren(root);
    for (const evt of ['click', 'input', 'change', 'submit']) root.addEventListener(evt, e => e.stopPropagation());
    return { sheet, root, leave() {
        if (!parent) return ui.closeSheet();
        sheet.replaceChildren(...previous);
        sheet.scrollTop = scroll;
        trigger?.focus({ preventScroll: true });
    } };
}
