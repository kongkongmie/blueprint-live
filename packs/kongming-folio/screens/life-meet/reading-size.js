const key = 'blueprint-live.meet.size';
const names = ['小', '标准', '大', '特大'];
export const scale = index => [0.85, 1, 1.2, 1.4][index];

export function readingSize(win, current) {
    if (current == null) {
        try {
            const saved = win.localStorage.getItem(key);
            if (/^[0-3]$/.test(saved)) return Number(saved);
        } catch { /* 隐私模式 */ }
        return 1;
    }
    const next = (current + 1) % names.length;
    try { win.localStorage.setItem(key, String(next)); } catch { /* 留在本页 */ }
    return next;
}
export const sizeLabel = index => '字号：' + names[index];

const windowKey = 'blueprint-live.meet.transparency';
export function readingWindow(win) {
    try {
        const value = Number(win.localStorage.getItem(windowKey) ?? NaN);
        if (Number.isInteger(value) && value >= 0 && value <= 100) return value;
    } catch { /* 隐私模式 */ }
    return 30;
}

export function toggleReading(page, win, s) {
    const trigger = page.querySelector('[data-m=size]');
    const old = page.querySelector('.lv-reading');
    if (old) return old.remove();
    const panel = page.ownerDocument.createElement('section');
    panel.className = 'lv-reading';
    panel.innerHTML = '<div class="lv-reading-title">阅读<button type="button" aria-label="关闭阅读设置">完成</button></div>'
        + '<div role="group" aria-label="字号">' + names.map((name,i) =>
            '<button type="button" aria-pressed="' + (i === s.size) + '">' + name + '</button>').join('') + '</div>'
        + '<label>背景透明度 <output>' + s.window + '%</output><input type="range" min="0" max="100" value="' + s.window + '"></label>';
    trigger.closest('.lv-mpage').append(panel);
    const close = () => { panel.remove(); trigger.focus(); };
    panel.querySelector('.lv-reading-title button').onclick = close;
    panel.onkeydown = e => { if (e.key === 'Escape') { e.stopPropagation(); close(); } };
    const options = panel.querySelectorAll('[role=group] button');
    options.forEach((b,i) => b.onclick = () => {
        s.size = i;
        options.forEach((item,j) => item.setAttribute('aria-pressed', i === j));
        page.style.setProperty('--lv-reading', scale(i));
        try { win.localStorage.setItem(key, String(i)); } catch { /* 留在本页 */ }
    });
    panel.oninput = e => {
        s.window = e.target.valueAsNumber;
        page.style.setProperty('--lv-window', s.window / 100);
        panel.querySelector('output').value = s.window + '%';
        try { win.localStorage.setItem(windowKey, String(s.window)); } catch { /* 留在本页 */ }
    };
    options[s.size].focus();
}
