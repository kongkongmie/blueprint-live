import { cardPeopleHint, pickWorldCardPeople } from './world-card-people.js';
import { openDossier } from './dossier.js';
import { openCleanReview } from './dossier-review.js';
import { appendMermaidRelation, renderMermaidSVG } from '../../../src/ui/mermaid-lite.js';
import { buildCleanPlanFromSelection, buildProfileDeckView, CARD_KIND_META, DECK_SOFT_TOKENS, estimateTextTokens, fieldRole, filterWorldBookEntries, loreKey } from '../../../src/apps/profile-deck-view.js';
import { CLEAN_SECTIONS, defaultBookNames, loreRole, shownName } from '../../../src/apps/kit.js';
import { btn, esc } from '../parts.js';
import { chip, showError, sub, sw, wire } from './shared.js';

const paper = (act, text) => btn(act, text, 'lv-paperbtn');
const primary = (act, text) => btn(act, text, 'lv-smallprimary');
const line = text => `<div class="lv-deck-meta">${esc(text)}</div>`;
const tokens = entry => entry.estTokens ?? estimateTextTokens(entry.content);
const unavailable = '设定卡组尚未就绪，请更新扩展后重试';
const graphCard = c => c.kind === 'relations' || c.format === 'mermaid';
const summary = v => `${v.cardCount} 张卡 · 已启用 ${v.enabledCount} 张 · 约 ${v.totalTokens} token`;
const cleanLabel = v => v.deck.cleanedAt || v.deck.cleanFailed ? '重新整理' : '整理设定卡';

export function profileDeckSummary(data, id) {
    const v = buildProfileDeckView(data, id);
    const tip = v.tokenGuide?.heavy
        ? line('当前设定偏重（不设上限，仍会完整发送）；想回复更快，可在卡组里关掉部分条目。')
        : '';
    return `<section class="lv-deck-intro${v.deck.cleanedAt ? '' : ' lv-deck-pending'}"><b>设定卡组</b>${line(v.deck.cleanedAt ? summary(v) : `还没整理过 · 约 ${v.totalTokens} token`)}${tip}
        <div class="lv-deck-actions">${primary('open-deck', '打开设定卡组')}${paper('open-dossier', '手机资料')}${paper('profile-clean', cleanLabel(v))}${paper('profile-lore', '插世界书')}</div></section>`;
}

function cardHTML(card, i, view) {
    const kind = Object.hasOwn(CARD_KIND_META, card.kind) ? CARD_KIND_META[card.kind] : CARD_KIND_META.custom;
    const source = card.loreRef?.book || card.sources?.map(s => s.book || s.title || s.type).filter(Boolean).join('、') || '手动编写';
    const preview = graphCard(card) ? renderMermaidSVG(card.content).html : `<div class="lv-deck-copy">${esc(card.content.slice(0, 220))}</div>`;
    return `<article class="lv-deck-card">${chip(kind)}
        ${sw(`deck-toggle:${i}`, card.title || kind, `${source} · 约 ${card.tokens} token`, card.enabled !== false, view.fallback)}
        ${preview}${card.note ? line(card.note) : ''}
        <div class="lv-deck-actions">${paper(`deck-edit:${i}`, '编辑')}
        ${i ? paper(`deck-up:${i}`, '上移') : ''}${i + 1 < view.cardCount ? paper(`deck-down:${i}`, '下移') : ''}
        ${card.kind === 'lore_entry' ? paper(`deck-sync:${i}`, '同步原文') : ''}
        ${view.fallback ? line('档案预览 · 编辑保存为设定卡') : paper(`deck-delete:${i}`, '删除')}</div></article>`;
}

