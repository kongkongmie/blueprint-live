import { btn, esc, icon } from '../parts.js';
import { showError } from './shared.js';

export function openLocationPanel(ctx, contactId) {
    const { data, ui } = ctx;
    ui.sheet(`<h2>发送位置</h2><div class="lv-location-panel">
        <form class="lv-location-column" data-location="story">
            <h3>${icon('book', 17)} 剧情地点</h3>
            <div class="lv-options" data-place-choices role="group" aria-label="剧情地点候选"></div>
            <label class="lv-field">地点名<input name="place" maxlength="40" placeholder="例如 旧书店" required></label>
            <label class="lv-field">描述（选填）<input name="desc" maxlength="120" placeholder="例如 在门口等你"></label>
            <button type="submit" class="lv-primary">加入剧情地点</button>
        </form>
        <form class="lv-location-column" data-location="real">
            <h3>${icon('location', 17)} 真实位置</h3>
            <label class="lv-field">区名或街道<input name="place" maxlength="40" placeholder="手动输入地名" required></label>
            ${btn('locate-message', '用手机 GPS 定位', 'lv-paperbtn')}
            <button type="button" class="lv-paperbtn" data-act="locate-network" hidden>按网络估计城市</button>
            <p class="lv-note" data-location-status role="status">聊天只发送这里填写的地名。</p>
            <button type="submit" class="lv-primary">加入真实位置</button>
        </form></div><div class="lv-location-consent" data-location-consent hidden><p class="lv-note" data-location-notice></p>
        ${btn('confirm-locate', '同意并定位', 'lv-paperbtn')}</div><div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}</div>`, {
        ariaLabel: '发送位置',
        wire: (sheet, close) => {
            const story = sheet.querySelector('[data-location="story"]');
            const real = sheet.querySelector('[data-location="real"]');
            const choices = story.querySelector('[data-place-choices]');
            data.getLocationChoices(contactId).then(places => {
                if (!sheet.isConnected) return;
                choices.innerHTML = places.map((name, i) => btn(`place:${i}`, esc(name), 'lv-choice')).join('');
                choices.onclick = event => {
                    const choice = event.target.closest('[data-act^="place:"]');
                    if (choice) story.elements.place.value = places[Number(choice.dataset.act.slice(6))];
                };
            }).catch(error => { if (sheet.isConnected) showError(ctx, error); });
            const consent = sheet.querySelector('[data-location-consent]');
            const status = real.querySelector('[data-location-status]');
            const locate = real.querySelector('[data-act="locate-message"]');
            const confirm = consent.querySelector('[data-act="confirm-locate"]');
            const network = real.querySelector('[data-act="locate-network"]');
            let byNetwork = false;
            const ask = options => (byNetwork ? data.detectUserCityByIp(options) : data.locateForMessage(options));
            data.locateForMessage().then(result => {
                if (!sheet.isConnected || !result.blocked) return;
                locate.hidden = true;
                network.hidden = false;
                status.textContent = result.message;
            }).catch(() => {});
            for (const button of [locate, network]) button.onclick = async () => {
                if (locate.disabled) return;
                consent.hidden = true;
                byNetwork = button === network;
                const result = await ask({ confirmed: false });
                if (!sheet.isConnected) return;
                if (!result.needsConfirm) { status.textContent = result.message; return; }
                consent.querySelector('[data-location-notice]').textContent = result.notice;
                consent.hidden = false;
                confirm.focus();
            };
            confirm.onclick = async () => {
                if (locate.disabled) return;
                consent.hidden = true;
                locate.disabled = network.disabled = true;
                status.textContent = '正在定位…';
                const before = real.elements.place.value;
                const controller = new AbortController();
                const observer = new MutationObserver(() => {
                    if (!sheet.isConnected) controller.abort();
                });
                observer.observe(sheet.ownerDocument, { childList: true, subtree: true });
                try {
                    const result = await ask({ confirmed: true, signal: controller.signal, onFailure() {
                        status.textContent = '可在定位页重试，或关闭它后手填、按网络估计城市。';
                    } });
                    if (!sheet.isConnected) return;
                    if (result.ok && before === real.elements.place.value) real.elements.place.value = byNetwork ? result.city : result.place;
                    status.textContent = !result.ok ? result.message : byNetwork ? '按网络估的城市，开着代理会不准，可改。' : result.rough ? '这次没用上 GPS，只能估到大概的区，可改。' : '定到了附近，可以改完再发。';
                    if (!result.ok) network.hidden = false;
                    if (result.blocked) locate.hidden = true;
                } finally { observer.disconnect(); locate.disabled = network.disabled = false; }
            };
            for (const form of [story, real]) form.onsubmit = async event => {
                event.preventDefault();
                const submit = form.querySelector('[type=submit]');
                if (submit.disabled) return;
                submit.disabled = true;
                try {
                    const fields = Object.fromEntries(new FormData(form));
                    await data.queueDraft(contactId, { kind: 'location', source: form.dataset.location, ...fields });
                    if (sheet.isConnected) close();
                } catch (error) { showError(ctx, error); }
                finally { submit.disabled = false; }
            };
        },
    });
}
