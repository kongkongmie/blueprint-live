import { notebookEntry, openNotebook } from './notebook.js';
import { npcPicker } from './npc-picker.js';
import { savesSection } from './saves.js';
// 空明手札 · 联系人档案、纯手机好友创建/导入导出、TA 的表情包配置、只读提示词预览与线下见面说明弹层。
import { buildPromptPreview } from '../../../src/apps/prompt-preview.js';
import { buildStickerCatalog } from '../../../src/apps/stickers-view.js';
import { btn, esc, icon, portrait } from '../parts.js';
import { avatarFieldHTML, showError, sw, wire } from './shared.js';
import { openCardCleanSheet, openLoreInsertSheet, openProfileDeckSheet, profileDeckSummary } from './profile-deck.js';
import { openLooks } from './draw.js';
import { openPeek } from './peek.js';

const MODE_LABEL = {
    story_attached: '跟着剧情走',
    co_world: '跟现实同步（故事日历 + 现实时刻）',
    parallel: '自己过日子',
};

export function openOfflineMeetSheet(ctx, contact) {
    const { ui } = ctx;
    const name = contact?.remark || contact?.name || '这位好友';
    ui.sheet(
        `<h2>和 TA 线下见面</h2>`
        + `<p class="lv-note">「${esc(name)}」是纯手机好友，不绑定任何酒馆正文，不会出现在正文的《手机近况》里。</p>`
        + `<p class="lv-note">想线下见面，请从桌面的手机进入一段人生，在那里加 TA 为好友，再点「去见面」。见面的故事就写在手机里。</p>`
        + `<div class="lv-sheetactions">${btn('close', '知道了', 'lv-primary')}</div>`,
        { ariaLabel: '线下见面说明', wire: s => wire(s, {}) },
    );
}

