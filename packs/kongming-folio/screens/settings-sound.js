// 空明手札 · 设置 / 提示音：点一种就试听并选上，拖音量也会响一声。
import { btn, esc, go, icon } from '../parts.js';

export function soundSettings({ ctx, v, saveSection }) {
    const chime = ctx.ui.chime;
    if (!chime?.supported) return { pages: {}, row: () => '' };
    const now = chime.get(), named = chime.nameOf(now.tone);
    const cell = ({ id, name, note }) => btn(`chime:${id}`, `<b>${esc(name)}</b><small>${esc(note)}</small>`, now.tone === id ? 'lv-selected' : '').replace('<button ', `<button aria-pressed="${now.tone === id}" `);
    const pick = async patch => { await saveSection({ chime: { ...now, ...patch } }); void chime.preview(); };
    return {
        row: () => `<section class="lv-setblock"><h3>提示音</h3>${go('settings/sound', `<span><b>${esc(named)}</b><small>${now.tone === 'off' ? 'TA 来消息时不响，点进去挑一种' : 'TA 来消息时响一声'}</small></span>${icon('right', 16)}`, 'lv-setlink')}</section>`,
        pages: {
            sound: { title: '提示音', html: () => `${v.enabled ? '' : '<p class="lv-warning">蓝图 Live 关着，不会响，也不能试听。</p>'}
                <div class="lv-setpick" role="group" aria-label="选一种提示音">${[{ id: 'off', name: '不出声', note: '只看红点' }, ...chime.list()].map(cell).join('')}</div>
                <label class="lv-field">音量 <output data-chime>${now.volume}</output><input type="range" min="0" max="100" step="5" value="${now.volume}" name="chimeVolume" data-setting></label>
                <p class="lv-note">连着来的几条只响一次；正开着 TA 的聊天时轻一半；陪你入睡和打电话时不响。</p>
                <p class="lv-note">打开酒馆后要先点一下页面，浏览器才让出声。手机切到别的 App 或锁屏后，多半不会响。</p>` },
        },
        handlers: { chime: tone => pick({ tone }) },
        input: { chimeVolume: (value, find) => find('[data-chime]', value) },
        change: { chimeVolume: value => pick({ volume: Number(value) }) },
    };
}
