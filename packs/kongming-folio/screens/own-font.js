// 外观 · 字体 D：上传的文件、网络字体的网址、设备自带的黑体，三选一。
import { btn, esc } from '../parts.js';
import { readFontLink, tryWebFont } from '../web-font.js';
import { showError, wire } from './shared.js';

const VIVO = 'https://developers.vivo.com/doc/d/314fa33cbaec4a93be351cd44757d9d9';

/** 外观页那一格写什么：选好了就写字体名。 */
export const ownFontName = p => p.fontFrom === 'file' ? p.fontFile.name : p.fontFrom === 'link' ? p.fontLink.name : '';

export function openOwnFont(ctx) {
    const { ui, theme, data } = ctx, p = theme.prefs;
    const from = p.font === 'D' ? p.fontFrom : '';
    const pick = (id, name, note) => btn('own:' + id, `<b>${esc(name)}</b><small>${note}</small>`, 'lv-choice' + (from === id ? ' lv-selected' : ''));
    ui.sheet(`<h2>自定义字体</h2>
        <div class="lv-ownfonts">${p.fontFile ? pick('file', p.fontFile.name, '上传的文件') : ''}${p.fontLink ? pick('link', p.fontLink.name, '网络字体') : ''}${pick('system', '系统自带黑体', '不用下载')}</div>
        ${data.importFont ? `<h3>上传字体文件</h3><label class="lv-paperbtn lv-fontfile">${p.fontFile ? '换一个文件' : '选文件'}<input type="file" accept=".ttf,.otf,.woff,.woff2" class="lv-filepick"></label>
        <p class="lv-note">ttf、otf、woff2 都行，最大 50 MB。存进酒馆后，电脑和手机都能用。想用 vivo Sans，去 <a href="${VIVO}" target="_blank" rel="noopener noreferrer">vivo 官网</a>下载解压，选里面的 vivoSans-Light。</p>` : ''}
        <form class="lv-formstack"><h3>用网络字体</h3><label class="lv-field">字体网址<input name="url" type="text" inputmode="url" autocomplete="off" maxlength="1000" value="${esc(p.fontLink?.url ?? '')}" placeholder="https://…/result.css"></label>
        <p class="lv-note">在 <a href="https://fonts.zeoseven.com/" target="_blank" rel="noopener noreferrer">ZeoSeven</a> 或 Google Fonts 挑一款，把它给的 CSS 地址或整段 @import 贴进来。字体文件的直链也行。每次打开手机都会去这个网址取字体${p.onlineAssets === false ? '，要先打开「使用在线美化素材」' : ''}。</p>
        <p class="lv-pin-feedback" role="status"></p><div class="lv-sheetactions">${btn('close', '关上', 'lv-paperbtn')}<button class="lv-primary">用这个网址</button></div></form>`, {
        ariaLabel: '自定义字体',
        wire: sheet => {
            const say = text => { sheet.querySelector('[role="status"]').textContent = text; };
            wire(sheet, { own: async id => {
                try { await theme.updateAppearance({ font: 'D', fontFrom: id }); ui.closeSheet(); } catch (error) { showError(ctx, error); }
            } }, {
                change: async event => {
                    const file = event.target.type === 'file' && event.target.files[0];
                    if (!file) return;
                    say('正在存字体，大的要等几秒…');
                    try {
                        await theme.updateAppearance({ fontFile: await data.importFont(file, p.fontFile), font: 'D', fontFrom: 'file' });
                        ui.closeSheet();
                    } catch (error) { say(error.message); }
                },
                submit: async event => {
                    const submit = event.target.querySelector('button.lv-primary');
                    if (submit.disabled) return;
                    const url = readFontLink(event.target.elements.url.value);
                    if (!url) { say('要一个 https 开头的网址。'); return; }
                    if (p.onlineAssets === false) { say('先在外观里打开「使用在线美化素材」。'); return; }
                    submit.disabled = true;
                    say('正在取字体…');
                    try {
                        const fontLink = await tryWebFont(sheet.ownerDocument, url);
                        if (!sheet.isConnected) return;
                        await theme.updateAppearance({ fontLink, font: 'D', fontFrom: 'link' });
                        ui.closeSheet();
                        ui.toast(`换成了「${fontLink.name}」`);
                    } catch (error) { say(error.message); }
                    finally { submit.disabled = false; }
                },
            });
        },
    });
}
