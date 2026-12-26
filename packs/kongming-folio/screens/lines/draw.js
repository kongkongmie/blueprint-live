// 接口页 · 生图：NovelAI 的 key 能存好几把。名单要问密钥库，读到了再补进来。
import { btn, esc } from '../../parts.js';
import { showError, wire, withBusy } from '../shared.js';
import { foot, pickList, pickRow, section, sure } from './parts.js';

function addSheet(ctx, done) {
    const { data, ui } = ctx, { relay } = data.draw;
    ui.sheet(`<h2>加一把 NovelAI key</h2><p class="lv-note">到 NovelAI 网页的「账户设置 → Get Persistent API Token」复制一把。</p><form class="lv-formstack" data-form="key">
        <label class="lv-field">名字<input name="name" maxlength="40" autocomplete="off" placeholder="比如：自己的号"></label>
        <label class="lv-field">key<input type="password" name="key" autocomplete="new-password" spellcheck="false" required></label>
        <label class="lv-drawcheck"><input type="checkbox" name="remember" checked><span>${relay ? '在这台设备上记住，直接连 NovelAI' : '在这个浏览器里记住'}</span></label>
        <p class="lv-note">${relay ? 'key 会存进酒馆的密钥库。' : ''}不进备份，也不进日志。</p>
        <div class="lv-sheetactions">${btn('close', '取消', 'lv-link')}<button class="lv-primary">保存</button></div></form>`, {
        ariaLabel: '加一把 key', wire: (sheet, close) => wire(sheet, {}, { submit: async event => {
            const form = event.target, fd = new FormData(form), button = form.querySelector('.lv-primary');
            if (button.disabled) return;
            button.disabled = true;
            form.reset();
            try {
                await withBusy(ctx, '正在保存 key…', () => data.draw.key.save(fd.get('key'), { remember: fd.has('remember'), name: fd.get('name') }));
                ui.toast('key 存好了');
                close();
                done();
            } catch (error) { showError(ctx, error); }
            finally { button.disabled = false; }
        } }),
    });
}

function editSheet(ctx, item, done) {
    const { data, ui } = ctx;
    ui.sheet(`<h2>这把 key</h2><p class="lv-note">尾号 ${esc(item.tail)}</p><form class="lv-formstack">
        <label class="lv-field">名字<input name="name" maxlength="40" required autocomplete="off" value="${esc(item.name)}"></label>
        <div class="lv-sheetactions">${btn('remove', '删掉', 'lv-link')}<button class="lv-primary">保存</button></div></form>`, {
        ariaLabel: '改 key', wire: (sheet, close) => wire(sheet, {
            remove: async (_, button) => {
                if (!sure(button, data.draw.relay ? '再点一次，从酒馆里删' : '再点一次就删')) return;
                button.disabled = true;
                try { await data.draw.key.remove(item.id, { confirm: true }); close(); done(); }
                catch (error) { button.disabled = false; showError(ctx, error); }
            },
        }, { submit: async event => {
            const button = event.target.querySelector('.lv-primary');
            if (button.disabled) return;
            button.disabled = true;
            try { await data.draw.key.rename(item.id, new FormData(event.target).get('name')); close(); done(); }
            catch (error) { showError(ctx, error); }
            finally { button.disabled = false; }
        } }),
    });
}

/** keys：null 还在读，false 没读到，数组是读到的名单。 */
export function drawLines(ctx, { repaint, keys }) {
    const { data, ui } = ctx, { draw } = data;
    if (!draw?.available) return { html: '', handlers: {} };
    if (!ctx.isEnabled()) return { html: section('draw', '生图', '<p class="lv-note">总开关关着，打开后才能看和换 NovelAI 的 key。</p>'), handlers: {} };
    const list = keys || [], active = list.find(item => item.active);
    const note = item => [`尾号 ${item.tail}`, item.remembered ? '这台设备记着' : draw.relay ? '由酒馆代发' : ''].filter(Boolean).join(' · ');
    const body = (keys === null ? '<p class="lv-note" role="status">正在看有没有填过 key…</p>'
        : keys === false ? '<p class="lv-warning" role="status">没读到存着的 key，稍后再进来看看。</p>'
        : list.length ? pickList(list.map(item => pickRow({ act: 'key-use:' + item.id, title: item.name || '没起名', note: note(item), on: item.active, edit: 'key-edit:' + item.id })))
        : '<p class="lv-note">还没填。有了 NovelAI 的 key 才能画图。</p>')
        + '<p class="lv-note" data-draw-result role="status"></p>'
        + foot(active ? btn('key-test', '测一下', 'lv-paperbtn') : '', btn('key-add', '加一个', 'lv-paperbtn'), btn('go:draw', '画风和开关', 'lv-paperbtn'))
        + (draw.relay && list.some(item => item.remembered) ? btn('key-forget', '忘掉这台设备上记的 key', 'lv-link') : '');
    return {
        html: section('draw', '生图', body),
        handlers: {
            'key-use': async id => {
                if (list.find(item => item.id === id)?.active) return;
                try { await draw.key.use(id); }
                catch (error) { showError(ctx, error); }
                repaint();
            },
            'key-edit': id => editSheet(ctx, list.find(item => item.id === id), repaint),
            'key-add': () => addSheet(ctx, repaint),
            'key-forget': async () => {
                try { await draw.key.forget(); ui.toast('已忘掉'); } catch (error) { showError(ctx, error); }
                repaint();
            },
            'key-test': async (_, button) => {
                const out = button.closest('[data-lines]').querySelector('[data-draw-result]');
                button.disabled = true;
                out.textContent = '';
                try { await withBusy(ctx, '正在问 NovelAI…', () => draw.key.check()); out.textContent = '这把能用。'; }
                catch (error) { out.textContent = `没通：${error?.message ?? '请稍后再试'}`; }
                finally { button.disabled = false; }
            },
        },
    };
}
