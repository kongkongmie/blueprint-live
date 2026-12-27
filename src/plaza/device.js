// 只用本机存储。沿用开机时已核实的账号，不为读设置或主屏角标查询网络。
export const VERSION = '2026-12-27.1';
// 官方广场。设置里地址留空就用它。
export const OFFICIAL = Object.freeze({ url: 'https://blueprint-plaza.lanleyuan.workers.dev', connect: 'https://home.lanleyuan.workers.dev/plaza/connect' });
function address(value) {
    if (!value?.trim()) return '';
    try {
        const u = new URL(value.trim());
        if (!u.username && !u.password && !u.search && !u.hash && (u.protocol === 'https:' ||
            (u.protocol === 'http:' && ['localhost','127.0.0.1','[::1]'].includes(u.hostname)))) return u.href.replace(/\/+$/, '');
    } catch { /* 统一报错 */ }
    throw Error('请填 HTTPS 地址，本机测试可用回环地址');
}
export function device(host) {
    function slot() {
        const owner = host.save ? host.save.deviceOwner?.() : 'web';
        if (owner === undefined) throw Error('酒馆账号还没就绪');
        return 'bp-live-plaza:' + JSON.stringify([!!host.save, owner]);
    }
    function read() {
        try {
            const data = JSON.parse(host.window.localStorage.getItem(slot()));
            if (data?.url && data.url === address(data.url)) return data;
        } catch { /* 没有可用的本地记录 */ }
        return { ...OFFICIAL };
    }
    function save(data) {
        try { host.window.localStorage.setItem(slot(), JSON.stringify(data)); }
        catch { throw Error('浏览器无法保存广场设置，请允许本地存储'); }
    }
    return { read, save, configure(url, connect) {
        const current = read();
        url = address(url); connect = address(connect);
        if (!url) ({ url, connect } = OFFICIAL);
        if (current.token && current.url !== url) throw Error('换地址前，请先在「我的」作废本机钥匙');
        save({ ...(current.url === url ? current : {}), url, connect });
    } };
}
