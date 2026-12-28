// 空明手札 · 开局页与人生列表。
import { currentLife, exportFileName, lifeDateText, lifeErrorText, lifeSourceText, startLife, stopClean, storyPending } from '../../../src/apps/life-view.js';
import { btn, esc, heading, icon, portrait } from '../parts.js';
import { pickStoryCard, storyScreen } from './life-story.js';
import { brainEntry } from './brain.js';
import { callMeInput, clearDraftIdentity, draftIdentity, openIdentity, saveCallMe, setDraftIdentity } from './identity.js';
import { lineRow, testLine } from './line-check.js';
import { openBrain, showError, wire } from './shared.js';
import { createOrbit, orbitTokens } from '../orbit.js';
import { playOpening } from '../opening.js';

const CARD_LIMIT = 60;
const fail = (ctx, error) => ctx.ui.toast(lifeErrorText(error));
const searches = new WeakMap(); // 重画（切日夜、进全屏）时保住搜索词

function openOrbit(el, { theme, ui }) {
    try {
        return createOrbit(el.ownerDocument, { mode: theme.mode, tokens: orbitTokens(el.closest('#bp-live-root')), isExpanded: ui.isExpanded, onLeave: ui.onLeave });
    } catch { return null; } // 没有 WebGL：只剩纸色
}

export function start(el, ctx, route) {
    if (storyScreen(el, ctx, route)) return;
    const { data, ui } = ctx;
    const first = !!ui.life?.needsStart();
    let cards = null; // null = 读取中
    let cardError = false;
    const forStory = route?.path?.startsWith('start/story'); // 选聊天、确认页没有选好角色时也退回这里
    const picking = forStory || route?.path === 'start/card';
    let needle = picking ? searches.get(data) ?? '' : '';
    let working = false;
    let alive = true;
    ui.onLeave(() => { alive = false; });
    ui.onRefresh(() => {}); // 别让时钟之类的刷新冲掉正在输入的搜索词

    const top = () => {
        if (picking) return heading({ back: 'start', title: '挑一张角色卡', mode: ctx.theme.mode });
        return first ? '' : heading({ back: 'lives', title: '', mode: ctx.theme.mode });
    };
    const list = () => {
        if (cardError) return `<div class="lv-life-state"><p>角色卡读取失败</p>${btn('retry', '再试一次', 'lv-paperbtn')}</div>`;
        if (!cards) return '<div class="lv-life-state" role="status"><p>正在读取角色卡…</p></div>';
        if (!cards.length && data.capabilities?.localTools) return '<div class="lv-life-state"><button class="lv-btn lv-paperbtn" data-local-book="cards">导入角色卡</button></div>';
        if (!cards.length) return '<div class="lv-life-state"><p>酒馆里还没有角色卡</p></div>';
        const word = needle.trim().toLowerCase();
        const found = cards.map((card, index) => ({ card, index })).filter(({ card }) => !word || card.name.toLowerCase().includes(word));
        if (!found.length) return '<div class="lv-life-state"><p>没有这个名字</p></div>';
        return found.slice(0, CARD_LIMIT).map(({ card, index }) => btn(`use:${index}`,
            `${portrait({ id: card.avatar, name: card.name }, '', card.avatarUrl)}<b>${esc(card.name)}</b>${icon('right', 15)}`, 'lv-life-card')).join('')
            + (found.length > CARD_LIMIT ? `<p class="lv-life-more">还有 ${found.length - CARD_LIMIT} 张，搜名字找</p>` : '');
    };
    const orbit = picking ? null : openOrbit(el, ctx);
    const paint = () => {
        if (picking) {
            el.innerHTML = `${top()}<div class="lv-folio lv-scroll lv-life-pick"><label class="lv-search">${icon('search', 17)}<input type="search" data-card-search aria-label="搜索角色卡" placeholder="搜名字" value="${esc(needle)}"></label><div data-cards>${list()}</div></div>`;
            return;
        }
        const way = ([act, title, desc, book], i) => `<button type="button" class="lv-btn lv-life-way" ${book ? `data-local-book="${book}"` : `data-act="${act}"`}><i>0${i + 1}</i><span><b>${title}</b><small>${desc}</small></span>${icon('arrow', 19)}</button>`;
        const ways = [['empty', '从零开始', '从空白开始，自己添加联系人。'],
            ...(data.capabilities?.localTools ? [['', '自己写一位', '名字和性格由你来写。', 'write'], ['', '用一张角色卡', '从酒馆角色卡开始。', 'cards']] : [['card', '用一张角色卡', '从酒馆角色卡开始。']]),
            ...(data.capabilities?.floor === false ? [] : [['story', '从某段剧情接着过', '接着已有的酒馆聊天继续。']])];
        const line = lineRow(ctx, 'settings/api/begin');
        const who = me();
        const head = (title, en) => `<h2>${title}<small lang="en">${en}</small></h2>`;
        el.innerHTML = `<div class="lv-startscene"></div>${top()}<div class="lv-folio lv-scroll lv-life-start">
            <header><p class="lv-start-brand" lang="en">Blueprint<em>LIVE</em></p><p>人生手札 / 序章</p><h1>欢迎使用<br><strong>蓝图<em lang="en">Live</em>系统</strong></h1><p>和角色聊日常，用线下模式写故事。</p></header>
            <p class="lv-start-line" lang="en">Your story starts here<i>✳</i></p>
            <section class="lv-start-line-row">${line}</section>
            <section>${head('选择你的起点', 'Start a life')}${ways.map(way).join('')}</section>
            <section class="lv-start-me">${head('我的身份', 'Profile')}${data.brain ? `<label class="lv-start-name"><span><b>怎么称呼你</b><small>你本人，不是故事里的角色</small></span>${callMeInput(data.brain.get().callMe)}</label>` : ''}${btn('identity', `${portrait('me', '', who.avatar || '')}<span><b>${esc(who.name || '还没有名字')}</b><small>这段人生里的我，点开可改</small></span>${icon('right', 17)}`, 'lv-life-me', '我的身份')}</section></div>`;
        if (orbit) el.querySelector('.lv-startscene').append(orbit); // 改身份会重画页面，画布接着用，不重翻
        playOpening(ctx);
    };
    const me = () => draftIdentity(data) ?? data.tavernIdentity();
    const create = async card => {
        if (working) return;
        working = true;
        const done = ui.busy('正在准备手机…');
        try {
            await startLife(data, card, draftIdentity(data));
            clearDraftIdentity(data);
            ui.life?.started();
            ui.navigate('home');
        } catch (error) { fail(ctx, error); }
        finally { working = false; done(); }
    };
    const loadCards = async () => {
        cardError = false;
        cards = null;
        paint();
        try { cards = await data.listCards(); }
        catch { cardError = true; }
        if (alive) paint();
    };
    paint();
    if (picking) loadCards();
    wire(el, {
        identity: () => openIdentity(ctx, { draft: me(), onSaved: who => { setDraftIdentity(data, who); paint(); } }),
        'test-line': (_, button) => testLine(ctx, button),
        empty: () => create(null),
        card: () => { searches.delete(data); ui.navigate('start/card'); },
        story: () => { searches.delete(data); ui.navigate('start/story'); },
        retry: loadCards,
        use: async index => {
            if (working) return;
            if (forStory) return pickStoryCard(ctx, cards[Number(index)]);
            let card;
            try { card = await data.readCard(cards[Number(index)].avatar); }
            catch (error) { return fail(ctx, error); }
            return create(card);
        },
    }, {
        change: e => { if (e.target.name === 'callMe') saveCallMe(data, e.target.value).catch(error => showError(ctx, error)); },
        input: e => {
            if (!e.target.matches('[data-card-search]')) return;
            needle = e.target.value;
            searches.set(data, needle);
            el.querySelector('[data-cards]').innerHTML = list();
        },
    });
}

