import { openGallery } from './backgrounds.js';
// 空明手札 · 个性化：日夜、配色、壁纸、气泡、字体与图标。
import { btn, esc, heading, label } from '../parts.js';
import { fonts } from '../materials.js';
import { dock, showError, unreadOf, wire, sw } from './shared.js';

const SIZES = [['s', '小'], ['m', '标准'], ['l', '大'], ['xl', '特大']];
/** 四个「字」按实际比例由小到大，选中哪个整台手机都跟着变。 */
const sizeRow = now => `<div class="lv-sizes" role="group" aria-label="字号">${SIZES.map(([id, name]) => btn('text:' + id, `<b data-size="${id}">字</b><small>${name}</small>`, id === now ? 'lv-selected' : '')).join('')}</div>`;

/** 聊天「···」里调字号：弹层开着就能看见后面的字在变。 */
export function openTextSize(ctx) {
    const { ui, theme } = ctx;
    ui.sheet(`<h2>字号</h2>${sizeRow(theme.prefs.text)}<p class="lv-note">整台手机一起变，外观里也能改。</p>${btn('close', '好了', 'lv-primary')}`, {
        ariaLabel: '字号',
        wire: sheet => wire(sheet, { text: async id => {
            await theme.updateAppearance({ text: id }); // 换外观会重画整页，弹层跟着关了，接着打开好继续试
            openTextSize({ ...ctx, theme: { ...theme, prefs: { ...theme.prefs, text: id } } });
        } }),
    });
}

export function diy(el, ctx) {
    const { theme } = ctx;
    const p = theme.prefs;

    const choices = (key, pairs) => pairs.map(([v, t]) => btn(`pref:${key}:${v}`, t, v === p[key] ? 'lv-choice lv-selected' : 'lv-choice')).join('');
    const row = (title, inner) => `<section class="lv-pref"><h3>${title}</h3><div class="lv-options">${inner}</div></section>`;
    const palette = [['blueprint', '跟随蓝图'], ['fern', '月台青'], ['plum', '梅子灰']];
    el.innerHTML = `${heading({ title: '外观', mode: theme.mode })}<div class="lv-diy lv-scroll"><div class="lv-preview"><div class="lv-previewart"></div><div class="lv-previewmeta">${label('实时预览')}<b>空明手札</b><span class="lv-example">我把地图带过去</span></div></div>`
        + `<section class="lv-pref"><h3>字号</h3>${sizeRow(p.text)}</section>`
        + sw('motion', '动态背景', '主屏星环、窗景壁纸和见面时的窗景会动，关掉省电', p.dynamicSky !== false)
        + sw('online', '使用在线美化素材', p.onlineAssets === false ? '已关闭 · 使用系统宋体与内置线刻' : '字体与图库来自素材库，DiceBear 头像会发送聊天 ID 和名字', p.onlineAssets !== false)
        + row('自定义背景', [['home', '主屏壁纸'], ['chat', '聊天背景'], ['cover', '朋友圈封面']].map(([key, title]) => btn('gallery:' + key, title, 'lv-paperbtn')).join(''))
        + `<section class="lv-pref lv-type"><h3>字体</h3>${fonts.filter(f => f.id !== 'E' || p.fontFile).map(f => btn('pref:font:' + f.id, `<small>${f.id}</small>${f.id === 'E' ? esc(p.fontFile.name) : f.name}`, 'lv-choice' + (f.id === p.font ? ' lv-selected' : ''))).join('')}
            ${ctx.data.importFont ? `<label class="lv-paperbtn lv-fontfile">${p.fontFile ? '换一个字体文件' : '导入字体文件（vivo Sans 走这里）'}<input type="file" accept=".ttf,.otf,.woff,.woff2"></label>` : ''}
            <p class="lv-note">A、B、C 第一次用要联网下载。${ctx.data.importFont ? 'vivo Sans 免费用，但不许别人转发文件，所以要自己从 <a href="https://developers.vivo.com/doc/d/314fa33cbaec4a93be351cd44757d9d9" target="_blank" rel="noopener noreferrer">vivo 官网</a>下载解压，选里面的 vivoSans-Light 或 Regular。存进酒馆后，电脑和手机都能用。' : 'D 用这台设备自带的黑体。'}</p></section>`
        + row('日夜', choices('mode', [['follow', '跟随蓝图'], ['day', '日间'], ['night', '夜间']]))
        + row('配色', palette.map(([v, t]) => btn(`pref:theme:${v}`, t, `lv-sw ${p.theme === v ? 'lv-selected' : ''}`)).join(''))
        + (p.theme === 'blueprint' ? `<div class="lv-options lv-subopts">${choices('blueprint', [['empty', '空明'], ['tide', '汐光']])}</div>` : '')
        + row('聊天气泡', choices('bubble', [['soft', '柔墨'], ['line', '细线'], ['solid', '实色']]))
        + row('图标', choices('icons', [['tile', '底板图标'], ['line', '线条图标']]))
        + `<p class="lv-note">主屏默认是星环，壁纸里能换。</p></div>${dock('diy', unreadOf(ctx))}`;
    wire(el, {
        gallery: target => openGallery(ctx, target),
        motion: () => theme.updateAppearance({ dynamicSky: p.dynamicSky === false }),
        online: () => theme.updateAppearance({ onlineAssets: p.onlineAssets === false }),
        text: id => theme.updateAppearance({ text: id }),
        pref: arg => {
            const [k, ...rest] = arg.split(':');
            theme.updateAppearance({ [k]: rest.join(':') });
        },
    });
    const picker = el.querySelector('.lv-fontfile input');
    if (picker) picker.onchange = async () => {
        const file = picker.files[0];
        if (!file) return;
        ctx.ui.toast('正在存字体，大的要等几秒…');
        try { await theme.updateAppearance({ fontFile: await ctx.data.importFont(file, p.fontFile), font: 'E' }); }
        catch (error) { showError(ctx, error); }
    };
}
