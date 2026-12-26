// 空明手札 · 主屏每日两张卡：每日一读、TA 的心声。卡面在主屏格子里，点开是全文。
import { shownName } from '../../../src/apps/kit.js';
import { btn, esc, icon, portrait } from '../parts.js';
import { openBrain, showError, wire } from './shared.js';

const TITLES = { read: '今天看点什么', heart: '心声' };
const WAIT = { read: '主脑正在挑…', heart: '正在听…' };
const lines = text => text.split('\n').map(line => `<p>${esc(line)}</p>`).join('');
const face = (data, contact) => portrait(contact, '', data.getContactAvatar?.(contact.id) ?? '');
const shell = (kind, inner) => btn('daily:' + kind, inner, 'lv-hdaily');

/** 主屏格子里的卡面；此刻没什么可看就是 null。 */
export function dailyCard({ data }, kind) {
    const state = data.daily?.get()[kind];
    if (!state) return null;
    const { busy, error, card } = state, contact = card?.contactId && data.getContact(card.contactId);
    if (busy) return { html: shell(kind, `<small>${TITLES[kind]}</small><p class="lv-hempty">${WAIT[kind]}</p>`).replace('<button ', '<button disabled ') };
    if (card && kind === 'read') return { html: shell(kind, `<small>${card.source ? '今天的新闻' : '今天的小知识'}</small><b>${esc(card.title)}</b><p>${esc(card.text.replace(/\n/g, ' '))}</p>`) };
    if (contact) return { html: shell(kind, `<small>${face(data, contact)}<span>${esc(shownName(contact))}的心声</span></small><p>${esc(card.text.replace(/\n/g, ' '))}</p>`) };
    return error ? { html: shell(kind, `<small>${TITLES[kind]}</small><p class="lv-hempty">没写出来，点一下再试</p>`) } : null;
}

/** 点了卡片：有内容就看全文，没写成就再试一次。 */
export function openDaily(ctx, kind) {
    const { data, ui } = ctx, state = data.daily.get()[kind], { card } = state;
    const write = again => data.daily.write(kind, { again }).catch(error => { if (error?.kind !== 'cancelled') showError(ctx, error); });
    if (!card) return void write(false);
    const contact = kind === 'heart' ? data.getContact(card.contactId) : null;
    if (kind === 'heart' && !contact) return;
    const body = contact ? `<header>${face(data, contact)}<h2>${esc(shownName(contact))}</h2></header><div class="lv-dailytext" data-heart>${lines(card.text)}</div><p class="lv-note">TA 不知道你看见了。</p>`
        : `<h2>${esc(card.title)}</h2><div class="lv-dailytext">${lines(card.text)}</div><p class="lv-note">${esc(state.by)}写的${card.url ? ` · 来自${esc(card.source)} <a href="${esc(card.url)}" target="_blank" rel="noopener noreferrer">看原文</a>` : '小知识，要紧的事请再查一下。'}</p>`;
    ui.sheet(`<div class="lv-dailysheet">${body}<div class="lv-sheetactions">${ctx.isEnabled() ? btn('again', `${icon('refresh', 15)}${contact ? state.people > 1 ? '换一位' : '再听一句' : '换一条'}`, 'lv-paperbtn') : btn('close', '关闭', 'lv-paperbtn')}${ctx.isEnabled() ? btn('talk', contact ? '去找 TA' : `和${esc(state.by)}聊聊`, 'lv-primary') : ''}</div></div>`, {
        ariaLabel: contact ? `${shownName(contact)}的心声` : TITLES.read,
        wire: (sheet, close) => wire(sheet, {
            again: () => { close(); void write(true); },
            talk: () => { close(); if (contact) ui.navigate(`chat/${contact.id}`); else void openBrain(ctx, 'home'); },
        }),
    });
}

/** 主屏打开时：放着哪张就写哪张。 */
export const startDaily = ({ data, isEnabled }, layout) => {
    if (isEnabled()) data.daily?.open(layout.pages.flat().map(item => item.kind));
};
/** 写好了只换那一格；格子还没出现（或该收起）才整页重画。 */
export function watchDaily(el, ctx, env) {
    ctx.on?.('daily:changed', () => {
        for (const kind of ['read', 'heart']) {
            const cell = el.querySelector(`.lv-cell[data-kind=${kind}]`), drawn = dailyCard(env, kind);
            if (cell && drawn) cell.innerHTML = drawn.html;
            else if (!!cell !== !!drawn && env.layout.pages.flat().some(item => item.kind === kind)) return ctx.ui.refresh();
        }
    });
}