function editCard(ctx, card, back, save) {
    const graph = graphCard(card);
    const quick = graph ? `<div data-graph>${renderMermaidSVG(card.content).html}</div>
        <section class="lv-deck-quick">${sub('快捷加一条关系')}
        <div class="lv-deck-pair"><label class="lv-field">人物 A<input name="from" placeholder="沈既白"></label>
        <label class="lv-field">人物 B<input name="to" placeholder="我"></label>
        <label class="lv-field">关系<input name="label" placeholder="青梅竹马"></label>
        <label class="lv-field">线型<select name="style"><option value="solid">实线</option><option value="dashed">虚线</option><option value="both">双向</option></select></label></div>
        ${paper('deck-add-edge', '加入图里')}</section>` : '';
    ctx.ui.sheet(`<h2>编辑设定卡</h2><form class="lv-deck-editor">
        <label class="lv-field">卡片标题<input name="title" required value="${esc(card.title)}"></label>${quick}
        <label class="lv-field">${graph ? 'Mermaid 源码' : '正文'}<textarea name="content" rows="${graph ? 5 : 9}" required>${esc(card.content)}</textarea></label>
        <label class="lv-field">${graph ? '关系注记' : '备注'}<textarea rows="2" name="note">${esc(card.note)}</textarea></label>
        <div class="lv-sheetactions">${paper('deck-cancel', '取消')}<button class="lv-primary">保存卡片</button></div></form>`, {
        ariaLabel: '编辑设定卡', wire: s => {
            const field = name => s.querySelector(`[name="${name}"]`);
            const preview = value => { s.querySelector('[data-graph]').innerHTML = renderMermaidSVG(value).html; };
            wire(s, {
                'deck-cancel': back,
                'deck-add-edge': () => {
                    const from = field('from').value.trim(), to = field('to').value.trim();
                    if (!from || !to) return showError(ctx, '请填上两个人物的名字');
                    const box = field('content');
                    box.value = appendMermaidRelation(box.value, { from, to, label: field('label').value, style: field('style').value });
                    preview(box.value);
                    field('label').value = field('to').value = '';
                },
            }, {
                input: e => { if (graph && e.target.name === 'content') preview(e.target.value); },
                submit: e => {
                    const { title, content, note } = e.target.elements;
                    if (!title.value.trim() || !content.value.trim()) return showError(ctx, '请填写标题和内容');
                    return save(s, { ...card, title: title.value.trim(), content: content.value, note: note.value, updatedAt: Date.now() });
                },
            });
        },
    });
}

