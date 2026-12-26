// 接口页 · 聊天：蓝图主脑和酒馆里的连接配置，点哪个用哪个。沿用原来两个设置字段，不新增请求线路。
import { btn, esc } from '../../parts.js';
import { ROUTE_NAMES, lineTitle, testLine } from '../line-check.js';
import { showError } from '../shared.js';
import { bookButton, foot, pickList, pickRow, section } from './parts.js';

export function chatLines(ctx, { repaint }) {
    const { data, ui } = ctx, line = data.getTransportStatus(), api = data.getSettings().api;
    const local = !!data.capabilities?.localTools, profiles = data.listConnectionProfiles();
    const current = api.preferBlueprintSubApi ? 'blueprint' : api.connectionProfileId;
    const now = line.configured ? lineTitle(line.line) : '';
    const rows = local ? [] : [
        pickRow({ act: 'chat-use:blueprint', title: '蓝图主脑', on: current === 'blueprint', note: current === 'blueprint' && line.route === 'blueprint' && now ? now : '用主脑里配好的那个' }),
        ...profiles.map(profile => pickRow({ act: 'chat-use:' + profile.id, title: profile.name, on: current === profile.id, note: profile.model ?? '酒馆连接配置' })),
    ];
    const state = !line.configured ? '还没接好，发出去的消息 TA 收不到'
        : `现在用${local ? '手札里的线路' : ROUTE_NAMES[line.route] ?? '已选的线路'}${now ? `：${now}` : ''}`;
    const body = `<div class="lv-linerow" data-ready="${line.configured}"><span><small data-line-result role="status">${esc(state)}</small></span></div>`
        + pickList(rows)
        + (line.route === 'connection' && api.preferBlueprintSubApi ? `<p class="lv-note">${api.forceConnection ? '已经改成直接走酒馆连接配置' : '蓝图主脑那边还没配好，先用了酒馆连接配置'}</p>` : '')
        + (local ? '' : '<p class="lv-note">想加新的，在酒馆的连接配置里存一份，这里就会出现。</p>')
        + foot(btn('chat-test', '测一下', 'lv-paperbtn'), local ? bookButton : '');
    return {
        html: section('chat', '聊天', body),
        handlers: {
            'chat-use': async id => {
                try {
                    await data.updateSettings({ api: id === 'blueprint' ? { preferBlueprintSubApi: true } : { preferBlueprintSubApi: false, connectionProfileId: id } });
                    repaint();
                } catch (error) { showError(ctx, error); }
            },
            'chat-test': (_, button) => {
                if (!ctx.isEnabled()) return ui.toast('先打开总开关再测');
                return testLine(ctx, { closest: () => button.closest('[data-lines]').querySelector('.lv-linerow'), set disabled(value) { button.disabled = value; } });
            },
        },
    };
}
