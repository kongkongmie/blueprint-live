// 空明手札 · 设置 / 高级里的其余几页：我和这部手机、时间与地点、聊天与记忆。
import { accountRow, openAccount } from './chat-tools.js';
import { featRow } from './feats.js';
import { identityRow } from './identity.js';
import { openRetrieval } from './notebook.js';
import { privacyActions, privacyCard } from './privacy-lock.js';
import { openWorkshop } from './prompt-workshop.js';
import { btn, esc, go } from '../parts.js';
import { showError, sub, sw, wire } from './shared.js';

const MODES = {
    story_attached: ['跟着剧情走', '时间就是正文里的时间，TA 不会自己来找你。'],
    co_world: ['跟现实同步', 'TA 和你过同一个钟点、同一天，天气也一样真。'],
    parallel: ['自定义时间', 'TA 有自己的时间，不跟现实的钟点和天气走。正文只带你允许的事。'],
};

export function moreSettings(env) {
    const { ctx, v, local, el, refreshInPlace } = env, { data, ui } = ctx;
    const history = v.rules.storyHistory;
    // 人生里没有剧情可跟；几个人各过各的时，下拉框先空着，选了就一起改。
    const modes = Object.entries(MODES).filter(([key]) => key !== 'story_attached' || !(v.life || local));
    const annivList = (v.worldState.anniversaries ?? []).map(a => `<div class="lv-anniv-row"><span><b>${esc(a.title)}</b><small>${esc(a.date)}</small></span>${btn(`rm-anniv:${a.id}`, '删去', 'lv-paperbtn')}</div>`).join('')
        || '<p class="lv-note">还没有纪念日。</p>';
    return {
        pages: {
            lock: { title: '锁屏密码', html: () => privacyCard(data.privacyLock, local) },
            me: { title: '我和这部手机', note: '名字、编号和成就', html: () => identityRow(data.getIdentity()) + accountRow(data) + featRow(data) + (ui.displaySettings?.() ?? '') },
            time: { title: '时间、地点和纪念日', note: 'TA 过哪种时间，你住在哪', html: () => `<label class="lv-field">时间怎么走<select name="worldMode" data-setting>${modes.some(([key]) => key === v.worldMode) ? '' : `<option value="" selected disabled>${v.worldMode === 'mixed' ? '每个人不一样' : '请选择'}</option>`}${modes.map(([key, [name]]) => `<option value="${key}" ${v.worldMode === key ? 'selected' : ''}>${name}</option>`).join('')}</select></label>
                <p class="lv-note">${v.worldMode === 'mixed' ? '这里一改，这段人生里的每个人都会跟着变。单独改一位，去 TA 的资料。' : MODES[v.worldMode]?.[1] ?? ''}</p>`
                + (local || v.life ? '' : go('wizard', '再走一遍开机向导', 'lv-link'))
                + sub('你在哪') + `<form class="lv-inlineform" data-form="city"><input name="city" maxlength="40" aria-label="所在地城市" value="${esc(v.location.city || '')}" placeholder="写城市名，例如上海、京都"><button class="lv-paperbtn">保存</button></form><div class="lv-options">${btn('locate-ip', '按网络估计城市', 'lv-paperbtn')}</div><p class="lv-note">城市只用来看天气和算远近。现实时间一直跟着这台设备走，开不开代理都不影响。</p>`
                + sub('纪念日') + annivList + '<form class="lv-inlineform" data-form="anniv"><input name="title" maxlength="40" aria-label="纪念日名称" placeholder="如：初遇纪念"><input name="date" maxlength="12" aria-label="纪念日日期" placeholder="2027-01-01 或 01-01"><button class="lv-paperbtn">添加</button></form>' },
            chat: { title: '聊天与记忆', note: '每次带多少旧消息、写法和提示词', html: () => btn('notebook-settings', 'TA 的小本本怎么带、怎么记', 'lv-paperbtn')
                + (data.bond ? sw('toggle-bond', 'TA 会删好友、拉黑你', '', v.rules.bondByThem !== false)
                    + sw('toggle-bond-return', '断开后 TA 会来找我', '', v.rules.bondReturn !== false) : '')
                + (data.peek ? sw('toggle-peek-secret', 'TA 手机里有辱追备忘录', '', v.rules.peekSecret !== false) : '')
                + `<label class="lv-field">每次回信带上最近多少条（50–300）<input type="number" name="phoneHistoryLimit" min="50" max="300" step="1" value="${v.rules.phoneHistoryLimit ?? 50}" data-setting></label>
                <label class="lv-field">聊天里留多少条 <output data-hot-limit>${v.rules.hotMessageLimit ?? 300} 条</output><input type="range" min="100" max="1000" step="50" value="${v.rules.hotMessageLimit ?? 300}" name="hotMessageLimit" data-setting></label>
                <p class="lv-note">更早的、已经写过小结的消息会收进${local ? '本机' : '酒馆用户文件'}，点聊天顶上的「查看更早」还能翻到。</p>`
                + (local ? '' : sub('和正文的关系') + sw('toggle-met', '只能加正文里认识了的人', '主角色不受限制', v.rules.onlyAddMetInStory)
                    + sw('toggle-story-history', '回信时参考正文', `带最近 ${history.summaryFloors} 楼的摘要，加最近 ${history.historyFloors} 次回复的全文`, history.enabled)
                    + `<p class="lv-note">摘要和全文都先过一遍酒馆的全局正则，再去掉思考、状态栏和附加块。</p>
                    <label class="lv-field">带最近几楼的摘要<input type="number" name="summaryFloors" min="1" max="30" step="1" value="${history.summaryFloors}" data-setting></label>
                    <label class="lv-field">带最近几次回复的全文<input type="number" name="historyFloors" min="1" max="30" step="1" value="${history.historyFloors}" data-setting></label>
                    <label class="lv-field">全文最多多少字，超了留结尾<input type="number" name="maxHistoryChars" min="500" max="20000" step="1" value="${history.maxHistoryChars}" data-setting></label>
                    <label class="lv-field">写正文时最多带多少手机消息（按 token 算）<input type="number" name="storyPhoneTokenBudget" min="0" max="20000" step="1" value="${data.floor?.previewStoryPhone?.().budget ?? 2000}" data-setting></label>`)
                + sub('写法') + `<form class="lv-formstack" data-form="global-style"><label class="lv-field">自定义全体联系人消息风格<textarea name="globalChatStyle" rows="3" class="lv-textarea" placeholder="可以不写。例如：像真人发微信一样自然简短">${esc(v.prompts.globalChatStyle)}</textarea></label><div class="lv-options"><button class="lv-paperbtn">保存写法</button></div></form>`
                + `<section class="lv-prompt-card"><h3>提示词</h3>${btn('prompt-list', '发送顺序与记忆', 'lv-primary')}${btn('request-log', '最近发出的请求', 'lv-paperbtn')}${btn('manage-prompts', `提示词后台（${v.prompts.totalCount} 条 · 已改 ${v.prompts.overriddenCount} 条）`, 'lv-paperbtn')}</section>` },
        },
        handlers: {
            ...privacyActions(ctx),
            identity: () => ui.navigate('my-info'),
            account: () => openAccount(ctx, () => refreshInPlace()),
            'notebook-settings': () => openRetrieval(ctx, undefined, undefined, el),
            'prompt-list': () => ui.navigate('prompt-layout'),
            'request-log': () => ui.navigate('request-log'),
            'manage-prompts': () => openWorkshop(el, ctx),
            'toggle-story-history': async () => { await data.updateSettings({ rules: { storyHistory: { enabled: !history.enabled } } }); ui.refresh(); },
            'toggle-bond-return': async () => { await data.bond.setReturns(v.rules.bondReturn === false); ui.refresh(); },
            'toggle-bond': async () => { await data.updateSettings({ rules: { bondByThem: v.rules.bondByThem === false } }); ui.refresh(); },
            'toggle-peek-secret': async () => { await data.updateSettings({ rules: { peekSecret: v.rules.peekSecret === false } }); ui.refresh(); },
            'toggle-met': async () => { await data.updateSettings({ rules: { onlyAddMetInStory: !v.rules.onlyAddMetInStory } }); ui.refresh(); },
            'locate-ip': async () => {
                try {
                    const preview = await data.detectUserCityByIp({ confirmed: false });
                    if (preview?.ok) {
                        await data.setUserLocation({ city: preview.city, source: 'ip' });
                        ui.toast(`已定位城市：${preview.city}`);
                        ui.refresh();
                        return;
                    }
                    ui.sheet(`<h2>按网络估计城市？</h2><p class="lv-note">${esc(preview?.notice || '将向第三方接口请求大致城市，不存经纬度。')}</p><div class="lv-sheetactions">${btn('close', '手输城市', 'lv-paperbtn')}${btn('ip-confirm', '同意并定位', 'lv-primary')}</div>`, {
                        ariaLabel: 'IP 定位确认',
                        wire: s => wire(s, {
                            'ip-confirm': async () => {
                                const r = await data.detectUserCityByIp({ confirmed: true });
                                ui.closeSheet();
                                if (r?.ok) {
                                    await data.setUserLocation({ city: r.city, source: 'ip' });
                                    ui.toast(`认出的是 ${r.city}，不对就直接改`);
                                    ui.refresh();
                                } else {
                                    ui.toast(r?.message || 'IP 粗定位失败，请手动输入城市');
                                    el.querySelector('[data-form="city"] input')?.focus?.();
                                }
                            },
                        }),
                    });
                } catch (e) { showError(ctx, e); }
            },
            'rm-anniv': async id => {
                try { await data.removeAnniversary(id); ui.toast('已删去纪念日'); ui.refresh(); }
                catch (e) { showError(ctx, e); }
            },
        },
        input: { hotMessageLimit: (value, find) => find('[data-hot-limit]', `${value} 条`) },
        change: {
            worldMode: value => data.updateChatWorld({ worldMode: value, modeChosen: true }),
            ...Object.fromEntries(['storyPhoneTokenBudget', 'phoneHistoryLimit'].map(name => [name, value => data.updateSettings({ rules: { [name]: value } })])),
            ...Object.fromEntries(['summaryFloors', 'historyFloors', 'maxHistoryChars'].map(name => [name, value => data.updateSettings({ rules: { storyHistory: { [name]: value } } })])),
            hotMessageLimit: value => data.updateSettings({ rules: { hotMessageLimit: Number(value) } }),
        },
        submit: {
            city: async form => {
                const city = form.city.value.trim();
                await data.setUserLocation({ city, source: city ? 'manual' : 'unset' });
                ui.toast(city ? `所在地已保存：${city}` : '已清空所在地');
                ui.refresh();
            },
            anniv: async form => {
                const title = form.title.value.trim();
                await data.addAnniversary({ title, date: form.date.value.trim() });
                ui.toast(`已添加纪念日：${title}`);
                ui.refresh();
            },
            'global-style': async form => {
                const globalChatStyle = form.globalChatStyle?.value ?? '';
                await data.updateSettings({ prompts: { globalChatStyle } });
                ui.toast(globalChatStyle.trim() ? '写法已保存' : '写法已清空');
                ui.refresh();
            },
        },
    };
}
