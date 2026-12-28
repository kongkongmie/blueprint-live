import { btn, esc } from '../../parts.js';
import { wire } from '../shared.js';
import { openCardCleanSheet, openProfileDeckSheet } from '../profile-deck.js';

const MODE_LABEL = {
    story_attached: '跟着剧情走',
    co_world: '跟现实同步（故事日历 + 现实时刻）',
    parallel: '自定义时间',
};

export function showPromptPreviewSheet(ctx, preview, { paint, onUpdated, contactId, phoneOnly, showPromptPreview } = {}) {
    const { ui } = ctx;
    if (!preview || ctx.data.getSettings().developerMode !== true) return;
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
        ? `<details class="lv-promptbox"><summary>正文剧情记忆 · ${storyWindow.count} 条 · 约 ${storyWindow.tokens} / ${storyWindow.budget} token</summary>`
            + (storyWindow.omitted ? `<p class="lv-note">${storyWindow.omitted} 条在近期窗口之外，可在手机里回看。</p>` : '')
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
