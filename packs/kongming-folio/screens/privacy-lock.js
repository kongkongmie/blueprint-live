import { btn, esc, icon, label, picture } from '../parts.js';
import { lockNotices } from './lock.js';
import { showError, splitTime, sw, wire } from './shared.js';

const idleOptions = [[0, '收起即锁（默认）'], [1, '闲置 1 分钟'], [5, '闲置 5 分钟'], [15, '闲置 15 分钟']];
const cooldownText = ms => `输错次数过多，${Math.ceil(ms / 1000)} 秒后可重试。`;

function failureText(privacy, code) {
    if (code === 'cooldown') return cooldownText(privacy.status().remainingMs);
    if (code === 'recovery-wrong') return '恢复码不正确，请检查后再试。';
    if (code === 'wrong') return '密码不正确，请重试。';
    if (code === 'format') return '请输入 4–6 位数字密码。';
    return '密码状态已变更，请重试。';
}

export function privacyCard(privacy, local = false) {
    if (!privacy) return '';
    const { hasPasscode, hasRecovery, idleMinutes, showNotificationContent } = privacy.status();
    return `<section class="lv-privacy-card"><header>${icon('lock', 17)}<h3>隐私与锁屏</h3></header>
        <p>锁屏防的是别人顺手翻看；聊天数据仍以明文存在${local ? '本机浏览器' : '酒馆存档'}里。</p>
        <div class="lv-options">${hasPasscode
            ? btn('privacy-pin:change', '更改密码', 'lv-paperbtn') + btn('privacy-pin:clear', '关闭密码', 'lv-paperbtn') + btn('privacy-recovery', hasRecovery ? '更换恢复码' : '生成恢复码', 'lv-paperbtn')
            : btn('privacy-pin:set', '设置密码', 'lv-primary') + btn('lock', '现在锁屏', 'lv-paperbtn')}</div>
        <label class="lv-field">自动上锁<select data-privacy-idle>${idleOptions.map(([n, name]) =>
            `<option value="${n}" ${n === idleMinutes ? 'selected' : ''}>${name}</option>`).join('')}</select></label>
        ${sw('privacy-notices', '锁屏显示通知内容', '关闭时只显示新消息条数', showNotificationContent)}
        </section>`;
}

