// 「YYYY-MM-DD」的加减，不引用任何文件：钟、节日、节气都从这里拿。
export const DAY_MS = 86_400_000;
export const pad2 = n => String(n).padStart(2, '0');

export function parseDateStr(dateStr) {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(dateStr ?? ''));
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

export function addDaysToDateStr(dateStr, deltaDays) {
    const utc = parseDateStr(dateStr);
    if (utc == null) return null;
    const d = new Date(utc + Math.trunc(deltaDays) * DAY_MS);
    return `${d.getUTCFullYear()}-${pad2(d.getUTCMonth() + 1)}-${pad2(d.getUTCDate())}`;
}

export function diffDateStrDays(a, b) {
    const ua = parseDateStr(a), ub = parseDateStr(b);
    if (ua == null || ub == null) return 0;
    return Math.round((ua - ub) / DAY_MS);
}