export function openProfileDeckSheet(ctx, contactId, { onBack, onUpdated } = {}) {
    const { data, ui } = ctx;
    let busy = false, scroll = 0;
    const paint = () => {
        const v = buildProfileDeckView(data, contactId);
        const cards = v.deck.cards;
        const done = () => { onUpdated?.(); paint(); };
        const change = async (sheet, action) => {
            if (busy) return;
            busy = true;
            try {
                if (!await action()) throw new Error(unavailable);
                if (sheet.isConnected !== false) done();
            } catch (e) { showError(ctx, e); }
            finally { busy = false; }
        };
        const edit = card => editCard(ctx, card, paint, (s, next) => change(s, () => data.upsertDeckCard?.(contactId, next)));
        const heavyTitle = v.tokenGuide?.heaviestTitle ? `，其中「${esc(v.tokenGuide.heaviestTitle)}」占约 ${v.tokenGuide.heaviestTokens} token` : '';
        const deckGuide = v.tokenGuide?.heavy
            ? `<aside class="lv-token-guide"><b>当前设定约 ${v.totalTokens} token（不设上限，仍会完整发送）</b><p>已启用设定偏重${heavyTitle}；想回复更快，可以关掉几张卡或精简内容。</p></aside>`
            : '';
        ui.sheet(`<h2>设定卡组</h2><section class="lv-deck-intro${v.deck.cleanedAt ? '' : ' lv-deck-pending'}"><b>${esc(summary(v))}</b>${line(v.comparison || '只带上已启用的卡片去聊天。')}
            <div class="lv-deck-actions">${primary('deck-clean', `✧ ${cleanLabel(v)}`)}${paper('deck-dossier', '手机资料')}${paper('deck-lore', '+ 插入世界书条目')}${paper('deck-new', '+ 新建自定义卡')}</div></section>
            ${deckGuide}
            ${cards.map((c, i) => cardHTML(v.cards[i], i, v)).join('') || line('还没有设定卡。可以从角色卡开始，也可以自己写。')}
            <div class="lv-sheetactions">${onBack ? paper('deck-back', '返回档案') : ''}${btn('close', '完成', 'lv-primary')}</div>`, {
            ariaLabel: '设定卡组', wire: s => {
                s.scrollTop = scroll;
                const move = (i, dir) => change(s, () => data.moveDeckCard?.(contactId, cards[i].id, dir));
                const actions = {
                    'deck-back': onBack,
                    'deck-clean': () => openCardCleanSheet(ctx, contactId, { onDone: done, onCancel: paint }),
                    'deck-dossier': () => openDossier(ctx, { contactId, onBack: paint }),
                    'deck-lore': () => openLoreInsertSheet(ctx, contactId, { onBack: paint, onInserted: done }),
                    'deck-new': () => edit({ id: `card-custom-${Date.now()}`, kind: 'custom', title: '', content: '', note: '',
                        format: 'text', copyMode: 'verbatim', enabled: true, sources: [], loreRef: null }),
                    'deck-edit': i => edit(cards[i]),
                    'deck-toggle': i => change(s, () => data.upsertDeckCard?.(contactId, { ...cards[i], enabled: cards[i].enabled === false })),
                    'deck-up': i => move(i, 'up'), 'deck-down': i => move(i, 'down'),
                    'deck-sync': i => change(s, () => data.refreshLoreCard?.(contactId, cards[i].id)),
                    'deck-delete': i => ui.sheet(`<h2>删除这张设定卡？</h2>${line(cards[i].title)}<div class="lv-sheetactions">${paper('deck-keep', '保留')}${primary('deck-remove', '确认删除')}</div>`, {
                        ariaLabel: '确认删除', wire: box => wire(box, { 'deck-keep': paint,
                            'deck-remove': () => change(box, () => data.removeDeckCard?.(contactId, cards[i].id)) }),
                    }),
                };
                wire(s, Object.fromEntries(Object.entries(actions).map(([op, fn]) => [op, i => {
                    if (busy) return;
                    scroll = s.scrollTop;
                    return fn?.(i);
                }])));
            },
        });
    };
    paint();
}

function roleButtons(index, role, kind = 'field') {
    const labels = ['优先人设', '纳入整理', '跳过'];
    return `<div class="lv-clean-roles">${['persona', 'world', 'ignore'].map((value, i) =>
        `<button type="button" class="lv-btn lv-paperbtn" aria-pressed="${value === role}" data-act="${kind}-${value}:${index}">${labels[i]}</button>`).join('')}</div>`;
}

function bookOptions(catalog) {
    const books = new Map();
    const add = (name, label) => { if (name && !books.has(name)) books.set(name, label); };
    const bound = catalog.boundBooks ?? [];
    for (const b of bound) if (['char', 'char_primary', 'char_extra', 'character', 'avatar'].includes(b.scope)) add(b.name, b.label || '角色绑定');
    add(catalog.embeddedBook?.name, '卡内嵌');
    for (const b of bound) add(b.name, b.scope === 'chat' ? '聊天绑定' : b.label || '角色绑定');
    for (const name of catalog.allBooks ?? []) add(name, '全局');
    return [...books];
}

