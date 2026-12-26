export const LOCATION_URL = 'https://kongkongmie.github.io/blueprint-live/locate/';
const origin = new URL(LOCATION_URL).origin;

export function windowPosition(win, signal, onFailure) {
    return new Promise((resolve, reject) => {
        if (signal.aborted) return reject(signal.reason);
        const token = Array.from(win.crypto.getRandomValues(new Uint8Array(16)),
            byte => byte.toString(16).padStart(2, '0')).join('');
        const popup = win.open(LOCATION_URL, '_blank', 'popup,width=390,height=540');
        if (!popup) return reject({ locationError: '定位窗口被拦了，请允许弹窗或手填。' });
        let started = false;
        const cancel = () => finish('定位已取消，可以手填。');
        const timeout = win.setTimeout(() => finish('定位页没有回应，请重试或手填。'), 90000);
        const poll = win.setInterval(() => {
            if (popup.closed) finish('定位窗口已关闭，可以手填。');
        }, 400);
        function finish(message, coords) {
            win.clearInterval(poll);
            win.clearTimeout(timeout);
            win.removeEventListener('message', receive);
            win.removeEventListener('pagehide', cancel);
            signal.removeEventListener('abort', cancel);
            if (coords) return resolve({ coords });
            if (!popup.closed) popup.close();
            reject({ locationError: message });
        }
        function receive(event) {
            if (event.origin !== origin || event.source !== popup) return;
            const data = event.data;
            if (!started && data?.type === 'live-ready') {
                started = true;
                popup.postMessage({ type: 'live-locate', token }, origin);
                return;
            }
            if (!started || data?.token !== token) return;
            if (data.type === 'live-error') return onFailure?.();
            if (data.type !== 'live-position') return;
            const { latitude, longitude, accuracy } = data;
            if (![latitude, longitude, accuracy].every(Number.isFinite)
                || Math.abs(latitude) > 90 || Math.abs(longitude) > 180 || accuracy < 0) {
                return finish('位置数据无效，请重试或手填。');
            }
            popup.postMessage({ type: 'live-received', token }, origin);
            finish(null, { latitude, longitude, accuracy });
        }
        signal.addEventListener('abort', cancel);
        win.addEventListener('pagehide', cancel);
        win.addEventListener('message', receive);
    });
}