export function privacyActions(ctx) {
    const { data: { privacyLock: privacy }, ui } = ctx;
    return {
        'privacy-recovery': () => {
            ui.sheet(`<h2>锁屏恢复码</h2><p class="lv-note">请把恢复码抄在手机之外。每次生成会替换旧恢复码。</p>
                <form class="lv-formstack"><label class="lv-field">当前锁屏密码<input name="pin" type="password" inputmode="numeric" pattern="[0-9]{4,6}" required></label>
                <p class="lv-pin-feedback" role="status"></p><div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}<button class="lv-primary">生成一次性恢复码</button></div></form>`, {
                ariaLabel: '生成锁屏恢复码',
                wire: sheet => wire(sheet, {}, { submit: async event => {
                    const form = event.target;
                    const submit = form.querySelector('button.lv-primary');
                    if (submit.disabled) return;
                    submit.disabled = true;
                    const feedback = form.querySelector('[role="status"]');
                    try {
                        const result = await privacy.createRecoveryCode(form.elements.pin.value);
                        form.reset();
                        if (!sheet.isConnected) return;
                        if (!result.ok) { feedback.textContent = failureText(privacy, result.code); return; }
                        form.outerHTML = `<output class="lv-recovery-code" aria-label="一次性恢复码">${esc(result.code)}</output>
                            <p class="lv-note">离开后无法再次查看。使用它会清除锁屏密码，聊天仍会保留。</p>${btn('close', '我已抄下', 'lv-primary')}`;
                    } catch (error) { feedback.textContent = error.message; }
                    finally { submit.disabled = false; }
                } }),
            });
        },
        'privacy-pin': mode => {
            const title = { set: '设置密码', change: '更改密码', clear: '关闭密码' }[mode];
            if (!title) return;
            const field = (name, text, autocomplete) => `<label class="lv-field">${text}<input type="password" name="${name}" inputmode="numeric" pattern="[0-9]{4,6}" minlength="4" maxlength="6" autocomplete="${autocomplete}" required></label>`;
            ui.sheet(`<h2>${title}</h2><form class="lv-formstack" data-form="privacy-pin">
                ${mode === 'set' ? '' : field('oldPin', '原密码', 'current-password')}
                ${mode === 'clear' ? '' : field('pin', '新密码（4–6 位数字）', 'new-password') + field('repeatPin', '再输一次新密码', 'new-password')}
                <p class="lv-pin-feedback" role="status"></p><div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}<button class="lv-primary">${mode === 'clear' ? '确认关闭' : '保存密码'}</button></div></form>`, {
                ariaLabel: title,
                wire: sheet => wire(sheet, {}, {
                    submit: async event => {
                        const form = event.target;
                        const pin = form.elements.pin?.value;
                        const oldPin = form.elements.oldPin?.value;
                        const feedback = form.querySelector('[role="status"]');
                        if (pin !== form.elements.repeatPin?.value) {
                            feedback.textContent = '两次输入的新密码不一致。';
                            return;
                        }
                        const submit = form.querySelector('button.lv-primary');
                        if (submit.disabled) return;
                        submit.disabled = true;
                        try {
                            const result = mode === 'set' ? await privacy.setPasscode(pin) : mode === 'change'
                                ? await privacy.changePasscode(oldPin, pin) : await privacy.clearPasscode(oldPin);
                            if (result?.ok === false) {
                                feedback.textContent = failureText(privacy, result.code);
                                form.elements.oldPin?.select();
                                return;
                            }
                            form.reset();
                            if (!sheet.isConnected) return;
                            ui.closeSheet();
                            ui.refresh();
                            ui.toast(mode === 'clear' ? '已关闭密码' : '密码已保存');
                        } catch (error) {
                            feedback.textContent = error.message;
                        } finally {
                            submit.disabled = false;
                        }
                    },
                }),
            });
        },
        'privacy-notices': async () => {
            try { await privacy.updatePreferences({ showNotificationContent: !privacy.status().showNotificationContent }); }
            catch (error) { showError(ctx, error); }
        },
    };
}

export function privateNoticeHTML(data) {
    const contacts = data.getContacts();
    if (data.privacyLock.status().showNotificationContent) return lockNotices(data, contacts);
    const count = contacts.reduce((sum, c) => sum + data.getUnread(c.id), 0);
    return count ? `<div class="lv-notice">${icon('chat', 16)}<b>${count} 条新消息</b></div>` : '';
}

