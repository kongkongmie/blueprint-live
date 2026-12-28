// 预览沿用真实消息零件，贴纸可指针拖动或键盘微调。
import { lookFor } from '../../../../src/apps/kit.js';
import { messageBubble, btn } from '../../parts.js';
const say=(side,id,text,continued,ctx,contact,look)=>messageBubble({mine:side==='me',continued,msg:{id:'bd-'+id,kind:'text',from:side,text}}, {readOnly:true,contact:contact??'TA',contactAvatar:contact?ctx.data.getContactAvatar?.(contact.id):'',userAvatar:ctx.data.getUserProfile?.()?.avatar,look});
// 工作室的纸面与工具图标都留在静态外框，拖动滑杆时只更新消息。
const paths={
 close:'M6 6l12 12M6 18 18 6',undo:'M8 5 3 10l5 5M3 10h11a6 6 0 0 1 6 6v2',
 reset:'M4 10a8 8 0 1 1 2 8M4 4v6h6', mirror:'M8 4 4 8l4 4M4 8h13M16 20l4-4-4-4m4 4H7',
 color:'M12 3C10 6 5 11 5 14a7 7 0 0 0 14 0c0-3-5-8-7-11ZM8 14q0 3 3 4',
 type:'M4 9V5h13v4M10.5 5v14M7 19h7M16 13h6m-3 0v7',
 shape:'M4 10V7q0-3 3-3h3m4 0h3q3 0 3 3v3m0 4v6h-6m-4 0H7q-3 0-3-3v-3M9 12h6m-3-3v6',
 edge:'M6 4h9q2 0 2 2v9q0 2-2 2H6q-2 0-2-2V6q0-2 2-2ZM9 20h8q3 0 3-3V9',
 marks:'M21 13A9 9 0 1 0 13 21ZM13 21v-4q0-4 4-4h4M8 10h.2M13 8h.2M8 13q1 2 3 1',
 styles:'M3 7l9-4 9 4-9 4ZM3 12l9 4 9-4M3 17l9 4 9-4',
 advanced:'M8 6l-6 6 6 6M16 6l6 6-6 6M14 4l-4 16',
 upload:'M4 15v4q0 1 2 1h12q2 0 2-1v-4M12 15V3m-5 5 5-5 5 5',
 check:'M5 12l5 5L20 7', arrow:'M12 20V4m-6 6 6-6 6 6', trash:'M3 6h18M9 6V3h6v3M6 6l1 14h10l1-14M10 10v6m4-6v6',
};
export const glyph=id=>`<svg class="lv-bd-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[id]}"/></svg>`;