export function openCreatePhoneContactSheet(ctx, { onCreated } = {}) {
    const { data, ui } = ctx;
    let tab = 'create';
    const form = { name: '', remark: '', persona: '', chatVoice: '', worldMode: 'co_world', routineEnabled: !!data.getLifeWorld?.()?.routineEnabled, city: '', bundle: '' };

    const syncFrom = root => {
        for (const k of ['name', 'remark', 'persona', 'chatVoice', 'worldMode', 'city', 'bundle']) {
            const node = root?.querySelector?.(`[name="${k}"]`);
            if (node && typeof node.value === 'string' && ('tagName' in node || node.value !== '')) form[k] = node.value;
        }
    };

    const paint = () => {
        const tabs = `<div class="lv-options">${btn('tab:create', '新建好友', tab === 'create' ? 'lv-choice lv-selected' : 'lv-choice')}${btn('tab:import', '导入 JSON', tab === 'import' ? 'lv-choice lv-selected' : 'lv-choice')}</div>`;
        const body = tab === 'create'
            ? data.capabilities?.localTools ? '<p class="lv-note">人设可以以后再补。</p>' : `<p class="lv-note">纯手机好友不依赖酒馆角色卡、不进任何正文，可随时在人设里写详细设定（不设字数上限）。</p>`
                + `<form class="lv-formstack" data-form="create-phone">`
                + `<label class="lv-field">名字<input name="name" maxlength="24" required value="${esc(form.name)}" placeholder="给 TA 起个名字"></label>`
                + `<label class="lv-field">备注（可选）<input name="remark" maxlength="24" value="${esc(form.remark)}" placeholder="列表与聊天标题优先显示"></label>`
                + `<label class="lv-field">手机人设（不限字数）<textarea name="persona" rows="4" class="lv-textarea" placeholder="性格、背景、经历、和你的关系…">${esc(form.persona)}</textarea></label>`
                + `<label class="lv-field">网聊口吻（不限字数）<textarea name="chatVoice" rows="2" class="lv-textarea" placeholder="平时发消息怎么说话？例如：短句多、爱用波浪号、很少发语音…">${esc(form.chatVoice)}</textarea></label>`
                + `<label class="lv-field">TA 的时间<select name="worldMode"><option value="co_world" ${form.worldMode === 'co_world' ? 'selected' : ''}>跟现实同步（时刻与天气和你一样）</option><option value="parallel" ${form.worldMode === 'parallel' ? 'selected' : ''}>自己过日子（不混入现实天气）</option></select></label>`
                + sw('toggle-routine', '让 TA 主动来找我', 'TA 有自己的作息，想起你就发消息', form.routineEnabled)
                + `<label class="lv-field">所在城市（可选）<input name="city" maxlength="40" value="${esc(form.city)}" placeholder="例如：杭州、京都"></label>`
                + `<div class="lv-sheetactions">${btn('close', '取消')}<button class="lv-primary">创建好友</button></div>`
                + `</form>`
            : `<p class="lv-note">粘贴导出的手机好友 JSON（<code>blueprint-live-phone-contact</code>），将导入为新好友。</p>`
                + `<form class="lv-formstack" data-form="import-phone">`
                + `<label class="lv-field">好友 JSON<textarea name="bundle" rows="7" class="lv-textarea" placeholder="{&quot;kind&quot;:&quot;blueprint-live-phone-contact&quot;,...}">${esc(form.bundle)}</textarea></label>`
                + `<div class="lv-sheetactions">${btn('close', '取消')}<button class="lv-primary">导入好友</button></div>`
                + `</form>`;

        ui.sheet(`<h2>新建手机好友</h2>${tabs}${body}`, {
            ariaLabel: '新建手机好友',
            wire: (s, close) => wire(s, {
                tab: next => { syncFrom(s); tab = next; paint(); },
                'toggle-routine': () => { syncFrom(s); form.routineEnabled = !form.routineEnabled; paint(); },
            }, {
                input: e => { if (e.target?.name && e.target.name in form) form[e.target.name] = e.target.value; },
                change: e => { if (e.target?.name === 'worldMode') form.worldMode = e.target.value; },
                submit: async e => {
                    const kind = e.target?.dataset?.form;
                    const elMap = e.target?.elements ?? {};
                    try {
                        if (kind === 'import-phone') {
                            const raw = String(elMap.bundle?.value ?? form.bundle ?? '').trim();
                            if (!raw) { showError(ctx, '请先粘贴 JSON'); return; }
                            let obj;
                            try { obj = JSON.parse(raw); } catch { showError(ctx, 'JSON 格式有误，请检查括号与引号'); return; }
                            const created = await data.importPhoneContact(obj);
                            ui.toast(`已导入好友 ${created.name}`);
                            close();
                            onCreated?.(created);
                            return;
                        }
                        const routine = form.routineEnabled;
                        const created = await data.createPhoneContact({
                            name: elMap.name?.value ?? form.name,
                            remark: elMap.remark?.value ?? form.remark,
                            persona: elMap.persona?.value ?? form.persona,
                            chatVoice: elMap.chatVoice?.value ?? form.chatVoice,
                            worldMode: elMap.worldMode?.value ?? form.worldMode,
                            routineEnabled: routine,
                            city: elMap.city?.value ?? form.city,
                        });
                        ui.toast(`已新建手机好友 ${created.name}`);
                        close();
                        onCreated?.(created);
                    } catch (err) { showError(ctx, err); }
                },
            }),
        });
    };
    paint();
}