function createPicker(ctx, catalog, clean) {
    const books = bookOptions(catalog);
    const worldBookCache = new Map(), loreSelections = new Map(), selected = new Map();
    const defaults = defaultBookNames(catalog);
    const loading = new Map();
    const embedded = catalog.embeddedBook;
    if (embedded) worldBookCache.set(embedded.name, embedded.entries);
    let book = books[0]?.[0], query = '', visible = [], error = '', revision = 0;
    const key = e => loreKey(book, e.uid);
    const list = () => {
        visible = [];
        if (error) return line(error) + paper('lore-retry', '重新读取');
        if (!worldBookCache.has(book)) return line('正在读取世界书…');
        visible = filterWorldBookEntries(worldBookCache.get(book), query);
        return visible.map((e, i) => {
            const heading = `<b>${esc(e.title || `条目 ${e.uid}`)}</b>${e.constant ? chip('常驻') : ''}${e.disabled ? chip('已停用') : ''}`;
            const info = line([e.keys?.join('、'), `${e.chars ?? e.content.length} 字`, `约 ${tokens(e)} token`].filter(Boolean).join(' · '));
            if (clean) return `<section class="lv-clean-row">${heading}${info}${roleButtons(i, loreSelections.get(key(e)) ?? loreRole(defaults, book, e, !!catalog.kind), 'lore')}</section>`;
            return `<label class="lv-lore-entry"><input type="checkbox" name="entry" value="${i}" ${selected.has(key(e)) ? 'checked' : ''}><span>${heading}${info}</span></label>`;
        }).join('') || line(query ? '没有匹配条目，换个关键词试试。' : '这本世界书还没有条目。');
    };
    const html = () => !book ? line('没有可选的世界书。') : `
        <label class="lv-field">选择世界书<select name="book">${books.map(([name, label]) => `<option value="${esc(name)}" ${book === name ? 'selected' : ''}>${esc(label)} · ${esc(name)}</option>`).join('')}</select></label>
        <label class="lv-field">搜索条目<input type="search" name="query" value="${esc(query)}" placeholder="标题、关键词或正文"></label>
        <div class="lv-lore-list" data-entries>${list()}</div>`;
    function fetchBook(name) {
        if (worldBookCache.has(name)) return Promise.resolve();
        if (!loading.has(name)) {
            loading.set(name, Promise.resolve().then(() => ctx.data.readWorldBookEntries?.(name)).then(result => {
                if (!result?.entries) throw new Error(unavailable);
                worldBookCache.set(name, result.entries);
            }).finally(() => loading.delete(name)));
        }
        return loading.get(name);
    }
    function bind(s, update) {
        const refresh = () => {
            const box = s.querySelector('[data-entries]');
            if (box) box.innerHTML = list();
        };
        const load = async () => {
            const name = book, request = ++revision;
            error = '';
            refresh();
            if (!name || worldBookCache.has(name)) return;
            try {
                await fetchBook(name);
            } catch (e) {
                if (revision === request) error = `读取失败，${e.message || '请检查世界书'}`;
            }
            if (revision === request && s.isConnected !== false) { refresh(); update(); }
        };
        if (book && !worldBookCache.has(book)) void load();
        if (clean) void Promise.allSettled([...defaults].map(fetchBook)).then(() => {
            if (s.isConnected !== false) update();
        });
        return {
            actions: { 'lore-retry': load },
            input: ({ target }) => { if (target.name === 'query') { query = target.value; refresh(); } },
            change: ({ target }) => {
                if (target.name === 'book') {
                    book = target.value;
                    query = s.querySelector('[name="query"]').value = '';
                    return load();
                }
                if (target.name === 'entry') {
                    const e = visible[target.value];
                    if (target.checked) selected.set(key(e), { book, uid: String(e.uid), title: e.title, content: e.content, keys: e.keys, constant: e.constant });
                    else selected.delete(key(e));
                    update();
                }
            },
        };
    }
    return { html, bind, worldBookCache, loreSelections, selected, setRole: (i, role) => loreSelections.set(key(visible[i]), role) };
}

function getCatalog(ctx, id) {
    try {
        if (ctx.isEnabled?.() === false) throw new Error('请先开启蓝图 Live');
        const catalog = ctx.data.getCardSourceCatalog?.(id);
        if (!catalog) throw new Error(unavailable);
        return catalog;
    } catch (e) { showError(ctx, e); }
}