export function privacyLock(el, ctx) {
    const { data, ui } = ctx;
    const privacy = data.privacyLock;
    const wall = ctx.theme.prefs.wall;
    const key = (n, text = n, aria = '') => `<button type="button" class="lv-btn lv-pin-key" data-act="pin-key:${n}" ${aria ? `aria-label="${aria}"` : ''}>${text}</button>`;
    el.innerHTML = `<div class="lv-lock lv-private-lock lv-scroll"><div class="lv-lockhead">${label('空明手札　 /　 蓝图 LIVE')}${icon('lock', 17)}</div>
        <div class="lv-private-time"><div class="lv-print">${picture(wall)}</div><div class="lv-private-clock"><div class="lv-time"></div><div class="lv-lockdate"></div></div></div>
        <div class="lv-notices"></div>
        <form class="lv-pin-form" tabindex="-1" aria-label="输入锁屏密码">
            <header><h2>输入锁屏密码</h2><span>4–6 位数字</span></header>
            <output class="lv-pin-dots" aria-label="已输入 0 位密码">${'<i></i>'.repeat(6)}</output>
            <p class="lv-pin-feedback" role="status"></p>
            <div class="lv-pin-grid">${Array.from({ length: 9 }, (_, i) => key(i + 1)).join('')}
                ${key('delete', '删除', '删除一位')}${key(0)}<button class="lv-btn lv-pin-key lv-pin-enter">解锁</button></div>
        </form>
        <details class="lv-forgot-pin"><summary>忘记密码${icon('down', 15)}</summary>${privacy.status().hasRecovery ? `
            <form class="lv-formstack lv-recovery-form">
                <p>恢复码使用后作废。清除锁屏密码会保留聊天和其他数据。</p>
                <label class="lv-field">一次性恢复码<input name="recovery" maxlength="48" autocapitalize="none" autocomplete="off" spellcheck="false" required></label>
                <label class="lv-recovery-check"><input name="confirmed" type="checkbox" required> 我确认清除锁屏密码</label>
                <p class="lv-pin-feedback" role="status"></p><button class="lv-primary">确认清除密码</button>
            </form>` : ctx.data.capabilities?.localTools ? '<p>还没有生成恢复码。</p>' : '<p>这台小手机还未生成恢复码。旧密码可在酒馆「扩展 → 蓝图 Live」中清除，聊天和其他数据会保留。</p>'}</details></div>`;
    const form = el.querySelector('.lv-pin-form');
    const win = el.ownerDocument.defaultView;
    const feedback = form.querySelector('[role="status"]');
    const dots = form.querySelector('output');
    const keys = [...form.querySelectorAll('button')];
    let pin = '';
    let busy = false;
    let message = '';
    let timer;
    let clockTimer;

    function update() {
        win.clearTimeout(timer);
        const { remainingMs } = privacy.status();
        feedback.textContent = remainingMs ? cooldownText(remainingMs) : message;
        dots.setAttribute('aria-label', `已输入 ${pin.length} 位密码`);
        [...dots.children].forEach((dot, i) => { dot.classList.toggle('lv-filled', i < pin.length); });
        keys.forEach(button => { button.disabled = busy || remainingMs > 0; });
        if (remainingMs > 0) timer = win.setTimeout(update, remainingMs % 1000 || 1000);
    }

    function press(value) {
        if (busy || privacy.status().remainingMs) return;
        message = '';
        if (value === 'delete') pin = pin.slice(0, -1);
        else if (pin.length < 6) pin += value;
        update();
    }

    async function submit() {
        if (busy || privacy.status().remainingMs) return;
        busy = true;
        message = '';
        update();
        try {
            const result = await privacy.unlock(pin);
            if (!result.ok && result.code !== 'cooldown') message = failureText(privacy, result.code);
        } catch (error) {
            message = error.message;
        } finally {
            pin = '';
            busy = false;
            if (form.isConnected) {
                update();
                form.focus({ preventScroll: true });
            }
        }
    }

    function onKey(event) {
        if (event.isComposing || event.ctrlKey || event.metaKey || event.altKey) return;
        if (/^\d$/.test(event.key)) press(event.key);
        else if (event.key === 'Backspace' || event.key === 'Delete') press('delete');
        else if (event.key === 'Enter' && event.target === form) submit();
        else return;
        event.preventDefault();
    }

    function refresh() {
        const { clock, date } = splitTime();
        const [h, m] = clock.split(':');
        el.querySelector('.lv-time').innerHTML = `${esc(h)}<span>:</span>${esc(m)}`;
        el.querySelector('.lv-lockdate').textContent = date;
        const notices = el.querySelector('.lv-notices');
        const html = privateNoticeHTML(data);
        if (notices.innerHTML !== html) notices.innerHTML = html;
    }

    function tickClock() {
        refresh();
        if (ctx.isEnabled() && ui.isExpanded()) clockTimer = win.setTimeout(tickClock, 60_000 - Date.now() % 60_000);
    }

    wire(el, { 'pin-key': press }, { submit: async event => {
        if (event.target === form) return submit();
        const recoveryForm = event.target;
        const button = recoveryForm.querySelector('button');
        if (button.disabled) return;
        button.disabled = true;
        const status = recoveryForm.querySelector('[role="status"]');
        try {
            const result = await privacy.recoverPasscode({ code: recoveryForm.elements.recovery.value, confirmed: recoveryForm.elements.confirmed.checked });
            if (result.ok) ui.toast('已清除锁屏密码');
            else status.textContent = failureText(privacy, result.code);
        } catch (error) { status.textContent = error.message; }
        finally { button.disabled = false; }
    } });
    form.addEventListener('keydown', onKey);
    ui.onLeave(() => {
        pin = '';
        win.clearTimeout(timer);
        win.clearTimeout(clockTimer);
        form.removeEventListener('keydown', onKey);
        wire(el, {});
    });
    ui.onRefresh(refresh);
    tickClock();
    update();
    form.focus({ preventScroll: true });
}