export function openContactStickerPacksSheet(ctx, contactId, { onBack, onUpdated } = {}) {
    const { data, ui } = ctx;
    const contact = data.getContact(contactId);
    if (!contact) return;

    const paint = () => {
        const c = data.getContact(contactId) ?? contact;
        const cat = buildStickerCatalog(data, contactId);
        const list = cat.contactPacks ?? [];
        const enabledIds = list.filter(p => p.enabled).map(p => p.id);
        const rows = list.map(p => {
            const pos = enabledIds.indexOf(p.id);
            const moveBtns = p.enabled
                ? `${pos > 0 ? btn(`cs-up:${p.id}`, '↑', 'lv-paperbtn', '上移') : ''}${pos < enabledIds.length - 1 ? btn(`cs-down:${p.id}`, '↓', 'lv-paperbtn', '下移') : ''}`
                : '';
            return `<div class="lv-packrow"><div><b>${esc(p.name)}</b><small>${p.count} 个${p.builtin ? ' · 内置' : ' · 自装'}${p.enabled ? '' : ' · 未启用'}</small></div><div class="lv-options">${moveBtns}${btn(`cs-toggle:${p.id}`, p.enabled ? '停用' : '启用', p.enabled ? 'lv-paperbtn' : 'lv-smallprimary')}</div></div>`;
        }).join('');

        ui.sheet(
            `<h2>${esc(c.remark || c.name)} · 表情包</h2>`
            + `<p class="lv-note">${cat.contactCustom ? '当前使用此人专属顺序；同名表情按从上到下第一个匹配。' : '当前跟随全局表情包顺序；点任意停用或排序将转为专属配置。'}</p>`
            + `${cat.contactCustom ? `<div class="lv-options">${btn('reset-global', '恢复跟随全局', 'lv-paperbtn')}</div>` : ''}`
            + `<div class="lv-packlist">${rows}</div>`
            + `<div class="lv-sheetactions">${onBack ? btn('back', '返回', 'lv-paperbtn') : ''}${btn('close', '完成', 'lv-primary')}</div>`,
            {
                ariaLabel: '联系人表情包管理',
                wire: s => wire(s, {
                    back: () => onBack?.(),
                    'reset-global': async () => {
                        try {
                            await data.setContactStickerPacks(contactId, null);
                            ui.toast('已恢复跟随全局表情包顺序');
                            onUpdated?.();
                            paint();
                        } catch (e) { showError(ctx, e); }
                    },
                    'cs-toggle': async pid => {
                        try {
                            const next = enabledIds.includes(pid)
                                ? enabledIds.filter(x => x !== pid)
                                : [...enabledIds, pid];
                            await data.setContactStickerPacks(contactId, next);
                            onUpdated?.();
                            paint();
                        } catch (e) { showError(ctx, e); }
                    },
                    'cs-up': async pid => {
                        const i = enabledIds.indexOf(pid);
                        if (i <= 0) return;
                        const next = [...enabledIds];
                        [next[i - 1], next[i]] = [next[i], next[i - 1]];
                        try { await data.setContactStickerPacks(contactId, next); onUpdated?.(); paint(); } catch (e) { showError(ctx, e); }
                    },
                    'cs-down': async pid => {
                        const i = enabledIds.indexOf(pid);
                        if (i < 0 || i >= enabledIds.length - 1) return;
                        const next = [...enabledIds];
                        [next[i], next[i + 1]] = [next[i + 1], next[i]];
                        try { await data.setContactStickerPacks(contactId, next); onUpdated?.(); paint(); } catch (e) { showError(ctx, e); }
                    },
                }),
            },
        );
    };
    paint();
}