export function openLoreInsertSheet(ctx, contactId, { onBack, onInserted } = {}) {
    const catalog = getCatalog(ctx, contactId);
    if (!catalog) return;
    const baseTokens = buildProfileDeckView(ctx.data, contactId).totalTokens;
    const picker = createPicker(ctx, catalog, false);
    const entries = () => [...picker.selected.values()];
    const footer = () => {
        const added = entries().reduce((n, e) => n + tokens(e), 0);
        const nextTotal = baseTokens + added;
        const tip = added > 0 && nextTotal > DECK_SOFT_TOKENS
            ? line(`插入后启用设定约 ${nextTotal} token（不设上限，会完整发送；偏重时可随时在卡组里单条关掉）`)
            : '';
        return `${line(`已选 ${picker.selected.size} 条 · 预计增加 ${added} token`)}${tip}
        <div class="lv-deck-actions">${paper('lore-back', '返回')}${primary('lore-insert', `插入选中的 ${picker.selected.size} 条为卡片`)}</div>`;
    };
    ctx.ui.sheet(`<h2>插入世界书条目</h2>${picker.html()}<footer class="lv-deck-footer" aria-live="polite">${footer()}</footer>`, {
        ariaLabel: '插入世界书条目', wire: (s, close) => {
            const controls = picker.bind(s, () => { s.querySelector('footer').innerHTML = footer(); });
            let busy = false;
            wire(s, {
                ...controls.actions, 'lore-back': onBack || (() => close()),
                'lore-insert': async () => {
                    if (busy) return;
                    if (!picker.selected.size) return showError(ctx, '请先勾选条目');
                    busy = true;
                    try {
                        const deck = await ctx.data.insertLoreEntries?.(contactId, entries());
                        if (!deck) throw new Error(unavailable);
                        if (s.isConnected === false) return;
                        if (onInserted) onInserted(deck); else openProfileDeckSheet(ctx, contactId);
                    } catch (e) { showError(ctx, e); }
                    finally { busy = false; }
                },
            }, controls);
        },
    });
}

export function cardCleanProtectionText(state) {
    if (!state) return '未读取到主脑抗外审状态';
    const mode = ({ 'single-shot': '单次', off: '关' })[state.mode] ?? '未知';
    const note = [state.mmdb && 'MMDB 接管', state.nonGemini && '非 Gemini 模型'].filter(Boolean).join(' · ');
    return `主脑输入抗外审：${mode} · 输出抗截断：${state.outputEnabled ? '开' : '关'}${note ? ` · ${note}` : ''}`;
}

