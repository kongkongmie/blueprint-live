// 空明手札 · 开机 / 模式向导（4 步）：怎么称呼 -> 世界观模式 -> 作息与节奏 -> 所在地与确认。
import { btn, esc, heading, icon } from '../parts.js';
import { callMeInput, saveCallMe } from './identity.js';
import { intro, showError, sw, wire } from './shared.js';

const MODES = [
    ['story_attached', '跟着剧情走', '用正文里的时间，TA 不会自己来找你，最省额度。'],
    ['co_world', '跟现实同步', '用现实里的星期和钟点，会过节、有天气，TA 能主动来找你。'],
    ['parallel', '自定义时间', 'TA 有自己的时间，线下模式只带你允许的纪事，不使用现实时间。'],
];

export function wizard(el, ctx) {
    const { data, ui } = ctx;
    const settings = data.getSettings();
    const world = data.getWorldState();
    const draft = {
        step: 1,
        callMe: data.brain?.get().callMe ?? '',
        worldMode: world.worldMode || 'story_attached',
        routineEnabled: !!world.routineEnabled,
        replyCadence: settings.rules?.replyCadence || 'realistic',
        city: settings.location?.city || '',
    };

    const saveAndFinish = async () => {
        try {
            await saveCallMe(data, draft.callMe);
            const routine = draft.worldMode === 'story_attached' ? false : !!draft.routineEnabled;
            await data.updateChatWorld({ worldMode: draft.worldMode, routineEnabled: routine, modeChosen: true });
            await data.updateSettings({
                rules: { replyCadence: draft.replyCadence },
                realtime: { wizardSeen: true },
            });
            const cleanCity = draft.city.trim();
            if (draft.worldMode !== 'parallel' && cleanCity !== (settings.location?.city || '')) {
                await data.setUserLocation({ city: cleanCity, source: cleanCity ? 'manual' : 'unset' });
            }
            ui.toast('开机设置已保存');
            ui.navigate('home');
        } catch (e) { showError(ctx, e); }
    };

    const paint = () => {
        const steps = `<div class="lv-wizard-steps" aria-label="向导进度">${[1, 2, 3, 4].map(n => `<span class="${n === draft.step ? 'lv-selected' : ''}">第 ${n} 步</span>`).join('')}</div>`;
        let body = '';
        if (draft.step === 1) {
            body = `<h2>我该怎么称呼你？</h2><p class="lv-note">写你本人的真名或昵称，主脑会这样叫你。故事里的角色名不用写在这里。</p><label class="lv-field">称呼${callMeInput(draft.callMe)}</label>`;
        } else if (draft.step === 2) {
            body = `<h2>这部手机的时间怎么走</h2><p class="lv-note">不同角色卡可各自选择，随时都能在设置里改。</p><div class="lv-wizard-cards">${MODES.map(([id, title, desc]) => btn(`pick-mode:${id}`, `<b>${esc(title)}</b><small>${esc(desc)}</small>`, `lv-choice ${draft.worldMode === id ? 'lv-selected' : ''}`)).join('')}</div>`;
        } else if (draft.step === 3) {
            const locked = draft.worldMode === 'story_attached';
            body = `<h2>TA 会不会主动找你</h2>`
                + sw('toggle-routine', '让 TA 主动来找我', locked ? '跟着剧情走时，TA 只在剧情里出现' : 'TA 有自己的作息，会忙会睡，想起你就发消息', !locked && draft.routineEnabled, locked)
                + `<div class="lv-rule"><h3>回复节奏</h3></div><div class="lv-wizard-cards">${[['realistic', '拟真节奏', '忙线或睡着时先留着，点发送整批提交，可点「戳一戳」'], ['instant', '随时秒回', '手写点发送后随时即时回复，无视忙线或夜间睡着限制']].map(([k, t, d]) => btn(`pick-cadence:${k}`, `<b>${esc(t)}</b><small>${esc(d)}</small>`, `lv-choice ${draft.replyCadence === k ? 'lv-selected' : ''}`)).join('')}</div>`;
        } else {
            body = draft.worldMode === 'parallel'
                ? `<h2>准备就绪</h2><p class="lv-note">自定义时间时不读取现实城市与天气，只在聊天和线下模式中呈现你勾进正文的片段。</p>`
                : `<h2>你的所在地（可选）</h2><p class="lv-note">只保存城市名用于 Open-Meteo 天气对照，不保存经纬度。以后也可随时在设置或天气页修改。</p><label class="lv-field">所在城市<input name="wizardCity" maxlength="40" value="${esc(draft.city)}" placeholder="例如：上海、杭州、京都"></label>`;
        }

        const footer = draft.step < 4
            ? `<div class="lv-sheetactions">${draft.step > 1 ? btn('prev', '上一步', 'lv-paperbtn') : btn('skip', '跳过', 'lv-paperbtn')}${btn('next', `下一步 ${icon('arrow', 15)}`, 'lv-primary')}</div>`
            : `<div class="lv-sheetactions">${btn('prev', '上一步', 'lv-paperbtn')}${btn('finish', `进入手札 ${icon('arrow', 15)}`, 'lv-primary')}</div>`;

        el.innerHTML = `${heading({ back: 'home', title: '开机向导', right: btn('skip', '跳过', 'lv-link'), mode: ctx.theme.mode })}<div class="lv-folio lv-scroll">${intro('手札初启', '设定你的日常方式')}${steps}${body}${footer}</div>`;

        wire(el, {
            'pick-mode': m => { draft.worldMode = m; if (m === 'story_attached') draft.routineEnabled = false; paint(); },
            'toggle-routine': () => { if (draft.worldMode !== 'story_attached') { draft.routineEnabled = !draft.routineEnabled; paint(); } },
            'pick-cadence': c => { draft.replyCadence = c; paint(); },
            prev: () => { if (draft.step > 1) { draft.step -= 1; paint(); } },
            next: () => { if (draft.step < 4) { draft.step += 1; paint(); } },
            finish: saveAndFinish,
            skip: async () => {
                try {
                    await saveCallMe(data, draft.callMe);
                    await data.updateChatWorld({ modeChosen: true });
                    await data.updateSettings({ realtime: { wizardSeen: true } });
                    ui.navigate('home');
                } catch (e) { showError(ctx, e); }
            },
        }, {
            input: e => { if (e.target.name === 'wizardCity') draft.city = e.target.value; if (e.target.name === 'callMe') draft.callMe = e.target.value; },
        });
    };

    paint();
}
