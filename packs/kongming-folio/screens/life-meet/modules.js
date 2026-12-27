import { esc } from '../../parts.js';

export function fillBranch(input, text) {
    if (!input) return;
    input.value = text;
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.focus();
}

export function nativeBlock({ title, text, tag }, writable) {
    const lines = text.split(/\n+/).map(x => x.trim()).filter(Boolean);
    if (tag.toLowerCase() === 'branches') {
        return lines.map(line => {
            const option = line.replace(/^(?:[-*]|[A-Z0-9]+[.、:：)）．])\s*/i, '');
            return writable ? `<button type="button" class="lv-choice" data-m="branch">${esc(option)}</button>` : `<p>${esc(option)}</p>`;
        }).join('');
    }
    if (title === '状态栏') return '<dl>' + lines.map(line => {
        const [key, ...value] = line.split(/[:：]/);
        return `<div><dt>${esc(key)}</dt><dd>${esc(value.join('：'))}</dd></div>`;
    }).join('') + '</dl>';
    const rows = /论坛|捡手机|成就|时间线|段评|备忘录/.test(title);
    return lines.map(line => {
        const heading = /^(?:[-—]{2,}\s*(.*?)\s*[-—]{2,}|#+\s*(.+))$/.exec(line);
        if (heading) return `<h3>${esc(heading[1] || heading[2])}</h3>`;
        if (rows) return '<div class="lv-entry">' + line.replace(/^\[|\]$/g, '').split('|').map(x => `<span>${esc(x)}</span>`).join('') + '</div>';
        return `<p>${esc(line)}</p>`;
    }).join('');
}

export function reading(x, story, current, writable) {
    if (!x.parts) return story(x.display);
    let index = 0;
    return x.parts.map((part, i) => {
        if (part.prompt) return `<figure class="lv-illustration" data-art="${i}" data-floor="${Number(x.floor)}"></figure>`;
        if (!part.tag) return story(part.text);
        const slot = index++;
        const branch = part.tag.toLowerCase() === 'branches';
        const content = nativeBlock(part, writable && current);
        return `<details class="lv-module" ${current ? 'open' : ''}><summary>${esc(part.title)}</summary><div ${branch ? '' : `data-floor="${Number(x.floor)}" data-slot="${slot}"`}><div class="lv-native">${content}</div></div></details>`;
    }).join('');
}