export function openCardCleanSheet(ctx, contactId, { onDone, onCancel, firstRun = false } = {}) {
    const { data, ui } = ctx;
    const catalog = getCatalog(ctx, contactId);
    if (!catalog) return;
    const fields = catalog.fields ?? [];
    const fieldsRoleMap = new Map(fields.map(f => [f.id, fieldRole(f)]));
    const picker = createPicker(ctx, catalog, true);
    const storySelections = new Map();
    const plan = () => buildCleanPlanFromSelection(catalog, { fieldsRoleMap, storySelections, ...picker });
    const options = { apiRoute: data.getProfileDeck?.(contactId)?.cleanRetry?.apiRoute ?? 'main' };
    let scroll = 0;
    function footer() {
        const p = plan();
        const mode = `已选素材 ${p.sources.length} 项（人设候选 ${p.personaCount} 项）`;
        const tip = line('按编号提取基础人设原文，整理世界观与关系。点击开始才调用模型。') + (p.personaCount > 0 && p.rawChars > 3500 ? line('基础人设按编号搬原文，可能较长；不会强行改写。') : '');
        return line(`${mode} · 共 ${p.rawChars} 字`) + tip
            + `<div class="lv-deck-actions">${primary('clean-run', data.getProfileDeck?.(contactId)?.cleanRetry ? '全部重新整理' : '开始整理')}</div>`;
    }
    function select(name, title, values) {
        return `<label class="lv-field">${title}<select name="${name}">${values.map(([id, label]) => `<option value="${id}" ${options[name] === id ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`;
    }
    function paint(message = '') {
        const state = data.getCardCleanProtection?.();
        const routeHint = () => options.apiRoute === 'main'
            ? !state?.quietSupported && '用写正文的模型时，主脑的防审查不生效；被拦的话换成手机用的模型。'
            : '防审查跟着主脑里「副 API 中心」的设置走。';
        const deck = data.getProfileDeck?.(contactId);
        const missing = data.shouldPromptCardClean?.(contactId)?.missing ?? deck?.cleanRetry?.missing ?? [];
        const notice = missing.length
            ? `<div class="lv-deck-intro lv-deck-pending" role="status"><b>没写完就断了</b>${line(`已保存写完的卡片。待补全：${missing.map(key => CLEAN_SECTIONS[key] || ({people:'联系人',relations:'关系图',cast:'人物总览',world:'世界观',groups:'群聊',ifSetting:'IF设定'})[key] || key).join('、')}。`)}<div class="lv-deck-actions">${primary('clean-complete', '补全剩下的')}</div></div>`
            : deck?.cleanFailed ? line('上次没整理完，可以重试或换线路。') + paper('clean-persona-only', '先只带人设原文聊') : '';
        const rows = fields.map((f, i) => `<section class="lv-clean-row"><b>${esc(f.label || f.id)}</b>
            ${line(`${f.chars ?? f.content.length} 字 · 约 ${tokens(f)} token`)}
            <div class="lv-deck-copy">${esc(f.content.slice(0, 140) || '暂无内容')}</div>${roleButtons(i, fieldsRoleMap.get(f.id))}</section>`).join('');
        const storyRows = (catalog.storySources ?? []).map((source, i) => `<section class="lv-clean-row"><b>${esc(source.title)}</b>
            ${line(`${source.content.length} 字`)}<div class="lv-deck-copy">${esc(source.content.slice(0, 140))}</div>
            ${roleButtons(i, storySelections.get(source.type) ?? 'world', 'story')}</section>`).join('');
        ui.sheet(`<div class="lv-clean-heading"><h2>${missing.length || deck?.cleanFailed ? '重新整理' : '挑选要整理的设定'}</h2>${paper('clean-back', firstRun ? '稍后' : '关闭')}</div>${line(shownName(data.getContact?.(contactId)) || catalog.charName || '当前角色卡')}
            ${catalog.kind ? select('cardKind', '角色卡类型', [['person', '单人设定'], ['people', '多人设定'], ['world', '世界设定']]) : ''}
            ${notice}${catalog.kind === 'people' ? cardPeopleHint(data) : ''}
            ${select('apiRoute', '用哪个模型整理', [['main', '写正文的模型'], ['subapi', '手机用的模型']])}
            ${data.getSettings?.()?.developerMode ? line(cardCleanProtectionText(state)) : ''}<div data-route-hint class="lv-deck-meta">${esc(routeHint() || '')}</div>
            ${sub('角色卡字段')}${rows || line('没有可用字段，可从世界书挑选。')}
            ${storyRows ? sub('正文素材') + storyRows : ''}
            ${sub('世界书条目')}${picker.html()}
            <footer class="lv-deck-footer">${message ? `<div class="lv-clean-error" role="alert">${esc(message)}</div>` : ''}<div data-total aria-live="polite">${footer()}</div></footer>`, {
            ariaLabel: '挑选要整理的设定', wire: (s, close) => {
                s.scrollTop = scroll;
                const kind = s.querySelector('[name=cardKind]'); if (kind) kind.value = catalog.kind;
                const update = () => { s.querySelector('[data-total]').innerHTML = footer(); };
                const controls = picker.bind(s, update);
                const actions = { ...controls.actions, 'clean-back': onCancel || (() => { close(); ui.refresh(); }),
                    'clean-run': () => { scroll = s.scrollTop; return runClean(); },
                    'clean-persona-only': async () => { try { await data.useRawCardPersona(contactId, catalog.chatId); if (catalog.kind === 'world') return pickWorldCardPeople(ctx, () => { ui.closeSheet(); ui.refresh(); }); close(); ui.refresh(); } catch (error) { showError(ctx, error); } },
                    'pick-card-people': () => pickWorldCardPeople(ctx, paint, { quick: true }),
                    'clean-complete': () => { scroll = 0; return runClean(true); } };
                for (const type of ['field', 'lore', 'story']) for (const role of ['persona', 'world', 'ignore']) {
                    actions[`${type}-${role}`] = (i, button) => {
                        if (type === 'field') fieldsRoleMap.set(fields[i].id, role);
                        else if (type === 'story') storySelections.set(catalog.storySources[i].type, role);
                        else picker.setRole(i, role);
                        for (const b of button.parentElement?.children ?? []) b.setAttribute('aria-pressed', String(b === button));
                        update();
                    };
                }
                wire(s, actions, { input: controls.input, change: async e => {
                    if (e.target.name === 'cardKind') {
                        try { await data.setCardKind(catalog.chatId, e.target.value, catalog.lifeId); catalog.kind = e.target.value; scroll = s.scrollTop; paint(); } catch (error) { showError(ctx, error); }
                    } else if (Object.hasOwn(options, e.target.name)) {
                        options[e.target.name] = e.target.value;
                        s.querySelector('[data-route-hint]').textContent = routeHint() || '';
                    } else return controls.change(e);
                } });
            },
        });
    }
    async function runClean(complete = false) {
        if (ctx.isEnabled?.() === false) return showError(ctx, '请先开启蓝图 Live');
        const controller = new AbortController();
        const { signal } = controller;
        let pending, observer;
        ui.sheet(`<h2>${complete ? '正在补全设定卡…' : '正在整理设定…'}</h2>${line(`用${options.apiRoute === 'main' ? '写正文的' : '手机用的'}模型`)}
            <div class="lv-sheetactions">${paper('clean-abort', '取消整理')}</div>`, {
            ariaLabel: '整理中', wire: s => {
                pending = s;
                wire(s, { 'clean-abort': () => { controller.abort(); paint(); } });
                // 壳层也能通过 Esc 或遮罩关闭，不让已关闭的请求重新打开抽屉。
                if (s.parentElement?.parentElement && typeof MutationObserver !== 'undefined') {
                    observer = new MutationObserver(() => {
                        if (!s.isConnected) { observer.disconnect(); controller.abort(); }
                    });
                    observer.observe(s.parentElement.parentElement, { childList: true });
                }
            },
        });
        let result;
        try {
            const args = { ...options, selection: { fieldsRoleMap, loreSelections: picker.loreSelections, storySelections }, expectedChatId: catalog.chatId, signal };
            result = complete ? await data.completeCardClean?.(contactId, { ...options, signal })
                : data.runFirstClean ? await data.runFirstClean({ ...args, contactId }) : await data.runCardClean?.(contactId, args);
            if (signal.aborted || pending?.isConnected === false) return;
            if (!result?.dossier && !result?.deck) throw new Error(unavailable);
        } catch (e) {
            if (!signal.aborted && pending?.isConnected !== false) paint(`没整理完，选好的都还在。${e.message || '请检查线路后重试'}`);
            return;
        } finally { observer?.disconnect(); }
        if (result.missing?.length || result.deck?.cleanRetry) { scroll = 0; paint('部分资料已保存，可补全剩余内容'); return; }
        if (data.getDossier) return openCleanReview(ctx, result, () => { ui.refresh(); if (onDone) onDone(result.deck ?? data.getProfileDeck?.(result.contactId ?? contactId)); else openDossier(ctx, { contactId, netId: result.netId }); });
        if (onDone) onDone(result.deck); else openProfileDeckSheet(ctx, contactId);
        const news = [result.people ? `认出 ${result.people} 位主要人物，在通讯录「还没加上」里` : '', ...(result.warnings ?? [])].filter(Boolean);
        if (news.length) ui.toast(news.join(' · '));
    }
    paint();
}