export function showPromptPreviewSheet(ctx, preview, { paint, onUpdated, contactId, phoneOnly, showPromptPreview } = {}) {
    const { ui } = ctx;
    if (!preview) return;
    const tokenTag = preview.budget != null ? `约 ${preview.tokens} / ${preview.budget} tokens` : `约 ${preview.tokens} tokens（不设上限）`;
    const metaLine = [
        preview.example ? '示例' : '', tokenTag,
        MODE_LABEL[preview.worldMode] ?? preview.worldMode,
        preview.draftCount ? `含 ${preview.draftCount} 条待发送` : '当前无待发送',
        preview.hardCapped && preview.overBudget ? '已自动裁剪旧记录' : '',
    ].filter(Boolean).join(' · ');
    const bd = preview.tokenAdvice?.breakdown;
    const breakdownParts = bd ? [
        bd.persona ? `人设 ${bd.persona}` : '',
        (bd.world || bd.relations) ? `世界观与关系 ${bd.world + bd.relations}` : '',
        bd.extras ? `补充设定 ${bd.extras}` : '',
        (bd.history || bd.memory) ? `聊天与记忆 ${bd.history + bd.memory}` : '',
        (bd.voice || bd.rules) ? `口吻与规则 ${bd.voice + bd.rules}` : '',
    ].filter(Boolean) : [];
    const breakdownLine = breakdownParts.length
        ? `<div class="lv-deck-meta">构成：${esc(breakdownParts.join(' · '))}</div>`
        : '';
    const advice = preview.tokenAdvice;
    const showCleanBtn = !phoneOnly && advice?.suggestions?.some(s => s.action === 'clean');
    const adviceBox = advice && advice.level !== 'light'
        ? `<aside class="lv-token-guide"><b>轻量化建议（不设强制上限，仍会完整发送）</b><p>${esc(advice.summary)}</p>`
            + (advice.suggestions?.length ? `<ul>${advice.suggestions.map(s => `<li>${esc(s.text)}</li>`).join('')}</ul>` : '')
            + `<div class="lv-deck-actions">${contactId ? btn('preview-open-deck', '去设定卡组精简', 'lv-paperbtn') : ''}${contactId && showCleanBtn ? btn('preview-open-clean', '让模型整理', 'lv-smallprimary') : ''}</div></aside>`
        : '';
    const storyWindow = ctx.data.floor?.previewStoryPhone?.();
    const storyBox = ctx.data.capabilities?.storyInjection !== false && storyWindow && !phoneOnly
        ? `<details class="lv-promptbox"><summary>正文 D4 · ${storyWindow.count} 条 · 约 ${storyWindow.tokens} / ${storyWindow.budget} token</summary>`
            + (storyWindow.omitted ? `<p class="lv-note">${storyWindow.omitted} 条因正文预算按整轮省略，可在手机或楼层纪事回看。</p>` : '')
            + (storyWindow.text ? `<pre class="lv-promptpre">${esc(storyWindow.text)}</pre>` : '') + '</details>'
        : '';
    // 一条消息一格，按真正发出去的顺序和角色排。
    const messageBox = preview.messages.map((m, i) => `<details class="lv-promptbox"><summary>${i + 1} · ${esc(m.role)} · ${esc(m.content.trim().split('\n')[0].slice(0, 18))}</summary><pre class="lv-promptpre">${esc(m.content)}</pre></details>`).join('');
    ui.sheet(
        `<h2>本轮实际提示词预览</h2>`
        + `<p class="lv-note">只读预览（不发网络请求）：${esc(metaLine)}</p>`
        + breakdownLine
        + (preview.innerVoiceRuleTokens ? '<div class="lv-deck-meta">透视心声 · 请求规则约 ' + preview.innerVoiceRuleTokens
            + ' tokens · 预计另生成约 ' + preview.innerVoiceOutputTokens + ' tokens</div>' : '')
        + adviceBox
        + messageBox
        + storyBox
        + `<div class="lv-sheetactions">${paint ? btn('back-profile', '返回档案', 'lv-paperbtn') : ''}${btn('close', '关闭', 'lv-primary')}</div>`,
        {
            ariaLabel: '本轮实际提示词预览',
            wire: s => wire(s, {
                'back-profile': () => paint(),
                'preview-open-deck': () => openProfileDeckSheet(ctx, contactId, { onBack: showPromptPreview, onUpdated }),
                'preview-open-clean': () => openCardCleanSheet(ctx, contactId, { onCancel: showPromptPreview, onDone: () => { onUpdated?.(); showPromptPreview(); } }),
            }),
        },
    );
}

