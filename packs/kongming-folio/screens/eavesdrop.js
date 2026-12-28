// 无用户群：浏览已有消息不发请求，只有显式按钮会请求。
// 气泡重用正文手机组件，整个记录区无编辑、发送或长按处理器。
import { groupMessages } from '../../../src/apps/chat-controller/message-list.js';
import { lookFor } from '../../../src/apps/kit.js';
import { btn, empty, esc, go, heading, icon, messageBubble, timeSeparator } from '../parts.js';
import { faceOf, openGroupInfo } from './groups.js';
import { groupSpeakers } from './person-home.js';
import { showError, wire } from './shared.js';

export function eavesdropEntry(ctx, filter = '') {
    const rooms = ctx.data.eavesdrop?.list() ?? [];
    if (!rooms.length || filter && !('偷窥'.includes(filter) || rooms.some(r => r.name.includes(filter)))) return '';
    return go('eavesdrop', `<span class="lv-listface">${icon('eye',24)}</span><span class="lv-rowtext"><b>偷窥</b><small>${rooms.length} 个群 · 你没有加入</small></span><span class="lv-rowtail">${rooms.some(r => r.unread) ? '<i class="lv-count">新</i>' : ''}${icon('right',16)}</span>`, 'lv-entry lv-paperbtn');
}

export function eavesdrop(el, ctx, route) {
    const { data, ui } = ctx;
    const id = route.path?.split('/')[1];
    let lastLength = -1;
    const paint = () => {
        const rooms = data.eavesdrop?.list() ?? [], room = rooms.find(r => r.id === id);
        if (!id || !room) {
            el.innerHTML = heading({ back:'list',title:'偷窥',mode:ctx.theme.mode }) + `<div class="lv-folio lv-scroll"><p class="lv-note">这些群聊没有你。只看看，不留下发言。</p>${rooms.map(r=>go('eavesdrop/'+r.id,`${faceOf(data,data.getContact(r.id))}<span class="lv-rowtext"><b>${esc(r.name)}</b><small>${esc(r.reason || (r.participantIds.length+' 位成员'))}</small></span>${r.unread ? '<i class="lv-count">新</i>' : ''}${icon('right',16)}`,'lv-entry lv-paperbtn')).join('') || empty({title:'还没有这样的群',desc:'发起群聊时选择「我不进群」即可。'})}</div>`;
            wire(el,{});
            return;
        }
        const status = data.eavesdrop.status(id), group = data.getContact(id), messages = data.getMessages(id);
        const people = groupSpeakers(data, [...group.participantIds,...messages.map(m=>m.from)]);
        const content = groupMessages(messages).map(item => {
            if (item.type === 'sep' || item.type === 'archive_sep') return timeSeparator(item.label);
            const {label,face}=people(item.msg);
            return messageBubble({...item,mine:false,msg:{...item.msg,speaker:label}}, {peerFace:face,contact:group,readOnly:true,look:lookFor(ctx.theme?.prefs,'ta',data.getContact(item.msg.from))});
        }).join('');
        const before = el.querySelector('.lv-thread')?.scrollTop ?? 0;
        el.innerHTML = heading({ back:'eavesdrop',title:room.name,mode:ctx.theme.mode, right: btn('info',icon('group',19),'lv-link','群资料') })
            + `<div class="lv-note lv-chatnote">偷窥 · 你不在这个群</div><div class="lv-thread lv-scroll">${content || empty({title:'还没有消息',desc:'等他们聊起自己的事情。'})}</div><div class="lv-compose lv-eavesdrop-compose">${status.error ? '<p class="lv-errorline">'+esc(status.error)+'</p>' : ''}${status.note ? '<p class="lv-note">'+esc(status.note)+'</p>' : ''}${status.busy ? btn('cancel','停止观看','lv-paperbtn') : (status.canLook ? btn('look',status.error?'重试 · 再看一会儿':'再看一会儿','lv-primary') : '<button type="button" disabled class="lv-btn lv-primary">再看一会儿</button>')}</div>`;
        const thread=el.querySelector('.lv-thread');
        if(lastLength!==messages.length) thread.scrollTop=thread.scrollHeight; else thread.scrollTop=before;
        lastLength=messages.length;
        wire(el,{
            look:async()=>{if(!data.eavesdrop.status(id).canLook)return;try{await data.eavesdrop.look(id);await data.eavesdrop.seen(id);}catch(e){if(e.kind!=='cancelled')showError(ctx,e);}},
            cancel:()=>data.eavesdrop.cancel(id),
            info:()=>openGroupInfo(ctx,id,{openMember:key=>ui.navigate('chat/'+key+'/profile'),onChange:paint}),
        });
    };
    paint();
    if(id) void data.eavesdrop?.seen(id).catch(()=>{});
    ctx.on('eavesdrop:changed',paint);
    ui.onRefresh(paint);
}
