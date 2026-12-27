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