/** 点开联系人先看到的一页：TA 是谁、你们什么关系、近来怎样。要改的都在「编辑档案」里。 */
export function openContactProfileSheet(ctx, contactId, { onUpdated } = {}) {
    const { data, ui } = ctx, c = data.getContact(contactId);
    if (!c) return;
    const again = () => openContactProfileSheet(ctx, contactId, { onUpdated });
    const on = ctx.isEnabled(), life = data.context?.get().type === 'life';
    const book = data.getNotebook?.(contactId) ?? {};
    const pact = data.getAgreements(contactId, 'active')[0];
    const post = data.feed?.list('moments').find(p => p.author.kind === 'contact' && p.author.contactId === contactId);
    const from = c.isBrain ? '主脑' : c.personaSource === 'phone' ? (life ? '' : '纯手机好友') : `来自${esc(c.homeChat?.charName ? `《${c.homeChat.charName}》` : '正文')}`;
    const line = (name, text, act = '') => (text ? `<div><dt>${name}</dt><dd>${esc(text)}</dd>${act}</div>` : '');
    const about = String(c.signature || (c.personaCard ?? '').replace(/\s+/g, ' ').trim()).slice(0, 90);
    const actions = [
        [data.peek && on && !c.isBrain, 'peek', 'phone', '查手机'],
        [life && data.lifeMeet && on && !c.isBrain, `go:chat/${contactId}/pages`, 'meet', '见面'],
        [life && data.diary && !c.isBrain, `go:diary/${contactId}`, 'book', '交换日记'],
        [!c.isBrain, 'go:schedule', 'schedule', '日程'],
    ].filter(([show]) => show);
    ui.sheet(`<header class="lv-who">${portrait(c, '', data.getContactAvatar?.(contactId) ?? '')}<div><h2>${esc(c.remark || c.name)}</h2><small>${[c.remark && c.remark !== c.name ? esc(c.name) : '', from, esc(c.city ?? '')].filter(Boolean).join(' · ')}</small></div></header>
        ${about ? `<p class="lv-whoabout">${esc(about)}${about.length === 90 ? '…' : ''}</p>` : ''}
        ${actions.length ? `<nav class="lv-whoacts" aria-label="和 TA">${actions.map(([, act, glyph, name]) => btn(act, `${icon(glyph, 22)}<span>${name}</span>`)).join('')}</nav>` : ''}
        <dl class="lv-whofacts">${line('你们', book.relation?.text || (c.isBrain ? '' : '还没写。聊久了，TA 会自己记下'), !c.isBrain && on && data.getNotebook ? btn('journal:relation', '改', 'lv-link', '改你们的关系') : '')}${line('此刻', c.doing)}${line('约定', pact && [pact.text, pact.whenText].filter(Boolean).join(' · '))}${line('朋友圈', post?.text)}</dl>
        <div class="lv-sheetactions">${btn('edit-profile', '编辑档案', 'lv-paperbtn')}${btn('close', '关闭', 'lv-link')}</div>`, {
        ariaLabel: `${c.remark || c.name}的资料`,
        wire: sheet => wire(sheet, {
            peek: () => openPeek(ctx, contactId, again),
            journal: tab => openNotebook(ctx, contactId, tab, again),
            'edit-profile': () => openContactEditSheet(ctx, contactId, { onUpdated, onBack: again }),
        }),
    });
}