// 三张小样的纸面暗纹。气泡层依旧走真实配方。
const plates={
 moon:'<path d="M-5 52Q10 12 50 11t57 28M0 82Q33 74 52 83t53-10M16 19h8m-4-4v8m59 41h12m-6-6v12M59 13h6m-3-3v6"/><circle cx="36" cy="23" r="1"/><circle cx="41" cy="68" r="1.5"/>',
 letter:'<circle cx="86" cy="9" r="21"/><circle cx="86" cy="9" r="17"/><path d="M2 14q10-5 20 0t20 0 20 0 20 0M2 18q10-5 20 0t20 0 20 0 20 0M2 22q10-5 20 0t20 0 20 0 20 0M-4 66l51 24 58-26M-4 70l51 24 58-26"/>',
 ginkgo:'<path d="M105 56Q69 61 46 95m28-25q8-6 19-1t9 11Q92 82 74 70Zm-15 10q11-6 28 12-18 4-28-12Zm18-12q-3-11 13-27 2 13-13 27ZM48-6Q16 3 2 34M32 1Q12 2 2 16q17 0 30-15ZM17 14q6-7 27 3-10 9-27-3Z"/>'
};
export const plate=id=>`<svg class="lv-bd-plate" viewBox="0 0 100 90" fill="none" stroke="currentColor" stroke-width=".8" aria-hidden="true">${plates[id]}</svg>`;
export function studio(groups,personal){
 return `<div class="lv-bd-editor">
 <header class="lv-bd-head">${btn('close',glyph('close'),'','取消')}<h2>气泡工作室</h2>
 ${btn('undo',glyph('undo'),'','撤销')}${btn('reset',glyph('reset'),'','重置当前边')}${btn('save',personal?'仅给 TA':'保存','lv-bd-save',personal?'只给这位联系人使用':'保存并使用')}</header>
 <div class="lv-bd-stage lv-bd-previewhost"></div>
 <div class="lv-bd-sides"><div class="lv-bd-seg" role="group" aria-label="设计哪一边">${btn('side:ta','TA 的')}${btn('side:me','我的')}</div>
 ${btn('sequence','看连发','','预览连续消息')}${btn('mirror',glyph('mirror')+'复制到对面','','复制当前边到另一边')}</div>
 <div class="lv-bd-tools"></div>
 <nav class="lv-bd-tabs" aria-label="工具分组">${groups.map(([id,name])=>btn('group:'+id,glyph(id)+name,'lv-bd-tab')).join('')}</nav></div>`;
}
export function previewHTML(ctx,contact,draft,sequence) {
 const look=side=>draft.design[side]||draft.css[side]?{...lookFor(ctx.theme.prefs,side),bubble:'own',saved:'preview',recipe:draft.design[side],css:draft.css[side]}:lookFor(ctx.theme.prefs,side);
 const pair=(side,first,second)=>say(side,side+'1',first,false,ctx,contact,look(side))+
  (sequence?say(side,side+'2',second,true,ctx,contact,look(side)):'');
 return `<div class="lv-bd-preview" aria-label="实时聊天预览">${pair('ta','窗边的位置留给你。','我点了两杯热可可，慢慢来。')}${pair('me','等我一起看月亮。','再过一条街就到啦。')}</div>`;
}
export function wireDrag(preview,{select,read,patch,begin,finish}) {
 let drag;
 const sideOf=el=>el.closest('.lv-mine')?'me':'ta';
 const update=(s,dx,dy)=>({...s,x:Math.round(Math.max(-32,Math.min(64,s.x+(s.anchor[1]==='l'?dx:-dx)))),y:Math.round(Math.max(-32,Math.min(64,s.y+(s.anchor[0]==='t'?dy:-dy))))});
 const put=(el,s)=>{el.style.left=s.anchor[1]==='l'?s.x+'px':'';el.style.right=s.anchor[1]==='r'?s.x+'px':'';el.style.top=s.anchor[0]==='t'?s.y+'px':'';el.style.bottom=s.anchor[0]==='b'?s.y+'px':'';};
 preview.addEventListener('pointerdown',e=>{
  const mark=e.target.closest('.lv-bubble-mark');if(drag||!mark||e.button!==0)return;
  const side=sideOf(mark),i=Number(mark.dataset.markIndex),s=read(side,i),bubble=mark.closest('.lv-skin');if(!s||!bubble)return;
  e.preventDefault();const rect=bubble.getBoundingClientRect();const scale=rect.width/bubble.offsetWidth||1;
  drag={mark,side,i,s,rect,scale,x:e.clientX,y:e.clientY,id:e.pointerId};mark.setPointerCapture?.(e.pointerId);
 });
 preview.addEventListener('pointermove',e=>{
  if(!drag||drag.id!==e.pointerId)return;e.preventDefault();const {mark,side,i,s,rect,scale}=drag;
  if(!drag.moved){begin();select(side,i,false);drag.moved=true;}
  const dx=(e.clientX-drag.x)/scale,dy=(e.clientY-drag.y)/scale;
  let next=update(s,dx,dy);
  // 以当前贴纸中心靠最近的角为锚；长短气泡的偏移保持一致。
  const centerX=(s.anchor[1]==='l'?s.x+s.size/2:rect.width/scale-s.x-s.size/2)+dx;
  const centerY=(s.anchor[0]==='t'?s.y+s.size/2:rect.height/scale-s.y-s.size/2)+dy;
  const anchor=(centerY<rect.height/scale/2?'t':'b')+(centerX<rect.width/scale/2?'l':'r');
  if(anchor!==s.anchor)next={...next,anchor,x:Math.round(Math.max(-32,Math.min(64,(anchor[1]==='l'?centerX:rect.width/scale-centerX)-s.size/2))),y:Math.round(Math.max(-32,Math.min(64,(anchor[0]==='t'?centerY:rect.height/scale-centerY)-s.size/2)))};
  patch(side,i,next,false);put(mark,next);
 });
 const end=e=>{if(!drag||drag.id!==e.pointerId)return;if(!drag.moved)select(drag.side,drag.i,false);drag=null;finish();};
 preview.addEventListener('pointerup',end);preview.addEventListener('pointercancel',end);preview.addEventListener('lostpointercapture',end);
 preview.addEventListener('keydown',e=>{
  const m=e.target.closest('.lv-bubble-mark');const d={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[e.key];if(!m||!d)return;e.preventDefault();const side=sideOf(m),i=Number(m.dataset.markIndex),s=read(side,i);if(!s)return;begin();select(side,i,false);patch(side,i,update(s,d[0],d[1]),true);finish(side,i);
 });
}
