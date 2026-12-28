// 手机资料：卡层与开局资料分开展示；编辑保存即时落库；整理请求一律由玩家明确触发。
import { renderMermaidSVG } from '../../../src/ui/mermaid-lite.js';
import { relationGraph } from '../../../src/apps/kit.js';
import { btn, esc } from '../parts.js';
import { showError, sub, wire } from './shared.js';
import { openCardCleanSheet } from './profile-deck.js';
import { openCleanReview, openUpdateReview } from './dossier-review.js';

const paper = (a, t) => btn(a, t, 'lv-paperbtn');
const primary = (a, t) => btn(a, t, 'lv-smallprimary');
const note = text => '<p class="lv-note">' + esc(text) + '</p>';
const contextStamp = data => { const c = data.context?.get?.() ?? {}; return JSON.stringify([c.type,c.lifeId,c.chatId,data.floor?.status?.()?.chatId]); };
const summaryText = text => text ? '<div class="lv-deck-copy">' + esc(text) + '</div>' : note('暂无资料');

export function openDossier(ctx, { contactId, netId, onBack } = {}) {
    const { data, ui } = ctx;
    const initial = data.getContact?.(contactId);
    let current = netId ?? initial?.netId;
    let tab = 'opening', route = 'main';
    const inLife = data.context?.get?.().type === 'life';
    const refresh = () => { ui.refresh(); paint(); };
    const locked = () => {
        const f = data.floor?.status?.();
        return !ctx.isEnabled() || (!inLife && (f?.historical || f?.generating || f?.readOnly));
    };
    function paint(message = '') {
        const nets = (data.listNets?.() ?? []).filter(n => n.id);
        if (inLife && !nets.some(n => n.id === current)) current = nets[0]?.id;
        const view = data.getDossier?.(current);
        if (!view) return ui.toast('资料暂不可用');
        const { cards = [], dossier: d, canStart } = view;
        current = view.netId;
        const disabled = locked(), edits = [];
        const add = (title, text, path, cardKey, format = 'plain') => {
            const i = edits.push({ title, text, path, cardKey, format }) - 1;
            return '<article class="lv-deck-card lv-dossier-item"><div class="lv-dossier-row"><b>' + esc(title) + '</b>' + (!disabled ? paper('edit:' + i, '编辑') : '') + '</div>' + (format === 'graph' && text ? renderMermaidSVG(text).html : summaryText(text)) + '</article>';
        };
        const items = (rows, label, fn) => rows.length ? rows.map(fn).join('') : note('暂无' + label);
        const cardHTML = cards.map(c => '<section class="lv-dossier-section">' + sub(c.name || '角色卡') + note('在这张卡的所有开局共用。') + add('世界观原稿', c.world, 'world', c.key) + items(c.people, '基础人设', p =>
            add(p.name + ' · 基础人设', p.core, 'people.' + p.name + '.core', c.key) + add(p.name + ' · 别名', p.aliases.join('、'), 'people.' + p.name + '.aliases', c.key, 'aliases')) + '</section>').join('') || note('还没有卡层原稿。首次整理后出现在这里。');
        const people = Object.entries(d.people ?? {});
        const opened = '<section class="lv-dossier-section">' + sub('世界观增补') + items(d.worldExtra, '增补', row => add(row.key, row.text, 'worldExtra.' + row.key))
            + sub('人物关系') + add('关系图 · 有方向', relationGraph(d.relations), 'relations', undefined, 'graph')
            + sub('人物总览') + items(d.cast, '总览', row => add(row.name, row.text, 'cast.' + row.name))
            + sub('人物在本开局') + items(people, '人物经历', ([name, p]) => add(name + ' · 对用户', p.toUser, 'people.' + name + '.toUser') + add(name + ' · 经历', p.past, 'people.' + name + '.past'))
            + sub('群聊建议') + (d.groups.length ? d.groups.map(g => '<article class="lv-deck-card"><b>' + esc(g.name) + '</b>' + note(g.members.join('、') + ' · ' + (g.withUser ? '有用户' : '你不在群里') + (g.state === 'added' ? ' · 已建' : '')) + summaryText(g.reason) + '</article>').join('') : note('暂无群聊建议'))
            + (!disabled && d.groups.some(g => g.state === 'new') ? paper('review-groups', '选择联系人与群聊') : '')
            + sub('剧线补充') + add('IF 设定', d.ifSetting, 'ifSetting') + add('前情', d.prior, 'prior') + '</section>';
        const hint = data.shouldPromptCardClean?.(contactId) ?? {};
        const missing = hint.missing ?? [];
        const completed = !!d.cleanedAt;
        const date = d.updatedAt || d.cleanedAt;
        const title = d.name || (inLife ? '这张关系网' : '当前开局');
        const tabs = '<div class="lv-clean-roles lv-dossier-tabs">' + ['opening', 'card'].map((a, i) => '<button class="lv-btn lv-paperbtn" data-act="tab:' + a + '" aria-pressed="' + (tab === a) + '">' + ['本开局资料', '角色卡原稿'][i] + '</button>').join('') + '</div>';
        const routeSelector = '<label class="lv-field">整理线路<select name="route"><option value="main"' + (route === 'main' ? ' selected' : '') + '>写正文的模型</option><option value="subapi"' + (route === 'subapi' ? ' selected' : '') + '>手机用的模型</option></select></label>';
        const controls = disabled ? note('现在可查看资料，回到可操作页面后才能修改。') : [
            canStart ? primary('start-card', '沿用原稿 · 不调用模型') : '',
            hint.canClean ? paper('first', completed ? '重新整理原稿' : '首次整理') : '',
            completed ? primary('update', '按新剧情更新') : '',
            missing.length ? primary('first', '查看待补全内容') : '',
            (d.groups.some(g => g.state === 'new') || data.getPendingFriends?.()?.some(p => p.cardPerson || p.npc)) ? paper('review-groups', '选择联系人与群聊') : '',
        ].join('');
        ui.sheet('<div class="lv-dossier"><div class="lv-clean-heading"><h2>资料</h2>' + (onBack ? paper('back', '返回') : paper('close', '关闭')) + '</div>'
            + '<div class="lv-deck-intro lv-dossier-hero"><small>手机舞台 · 档案</small><h3>' + esc(title) + '</h3>' + note(completed ? '已整理 · ' + (date ? new Date(date).toLocaleDateString('zh-CN') : '当前开局') : '尚未整理。原稿和本开局资料独立保存。')
            + '<div class="lv-dossier-stats"><span><b>' + cards.length + '</b>张原稿</span><span><b>' + d.cast.length + '</b>位人物</span><span><b>' + d.relations.length + '</b>条关系</span></div></div>'
            + (inLife && nets.length > 1 ? '<label class="lv-field">选择关系网<select name="net">' + nets.map(n => '<option value="' + esc(n.id) + '"' + (n.id === current ? ' selected' : '') + '>' + esc(n.name || '未命名') + '</option>').join('') + '</select></label>' : '')
            + (inLife ? paper('networks', '关系网管理') : '') + (controls ? '<div class="lv-dossier-actions">' + controls + '</div>' : '')
            + (message ? '<div role="status" class="lv-deck-intro">' + esc(message) + '</div>' : '')
            + tabs + (tab === 'card' ? cardHTML : opened) + '</div>', {
            ariaLabel: '手机资料', wire: (sheet, close) => wire(sheet, {
                back: onBack, tab: name => { tab = name; paint(); },
                first: () => openCardCleanSheet(ctx, contactId, { onCancel: paint, onDone: () => refresh() }),
                networks: async () => { try { const mod = await import('./networks.js'); mod.openNetworks(ctx, { onClose: paint }); } catch { ui.toast('关系网管理未就绪'); } },
                'start-card': async () => { try {
                    const result = await data.startFromCardFile();
                    if (sheet.isConnected !== false) openCleanReview(ctx, result, refresh);
                } catch (e) { showError(ctx, e); } },
                'review-groups': () => openCleanReview(ctx, { netId: current, groups: d.groups }, refresh),
                edit: i => {
                    const item = edits[Number(i)], stamp = contextStamp(data);
                    if (!item || locked()) return;
                    ui.sheet('<h2>' + esc(item.title) + '</h2>' + note(item.cardKey ? '保存后这张卡的各个开局都会使用新原稿。' : '只修改当前关系网，不会改动角色卡原稿。') + '<form><label class="lv-field">' + (item.format === 'graph' ? 'Mermaid 源码' : item.format === 'aliases' ? '别名（顿号或换行分隔）' : '内容') + '<textarea name="value" rows="10" class="lv-textarea">' + esc(item.text ?? '') + '</textarea></label><div class="lv-sheetactions">' + paper('cancel', '取消') + '<button class="lv-primary">保存</button></div></form>', {
                        ariaLabel: '编辑资料', wire: s => wire(s, { cancel: paint }, { submit: async e => {
                            const button = s.querySelector('[type=submit],button.lv-primary');
                            if (stamp !== contextStamp(data) || locked()) return showError(ctx, '开局已变，请重新打开资料');
                            if (button) button.disabled = true;
                            try { await data.updateDossier(current, item.path, item.format === 'aliases' ? e.target.elements.value.value.split(/[、,，\n]/).map(s => s.trim()).filter(Boolean) : e.target.elements.value.value, { cardKey: item.cardKey }); ui.refresh(); paint('已保存'); }
                            catch (error) { showError(ctx, error); if (button) button.disabled = false; }
                        } }),
                    });
                },
                update: () => {
                    if (locked()) return;
                    ui.sheet('<h2>按新剧情更新资料</h2>' + note('仅分析上次整理后的新剧情。查看差异、勾选确认后才写入；手改过的项目默认不勾。') + routeSelector + '<div class="lv-sheetactions">' + paper('cancel', '取消') + primary('run', '开始分析（调用模型）') + '</div>', {
                        ariaLabel: '更新资料', wire: s => wire(s, { cancel: paint, run: () => openUpdateReview(ctx, { netId: current, contactId, apiRoute: route }, refresh, paint) }, { change: e => { if (e.target.name === 'route') route = e.target.value; } }),
                    });
                },
            }, { change: e => { if (e.target.name === 'net') { current = e.target.value; paint(); } } }),
        });
    }
    paint();
}