export function openContactEditSheet(ctx, contactId, { onUpdated, onBack } = {}) {
    const { data, ui } = ctx;
    const c0 = data.getContact(contactId);
    if (!c0) return;

    const phoneOnly = c0.personaSource === 'phone';
    const canDelete = !c0.isBrain && data.deleteContact && data.context?.get().lifeId != null && ctx.isEnabled();
    const confirmDelete = () => ui.sheet(`<h2>删除${esc(c0.remark || c0.name)}？</h2>
        <p>你们的聊天、约定、日程和小本本会一起删掉，无法恢复。TA 发过的动态还在，酒馆里见面的那份聊天也还在。</p>
        <div class="lv-sheetactions">${btn('keep', '留着', 'lv-paperbtn')}${btn('delete', '删除', 'lv-primary lv-life-danger')}</div>`, {
        ariaLabel: '删除联系人',
        wire: (s, close) => wire(s, {
            keep: () => paint(),
            delete: async (_, button) => {
                button.disabled = true;
                try {
                    await data.deleteContact(contactId, { confirm: true });
                    close();
                    ui.navigate('contacts');
                    ui.toast('已删除');
                } catch (err) { button.disabled = false; showError(ctx, err); }
            },
        }),
    });
    const form = {
        remark: c0.remark ?? '',
        avatar: c0.avatar ?? '',
        persona: c0.personaCard ?? '',
        chatVoice: c0.chatVoice ?? '',
        city: c0.city ?? '',
        worldMode: c0.worldMode ?? 'co_world',
        routineEnabled: !!c0.routineEnabled,
        allowWebShare: c0.allowWebShare === true ? 'on' : (c0.allowWebShare === false ? 'off' : 'default'),
    };

    const syncFrom = root => {
        for (const k of ['remark', 'avatar', 'persona', 'chatVoice', 'city', 'worldMode', 'allowWebShare']) {
            const node = root?.querySelector?.(`[name="${k}"]`);
            if (node && typeof node.value === 'string' && ('tagName' in node || node.value !== '')) form[k] = node.value;
        }
    };

    const showPromptPreview = () => showPromptPreviewSheet(ctx, buildPromptPreview(data, contactId),
        { paint, onUpdated, contactId, phoneOnly, showPromptPreview });

    const showExportSheet = () => {
        try {
            const bundle = data.exportPhoneContact(contactId);
            const json = JSON.stringify(bundle, null, 2);
            ui.sheet(
                `<h2>导出手机好友 JSON</h2>`
                + `<p class="lv-note">仅包含人设、网聊口吻、时间设定与城市，不包含聊天记录和约定。</p>`
                + `<textarea readonly rows="8" class="lv-textarea" data-export-json>${esc(json)}</textarea>`
                + `<div class="lv-sheetactions">${btn('back-profile', '返回档案')}${btn('copy-json', '复制 JSON', 'lv-paperbtn')}${btn('close', '关闭', 'lv-primary')}</div>`,
                {
                    ariaLabel: '导出手机好友',
                    wire: s => wire(s, {
                        'back-profile': () => paint(),
                        'copy-json': async () => {
                            try {
                                const clip = globalThis.navigator?.clipboard;
                                if (clip?.writeText) { await clip.writeText(json); ui.toast('已复制好友 JSON'); }
                                else ui.toast('请长按或全选文本框复制 JSON');
                            } catch { ui.toast('请全选文本框手动复制 JSON'); }
                        },
                    }),
                },
            );
        } catch (err) { showError(ctx, err); }
    };

    const paint = () => {
        const c = data.getContact(contactId) ?? c0;
        const sourceTag = phoneOnly
            ? '<span class="lv-chip lv-chip-phone">纯手机好友</span>'
            : `<span class="lv-chip">角色卡好友${c.homeChat?.charName ? ` · 来自 ${esc(c.homeChat.charName)}` : ''}</span>`;

        const worldFields = phoneOnly
            ? `<label class="lv-field">TA 的时间<select name="worldMode"><option value="co_world" ${form.worldMode === 'co_world' ? 'selected' : ''}>跟现实同步（时刻与天气和你一样）</option><option value="parallel" ${form.worldMode === 'parallel' ? 'selected' : ''}>自己过日子</option></select></label>`
                + sw('toggle-routine', '让 TA 主动来找我', 'TA 有自己的作息，想起你就发消息', form.routineEnabled)
            : '';

        const canSearchText = data.canContactSearch?.(contactId) ? '现在会转' : '现在不转';
        const webShareField = data.capabilities?.localTools ? '' : `<label class="lv-field">转真实网页（${esc(canSearchText)}）<select name="allowWebShare"><option value="default" ${form.allowWebShare === 'default' ? 'selected' : ''}>跟随设置</option><option value="on" ${form.allowWebShare === 'on' ? 'selected' : ''}>会转（设置里也要打开）</option><option value="off" ${form.allowWebShare === 'off' ? 'selected' : ''}>不转（只发 AI 编的分享）</option></select></label>`;

        const actions = `<div class="lv-options lv-contact-actions">${btn('preview-prompt', '本轮提示词预览', 'lv-paperbtn')}${btn('contact-stickers', 'TA 的表情包', 'lv-paperbtn')}${phoneOnly ? btn('export-phone', '导出 JSON', 'lv-paperbtn') : ''}</div>`;
        const deck = () => openProfileDeckSheet(ctx, contactId, { onBack: paint, onUpdated });
        const updated = () => { onUpdated?.(); deck(); };
        const cardSrc = data.getContactAvatar?.(contactId, { defaultOnly: true }) || '';
        const preview = value => portrait({ ...c, avatar: '' }, '', value || cardSrc)
            + `<small class="lv-source">${value ? '使用自定义头像' : cardSrc ? '使用角色卡头像' : '使用默认头像'}</small><small class="lv-default-source">使用默认头像</small>`;
        const avatarBlock = avatarFieldHTML({
            title: '编辑头像路径', collapsible: true,
            faceHTML: preview(form.avatar),
            inputName: 'avatar',
            fileAttr: 'data-avatar-file',
            resetAct: 'reset-avatar',
            value: form.avatar,
            placeholder: phoneOnly ? '图片链接、站内路径，或点下方选本地图' : '留空沿用角色卡头像',
        });

        ui.sheet(
            `<h2 class="lv-profile-title">${esc(c.remark || c.name)}<small>编辑档案</small></h2>`
            + savesSection(data, contactId)
            + (ctx.isEnabled() && data.getNotebook && data.getPhoneState().threads[contactId]?.kind !== 'group' ? notebookEntry() : '')
            + `<p class="lv-note lv-identity">${sourceTag} 保存后下一句就生效。</p>`
            + actions
            + profileDeckSummary(data, contactId)
            + `<form class="lv-formstack" data-form="edit-profile">`
            + avatarBlock
            + btn('npc-picker', '默认头像 · 换脸与画风', 'lv-paperbtn')
            + (data.draw?.available && ctx.isEnabled() && data.draw.settings().enabled && c.kind !== 'group' ? btn('looks', '画照片时的长相', 'lv-paperbtn') : '')
            + `<label class="lv-field">备注名<input name="remark" maxlength="24" value="${esc(form.remark)}" placeholder="${esc(c.name)}"></label>`
            + `<label class="lv-field">${phoneOnly ? '手机人设（不限字数）' : '人设补充 / 手机印象（不限字数）'}<textarea name="persona" rows="4" class="lv-textarea" placeholder="写给手机里的 TA 的人物设定…">${esc(form.persona)}</textarea></label>`
            + `<label class="lv-field">网聊口吻（不限字数）<textarea name="chatVoice" rows="2" class="lv-textarea" placeholder="例如：回消息慢半拍、常用句末「唔」、从不发感叹号">${esc(form.chatVoice)}</textarea></label>`
            + worldFields
            + webShareField
            + `<label class="lv-field">所在城市<input name="city" maxlength="40" value="${esc(form.city)}" placeholder="例如：上海、杭州（只存城市名）"></label>`
            + `<div class="lv-sheetactions">${onBack ? btn('back-card', '返回') : btn('close', '关闭')}<button class="lv-primary">保存档案</button></div>`
            + `</form>` + (canDelete ? btn('ask-delete', '删除联系人', 'lv-link lv-delete-contact') : ''),
            {
                ariaLabel: '联系人档案与人设',
                wire: (s, close) => wire(s, {
                    'open-save': async chatId => {
                        try { await data.openContactSave(contactId, chatId); close(); }
                        catch (error) { showError(ctx, error); }
                    },
                    'back-card': () => onBack(),
                    'ask-delete': () => confirmDelete(),
                    looks: () => { syncFrom(s); openLooks(ctx, contactId, { onBack: paint }); },
                    'npc-picker': () => { syncFrom(s); npcPicker(ctx, c, form.avatar || cardSrc, paint); },
                    journal: tab => { syncFrom(s); openNotebook(ctx, contactId, tab, paint); },
                    'toggle-routine': () => { syncFrom(s); form.routineEnabled = !form.routineEnabled; paint(); },
                    'preview-prompt': () => showPromptPreview(),
                    'open-deck': () => { syncFrom(s); deck(); },
                    'profile-clean': () => { syncFrom(s); openCardCleanSheet(ctx, contactId, { onCancel: paint, onDone: updated }); },
                    'profile-lore': () => { syncFrom(s); openLoreInsertSheet(ctx, contactId, { onBack: paint, onInserted: updated }); },
                    'contact-stickers': () => openContactStickerPacksSheet(ctx, contactId, { onBack: () => paint(), onUpdated }),
                    'export-phone': () => showExportSheet(),
                    'reset-avatar': () => {
                        syncFrom(s);
                        form.avatar = '';
                        const inputEl = s.querySelector('[name="avatar"]');
                        if (inputEl) inputEl.value = '';
                        const box = s.querySelector('[data-avatar-preview]');
                        if (box) box.innerHTML = preview('');
                        ui.toast('已切换为默认头像，点「保存档案」生效');
                    },
                }, {
                    input: e => {
                        if (e.target?.name && e.target.name in form) form[e.target.name] = e.target.value;
                        if (e.target?.name === 'avatar') {
                            const box = s.querySelector('[data-avatar-preview]');
                            if (box) box.innerHTML = preview(e.target.value);
                        }
                    },
                    change: async e => {
                        if (e.target?.name === 'worldMode' || e.target?.name === 'allowWebShare') form[e.target.name] = e.target.value;
                        if (e.target?.matches?.('[data-avatar-file]')) {
                            try {
                                const dataUrl = await data.uploadAvatar(e.target.files?.[0]);
                                form.avatar = dataUrl;
                                const inputEl = s.querySelector('[name="avatar"]');
                                if (inputEl) inputEl.value = dataUrl;
                                const box = s.querySelector('[data-avatar-preview]');
                                if (box) box.innerHTML = preview(dataUrl);
                                ui.toast('已载入图片，点「保存档案」生效');
                            } catch (err) { showError(ctx, err); }
                        }
                    },
                    submit: async e => {
                        const elMap = e.target?.elements ?? {};
                        const remark = String(elMap.remark?.value ?? form.remark ?? '');
                        const avatar = elMap.avatar !== undefined ? String(elMap.avatar.value ?? '') : form.avatar;
                        const persona = String(elMap.persona?.value ?? form.persona ?? '');
                        const chatVoice = String(elMap.chatVoice?.value ?? form.chatVoice ?? '');
                        const city = String(elMap.city?.value ?? form.city ?? '');
                        const worldMode = String(elMap.worldMode?.value ?? form.worldMode ?? 'co_world');
                        const rawAllow = String(elMap.allowWebShare?.value ?? form.allowWebShare ?? 'default');
                        const mappedAllow = rawAllow === 'on' ? true : (rawAllow === 'off' ? false : null);
                        try {
                            await data.updateContactNote(contactId, { remark, ...(elMap.avatar !== undefined || avatar !== (c0.avatar ?? '') ? { avatar } : {}) });
                            await data.updateContactPersona(contactId, { persona, chatVoice });
                            await data.setContactCity(contactId, { city });
                            if (typeof data.setContactWebShare === 'function') await data.setContactWebShare(contactId, mappedAllow);
                            if (phoneOnly) await data.updateContactWorld(contactId, { worldMode, routineEnabled: form.routineEnabled });
                            ui.toast('联系人档案已保存');
                            close();
                            onUpdated?.();
                        } catch (err) { showError(ctx, err); }
                    },
                }),
            },
        );
    };
    paint();
}
