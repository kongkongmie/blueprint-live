// 用户的现实时间只跟设备走：不读定位，不读存档。挂代理时按网络估的时区是代理那边的，不能拿来当钟。

/** 设备在这一刻比 UTC 早多少分钟。 */
export const deviceOffset = at => 0 - new Date(at).getTimezoneOffset();

/** 某个 IANA 时区在这一刻比 UTC 早多少分钟；认不出返回 null。 */
export function zoneOffset(timezone, at) {
    try {
        const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: timezone, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
        }).formatToParts(at);
        const v = Object.fromEntries(parts.map(p => [p.type, Number(p.value)]));
        return Math.round(Date.UTC(v.year, v.month - 1, v.day, v.hour, v.minute) / 60_000) - Math.floor(at / 60_000);
    } catch { return null; }
}
