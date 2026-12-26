// TA 的手机 · 点住一条之后能做什么：拿去问 TA、记入剧情、添一行；照片在这里洗出来。
import { btn, esc, icon } from '../../parts.js';
import { picture } from './pages.js';

const form = (title, note, { name, value = '', max, label }) => `<form data-form="${name}"><h2>${title}</h2><p>${note}</p>
    <label class="lv-field"><input name="text" maxlength="${max}" value="${esc(value)}" required autocomplete="off" aria-label="${label}"></label>
    <div class="lv-sheetactions">${btn('cancel', '算了', 'lv-link')}<button class="lv-primary" type="submit">就这样</button></div></form>`;

export const remarkForm = phone => form('改掉给你的备注', 'TA 一打开聊天就会看见。', { name: 'remark', value: phone.remark.text, max: 20, label: '新的备注' });
export const lineForm = row => form(`在「${esc(row.title || Array.from(row.text).slice(0, 8).join(''))}」底下添一行`, 'TA 下次翻到这里就会看见。', { name: 'line', max: 80, label: '添上的话' });

function photo(row, draw) {
    const now = draw?.available ? draw.of(row.desc) : null, busy = now?.phase && now.phase !== 'failed';
    const state = !now?.on || now.src ? '' : busy ? `<p role="status">${now.message ? `在排队，${esc(now.message)}` : '正在洗，好了会自己换上'}</p>`
        : `${now.phase === 'failed' ? `<p role="status">${esc(now.message)}</p>` : ''}${btn('develop', icon('image', 17) + '洗出来', 'lv-paperbtn')}`;
    return `<figure class="lv-peek-big">${picture(row.desc, draw)}</figure><p>${esc(row.desc)}</p>${state}`;
}

export function itemDialog(row, { draw, canNote, canRecord, canAsk }) {
    const text = 'desc' in row ? photo(row, draw) : `<blockquote>${esc([row.title, row.text].filter(Boolean).join('　'))}</blockquote>`;
    return `${text}<div class="lv-peek-choices">${canAsk ? btn('ask:' + row.id, `${icon('hand', 18)}拿去问 TA`, 'lv-primary') : ''}
        ${canNote ? btn('ask-line', `${icon('pen', 17)}在底下添一行`, 'lv-paperbtn') : ''}
        ${canRecord ? btn('record:' + row.id, `${icon('book', 17)}记入剧情`, 'lv-paperbtn') : ''}${btn('cancel', '接着看', 'lv-link')}</div>`;
}
