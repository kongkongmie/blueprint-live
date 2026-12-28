import { openGallery } from './backgrounds.js';
// 空明手札 · 个性化：日夜、配色、壁纸、气泡、字体与图标。
import { feedLabel } from '../../../src/apps/feed-view.js';
import { btn, esc, heading, label } from '../parts.js';
import { fonts } from '../materials.js';
import { openOwnFont, ownFontName } from './own-font.js';
import { playOpening } from '../opening.js';
import { looksSection } from './looks/index.js';
import { dock, unreadOf, wire, sw } from './shared.js';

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

    const looks = looksSection(ctx);
    const choices = (key, pairs) => pairs.map(([v, t]) => btn(`pref:${key}:${v}`, t, v === p[key] ? 'lv-choice lv-selected' : 'lv-choice')).join('');
    const row = (title, inner) => `<section class="lv-pref"><h3>${title}</h3><div class="lv-options">${inner}</div></section>`;
    const palette = [['blueprint', '跟随蓝图'], ['fern', '月台青'], ['plum', '梅子灰']];
    el.innerHTML = `${heading({ back: ctx.ui.backTo?.('home'), title: '外观', mode: theme.mode })}<div class="lv-diy lv-scroll"><div class="lv-preview"><div class="lv-previewart"></div><div class="lv-previewmeta">${label('实时预览')}<b>空明手札</b><span class="lv-example">我把地图带过去</span></div></div>`
        + `<section class="lv-pref"><h3>字号</h3>${sizeRow(p.text)}</section>`
        + sw('motion', '动态背景', '主屏星环、窗景壁纸和线下模式的窗景会动，关掉省电', p.dynamicSky !== false)
        + sw('online', '使用在线美化素材', p.onlineAssets === false ? '已关闭 · 使用系统宋体与内置线刻' : '字体与图库来自素材库，DiceBear 头像会发送聊天 ID 和名字', p.onlineAssets !== false)
        + row('自定义背景', [['home', '主屏壁纸'], ['chat', '聊天背景'], ['cover', esc(feedLabel(ctx.data, 'moments')) + '封面']].map(([key, title]) => btn('gallery:' + key, title, 'lv-paperbtn')).join(''))
        + `<section class="lv-pref lv-type"><h3>字体</h3>${fonts.map(f => btn(f.id === 'D' ? 'own-font' : 'pref:font:' + f.id, `<small>${f.id}</small>${esc(f.id === 'D' && p.font === 'D' && ownFontName(p) || f.name)}`, 'lv-choice' + (f.id === p.font ? ' lv-selected' : ''))).join('')}
            <p class="lv-note">A、B、C 第一次用要联网下载。D 可以传自己的字体文件，也可以填网络字体的网址。</p></section>`
        + row('日夜', choices('mode', [['follow', '跟随蓝图'], ['day', '日间'], ['night', '夜间']]))
        + `<section class="lv-pref"><h3>配色</h3><div class="lv-options">${palette.map(([v, t]) => btn(`pref:theme:${v}`, t, p.theme === v ? 'lv-choice lv-selected' : 'lv-choice')).join('')}</div>`
        + (p.theme === 'blueprint' ? `<div class="lv-options lv-subopts">${choices('blueprint', [['empty', '空明'], ['tide', '汐光']])}</div>` : '') + '</section>'
        + looks.html
        + row('图标', choices('icons', [['tile', '底板图标'], ['line', '线条图标']]))
        + `<p class="lv-note">主屏默认是星环，壁纸里能换。</p>${btn('opening', '再看一次开场', 'lv-paperbtn')}</div>${dock('diy', unreadOf(ctx))}`;
    wire(el, {
        ...looks.handlers,
        'own-font': () => openOwnFont(ctx),
        gallery: target => openGallery(ctx, target),
        opening: () => { ctx.ui.navigate('home'); if (!playOpening(ctx, { again: true })) ctx.ui.toast('开场要联网，也要开着动态背景才能放'); },
        motion: () => theme.updateAppearance({ dynamicSky: p.dynamicSky === false }),
        online: () => theme.updateAppearance({ onlineAssets: p.onlineAssets === false }),
        text: id => theme.updateAppearance({ text: id }),
        pref: arg => {
            const [k, ...rest] = arg.split(':');
            theme.updateAppearance({ [k]: rest.join(':') });
        },
    });
}