export function lives(el, ctx) {
    const { data, ui } = ctx;
    let working = false;

    const meta = life => `${esc(data.capabilities?.localTools && life.source?.type === 'card' && !life.source.avatar ? '手写' : lifeSourceText(life.source))}${life.me ? `<span>我是 ${esc(life.me)}</span>` : ''}<span>${esc(lifeDateText(life.createdAt))}</span>`;
    const resume = life => {
        const status = storyPending(data, life.lifeId);
        if (!status) return '';
        return btn(`resume:${life.lifeId}`, `${status.phase === 'running' ? '正在整理剧情…' : '继续整理剧情'}${icon('right', 13)}`, 'lv-life-resume');
    };
    const manage = life => btn(`manage:${life.lifeId}`, icon('edit', 16), 'lv-iconbtn lv-life-manage', `管理「${life.name}」`);
    const paint = () => {
        let all;
        try { all = data.lives.list(); }
        catch (error) {
            el.innerHTML = `${heading({ title: '人生列表', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll"><div class="lv-life-state"><p>${esc(lifeErrorText(error))}</p></div></div>`;
            return;
        }
        const here = currentLife(data)?.lifeId ?? all.find(life => life.active)?.lifeId;
        const current = all.find(life => life.lifeId === here);
        const others = all.filter(life => life !== current).sort((a, b) => b.createdAt - a.createdAt);
        const hero = current ? `<section class="lv-life-now">${btn(`switch:${current.lifeId}`, `<small>当前</small><h2>${esc(current.name)}</h2><p>${meta(current)}</p>`, 'lv-life-open')}${manage(current)}${resume(current)}</section>` : '';
        const rows = others.map(life => `<div class="lv-life-row">${btn(`switch:${life.lifeId}`, `<b>${esc(life.name)}</b><small>${meta(life)}</small>`, 'lv-life-open')}${manage(life)}${resume(life)}</div>`).join('');
        const brain = data.brain ? brainEntry(ctx) : '';
        el.innerHTML = `${heading({ title: '人生列表', mode: ctx.theme.mode })}<div class="lv-folio lv-scroll lv-life-list">${brain}${data.capabilities?.localTools ? '<div class="lv-life-actions"><button class="lv-btn lv-paperbtn" data-local-book="cards">角色卡库</button><button class="lv-btn lv-paperbtn" data-local-book="backup">整机备份</button></div>' : ''}${hero}${rows}${all.length ? '' : '<div class="lv-life-state"><p>还没有人生</p></div>'}`
            + `<div class="lv-life-actions">${btn('new', `${icon('plus', 15)} 新的人生`, 'lv-primary')}<label class="lv-btn lv-paperbtn">${data.capabilities?.localTools ? '导入单段人生' : '导入备份'}<input type="file" accept=".json,application/json" data-life-import class="lv-filepick"></label></div></div>`;
    };

    const run = async (text, task) => {
        if (working) return false;
        working = true;
        const done = ui.busy(text);
        try { await task(); return true; }
        catch (error) { fail(ctx, error); return false; }
        finally { working = false; done(); }
    };

    const rename = life => ui.sheet(`<h2>改名</h2><form class="lv-inlineform"><input name="name" maxlength="24" aria-label="人生名字" value="${esc(life.name)}"><button class="lv-primary">保存</button></form><div class="lv-sheetactions">${btn('close', '取消')}</div>`, {
        ariaLabel: '改名',
        wire: (sheet, close) => wire(sheet, {}, {
            submit: async e => {
                const name = e.target.elements.name.value;
                if (await run('正在保存…', () => data.lives.rename(life.lifeId, name))) { close(); paint(); }
            },
        }),
    });
    const confirmRemove = life => ui.sheet(`<h2>删除「${esc(life.name)}」？</h2><p>联系人和聊天都会删掉。删之前会下载一份备份。</p><div class="lv-sheetactions">${btn('close', '留着', 'lv-paperbtn')}${btn('remove', '删除', 'lv-primary lv-life-danger')}</div>`, {
        ariaLabel: '确认删除',
        wire: (sheet, close) => wire(sheet, {
            remove: () => run('正在删除…', async () => {
                if (storyPending(data, life.lifeId)) await stopClean(data, life.lifeId);
                const { json } = await data.lives.remove(life.lifeId, { confirm: true });
                ui.download(exportFileName(life.name), json);
                close();
                // 删掉当前这段时内核会换到另一段并回主屏，这里回到列表；删光了就回开局页。
                if (data.lives.list().length) ui.navigate('lives');
                else ui.life?.restart();
                ui.toast('已删除，备份已下载');
            }),
        }),
    });
    const openManage = id => {
        const life = data.lives.list().find(item => item.lifeId === id);
        if (!life) { fail(ctx, { code: 'LIFE_MISSING' }); return paint(); }
        ui.sheet(`<h2>${esc(life.name)}</h2><div class="lv-life-menu">${btn('rename', '改名')}${btn('export', '导出备份')}${btn('delete', '删除', 'lv-life-danger')}</div><div class="lv-sheetactions">${btn('close', '完成', 'lv-paperbtn')}</div>`, {
            ariaLabel: '管理人生',
            wire: (sheet, close) => wire(sheet, {
                rename: () => rename(life),
                delete: () => confirmRemove(life),
                export: () => run('正在导出…', async () => {
                    ui.download(exportFileName(life.name), await data.lives.export(life.lifeId));
                    close();
                }),
            }),
        });
    };
    const preview = async file => {
        let json, info;
        try {
            json = await file.text();
            if (json.slice(0, 200).includes('blueprint-live-device')) return ui.toast('这是整机备份，请到「设置 → 高级 → 存档与备份」导入');
            info = data.lives.preview(json);
        } catch (error) { return fail(ctx, error); }
        ui.sheet(`<h2>导入「${esc(info.name)}」？</h2><p>${info.contacts} 位联系人 · ${info.messages} 条消息${info.archives ? ` · ${info.archives} 包归档` : ''}</p><div class="lv-sheetactions">${btn('close', '取消', 'lv-paperbtn')}${btn('import', '导入', 'lv-primary')}</div>`, {
            ariaLabel: '确认导入',
            wire: (sheet, close) => wire(sheet, {
                import: () => run('正在导入…', async () => {
                    await data.lives.import(json);
                    close();
                    paint();
                    ui.toast('已导入');
                }),
            }),
        });
    };

    paint();
    wire(el, {
        brain: who => openBrain(ctx, 'lives', who || 'brain'),
        switch: async id => {
            if (id === currentLife(data)?.lifeId) return ui.navigate('home');
            return run('正在翻开…', () => data.context.enterLife(id));
        },
        manage: openManage,
        resume: async id => {
            if (id !== currentLife(data)?.lifeId && !await run('正在翻开…', () => data.context.enterLife(id))) return;
            ui.navigate('start/clean');
        },
        new: () => ui.navigate('start'),
    }, {
        change: e => {
            const file = e.target.matches('[data-life-import]') ? e.target.files?.[0] : null;
            e.target.value = '';
            if (file) return preview(file);
        },
    });
    ui.onRefresh(paint);
    ctx.on?.('lifeStory:clean', paint);
}
