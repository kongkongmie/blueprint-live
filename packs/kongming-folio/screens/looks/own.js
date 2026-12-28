// 「自己做」：草稿、预览和撤销只在此弹层内。保存才修改整部手机外观。
import { BUBBLE_STYLE_LIMIT, bubbleOn, cleanBubbleDesign, cleanBubbleStyles, cleanBubbleRecipe, cleanBubbleSticker, cleanOwn, readShare, readDesignShare, writeDesignShare, pickBubble, isBubbleStyle } from '../../../../src/apps/kit.js';
import { bubbleInk } from '../../looks/bubble-design.js';
import { starter } from '../../looks/bubble-presets.js';
import { GROUPS, controls, badLines, lineNumbers } from './designer-controls.js';
import { previewHTML, studio, wireDrag } from './designer-preview.js';
import { showError, wire } from '../shared.js';

const clone=structuredClone;
const cssClean=raw=>cleanOwn(raw,(prop,val)=>globalThis.CSS?.supports?.(prop,val)??true);
const pairClean=draft=>({design:cleanBubbleDesign(draft.design),css:{me:cssClean(draft.css.me).css,ta:cssClean(draft.css.ta).css}});
const newId=()=>`look-${Date.now().toString(36)}${Math.random().toString(36).slice(2,7)}`;
export function openOwn(ctx, side, contact, options={}) {
 const {theme,ui,data}=ctx,prefs=theme.prefs;
 let sequence=false;
 let styles=cleanBubbleStyles(prefs.bubbleStyles), selectedStyle='', group='styles', stop='bg', markIndex=0, linked=true, confirmDelete='', coalesce='', busy=false;
 let draft={design:cleanBubbleDesign(prefs.bubbleDesign),css:{...prefs.bubbleCss}};
 const active=options.contactId?(contact?.dress?.bubble||bubbleOn(prefs,side)):bubbleOn(prefs,side), named=styles.find(s=>s.id===active);
 if(named){draft=clone({design:named.design,css:named.css});selectedStyle=named.id;}
 const startFor=id=>starter(bubbleOn(prefs,id),id);
 if(!draft.design[side]&&!draft.css[side])draft.design[side]=startFor(side);
 // 老用户没配方只有 CSS，预览仍是旧的基底。拖第一根滑杆才产生配方。
 const touched=new Set([side]), stack=[];
 const sheet=ui.sheet(studio(GROUPS,!!options.contactId),{ariaLabel:'自己做气泡'});
 const protectedStyle=()=>!!options.contactId&&prefs.bubbleStyles?.some(s=>s.id===selectedStyle);
 if(!sheet)return;
 sheet.classList.add('lv-bd-sheet');
 const tools=sheet.querySelector('.lv-bd-tools'), preview=sheet.querySelector('.lv-bd-previewhost');
 const snapshot=()=>clone({draft,styles,selectedStyle,side,markIndex,linked,touched:[...touched]});
 const begin=()=>{stack.push(snapshot());if(stack.length>24)stack.shift();coalesce='';};
 const r=()=>draft.design[side]??startFor(side);
 const touch=id=>{touched.add(id);draft.design[id]??=startFor(id);};
 const clearDelete=()=>{confirmDelete='';};
 function tabs(){for(const b of sheet.querySelectorAll('[data-act^="side:"],.lv-bd-tab')){const on=b.dataset.act===`side:${side}`||b.dataset.act===`group:${group}`;b.setAttribute('aria-pressed',String(on));}}
 function contrast(){const node=tools.querySelector('[data-contrast]');if(!node)return;const {ratio}=bubbleInk(r(),theme.mode);node.textContent=ratio<4.5?'这组底色和字色的对比偏低，阅读可能吃力。可以试试自动字色。':'字色清晰，可继续调整。';node.dataset.warn=ratio<4.5?'yes':'no';}
 function syncColor(){
  const rec=r();
  tools.style.setProperty('--lv-turn',rec.angle+'deg');
  tools.style.setProperty('--lv-fill',rec.gradient?`linear-gradient(${rec.angle}deg,${rec.bg},${rec.bg2})`:rec.bg);
  for(const b of tools.querySelectorAll('[data-act^="swatch:"]'))b.setAttribute('aria-pressed',String(b.dataset.act==='swatch:'+rec[colorKey()]));
  for(const b of tools.querySelectorAll('[data-act^="radius:"]'))b.classList.toggle('lv-bd-chosen',rec.radius.every(v=>'radius:'+v===b.dataset.act));
 }
 function colorKey(){return group==='type'?'ink':group==='edge'?'border':r().gradient?stop:'bg';}
 function paintPreview(){
  preview.innerHTML=previewHTML(ctx,contact,draft,sequence);
  for(const row of preview.querySelectorAll('.lv-msg')){
   const id=row.classList.contains('lv-mine')?'me':'ta';
   row.dataset.active=String(side===id);
   row.dataset.act='pick-side:'+id;
  }
  for(const m of preview.querySelectorAll('.lv-bubble-mark')){m.tabIndex=0;m.removeAttribute('aria-hidden');m.setAttribute('role','button');m.setAttribute('aria-label','拖动贴纸 '+(Number(m.dataset.markIndex)+1));const current=(m.closest('.lv-mine')?'me':'ta')===side&&Number(m.dataset.markIndex)===markIndex;m.classList.toggle('lv-bd-markselected',group==='marks'&&current);}}
 function paintTools(top=tools.scrollTop){
  const expanded=tools.querySelector('details')?.open;
  tools.innerHTML=controls({group,r:r(),markIndex,styles,selectedStyle,draft,side,linked,confirmDelete,stop,protectedStyle:protectedStyle()});
  if(expanded&&tools.querySelector('details'))tools.querySelector('details').open=true;
  tools.dataset.group=group;syncColor();tools.scrollTop=top;const area=tools.querySelector('[data-css]');if(area)area.addEventListener('scroll',()=>{tools.querySelector('[data-lines]').scrollTop=area.scrollTop;});tabs();contrast();sheet.querySelector('[data-act=undo]').disabled=!stack.length;}
 const paint=(top)=>{paintPreview();paintTools(top);};
 function setSide(id,index=0,repaint=true){if(!['me','ta'].includes(id))return;coalesce='';side=id;markIndex=index;clearDelete();if(repaint)paint(0);}
 function selectStyle(id){const s=styles.find(s=>s.id===id);if(!s)return;begin();draft=clone({design:s.design,css:s.css});selectedStyle=id;markIndex=0;touched.add('me');touched.add('ta');clearDelete();paint();}
 function addMark(raw){if(r().stickers.length>=3){ui.toast('每边最多 3 枚贴纸');return false;}const used=r().stickers.map(m=>m.anchor);const anchor=['tr','bl','tl','br'].find(a=>!used.includes(a));const s=cleanBubbleSticker({...raw,anchor});if(!s)return false;begin();touch(side);draft.design[side].stickers.push(s);markIndex=draft.design[side].stickers.length-1;paint();return true;}
 function editField(el){
  const key=el.dataset.field;if(!key)return;
  if(coalesce!==key){begin();coalesce=key;}
  const v=el.type==='checkbox'?el.checked:el.type==='range'?Number(el.value):el.value;
  if(key==='gradient'){touch(side);draft.design[side].gradient=v==='true';stop='bg';coalesce='';paint();return;}
  if(key==='linked'){linked=v;coalesce='';paintTools();return;}
  touch(side);const rec=draft.design[side];
  if(key==='autoInk')rec.ink=v?'':bubbleInk({...rec,ink:''},theme.mode).ink.replace(/^var\(.+\)$/,'#16191f');
  else if(key.startsWith('radius')){const index=Number(key.slice(6));rec.radius[index]=v;if(linked)rec.radius.fill(v);}
  else if(key.startsWith('mark.')){const s=rec.stickers[markIndex];if(!s)return;s[key.slice(5)]=v;}
  else rec[key]=v;
  draft.design[side]=cleanBubbleRecipe(rec);paintPreview();contrast();
  if(el.type==='range'){
   el.closest('label').querySelector('output').textContent=v+(el.dataset.unit||'');
   el.style.setProperty('--lv-progress',((v-el.min)*100/(el.max-el.min))+'%');
  }
  if(el.type==='color'){
   el.nextElementSibling.textContent=v;
   tools.querySelector(`[data-act="stop:${key}"] i`)?.style.setProperty('--lv-chip',v);
  }
  syncColor();
  if(['autoInk','texture'].includes(key)){coalesce='';paintTools();}
  sheet.querySelector('[data-act=undo]').disabled=false;
 }
 function saveStyle(copy=false){
  if(protectedStyle())copy=true;
  let name=tools.querySelector('[data-style-name]')?.value?.trim();
  if(!name)return ui.toast('先起个款式名');
  const old=styles.find(s=>s.id===selectedStyle);if((copy||!old)&&styles.length>=BUBBLE_STYLE_LIMIT)return ui.toast('最多存 12 套款式');
  begin();if(!draft.design[side]&&!draft.css[side])touch(side);
  if(copy&&old?.name===name)name=(name+' 副本').slice(0,24);
  const id=!copy&&old?old.id:newId();const value={id,name,...pairClean(draft)};
  styles=cleanBubbleStyles([...styles.filter(s=>s.id!==id),value]);selectedStyle=id;clearDelete();paintTools();ui.toast('已加入款式草稿，点右上角保存');
 }
 function save(){
  if(busy)return;busy=true;const clean=pairClean(draft);let next={...prefs,bubbleCss:clean.css,bubbleDesign:clean.design,bubbleStyles:styles};
  const selected=styles.find(s=>s.id===selectedStyle),same=selected&&JSON.stringify({design:selected.design,css:selected.css})===JSON.stringify(clean);
  if(options.contactId){
   let id=same?selected.id:'';
   if(!id&&(clean.design.ta||clean.css.ta||clean.design.me||clean.css.me)){
    if(styles.length>=BUBBLE_STYLE_LIMIT){busy=false;return ui.toast('最多存 12 套，请先在款式里整理');}
    id=newId();styles=cleanBubbleStyles([...styles,{id,name:(contact?.remark||contact?.name||'TA')+'的气泡',...clean}]);
   }
   return theme.updateAppearance({bubbleStyles:styles}).then(()=>data.setContactDress(options.contactId,{bubble:id||'soft'})).then(()=>{if(sheet.isConnected)ui.closeSheet();options.done?.();ui.toast('只给这位联系人换好了');}).catch(e=>{busy=false;showError(ctx,e);});
  }
  for(const id of ['me','ta']){
   const current=bubbleOn(next,id);if(isBubbleStyle(current)&&!styles.some(s=>s.id===current))Object.assign(next,pickBubble(next,id,'soft'));
   if(touched.has(id)&&(clean.design[id]||clean.css[id]))Object.assign(next,pickBubble(next,id,same?selected.id:'own'));
   else if(touched.has(id)&&(current==='own'||isBubbleStyle(current)))Object.assign(next,pickBubble(next,id,'soft'));
  }
  const patch=Object.fromEntries(['bubble','bubbleMe','bubbleTa','bubbleCss','bubbleDesign','bubbleStyles'].map(k=>[k,next[k]]));
  return theme.updateAppearance(patch).then(()=>{if(sheet.isConnected)ui.closeSheet();options.done?.();ui.toast('气泡存好了');}).catch(e=>{busy=false;showError(ctx,e);});
 }
 function applyShare(text,quiet=false){const newShare=readDesignShare(text),legacy=readShare(text);if(!newShare&&!legacy){if(!quiet)ui.toast('没有认出气泡分享');return false;}begin();draft=newShare??{design:{me:null,ta:null},css:legacy};touched.add('me');touched.add('ta');selectedStyle='';markIndex=0;paint();ui.toast('分享已应用到预览');return true;}
 sheet.addEventListener('paste',e=>{if(e.target.matches('[data-css],[data-import]')&&applyShare(e.clipboardData?.getData('text')??'',true))e.preventDefault();});
 wireDrag(preview,{select:(id,i)=>{group='marks';setSide(id,i,false);},read:(id,i)=>draft.design[id]?.stickers[i],begin,patch:(id,i,s,repaint)=>{if(!draft.design[id]?.stickers[i])return;draft.design[id].stickers[i]=cleanBubbleSticker(s);touched.add(id);if(repaint)paintPreview();},finish:(id,i)=>{paint();if(id)preview.querySelector(`.lv-${id==='me'?'mine':'theirs'} [data-mark-index="${i}"]`)?.focus();}});
 wire(sheet,{
  sequence:(_,b)=>{
   sequence=!sequence;
   b.textContent=sequence?'看单条':'看连发';
   b.setAttribute('aria-pressed',String(sequence));
   paintPreview();preview.scrollTop=0;
  },
  'pick-side':(id,b,e)=>{if(!e.target.closest('.lv-bubble-mark'))setSide(id);},
  side:id=>setSide(id), group:id=>{if(!GROUPS.some(([k])=>k===id))return;group=id;coalesce='';clearDelete();paint(0);},
  stop:key=>{stop=key;paintTools();},
  rotate:()=>{begin();touch(side);draft.design[side].angle=(r().angle+45)%360;paint();},
  radius:v=>{begin();touch(side);draft.design[side].radius.fill(Number(v));paint();},
  swatch:c=>{begin();touch(side);draft.design[side][colorKey()]=c;paint();},
  starter:id=>{begin();touch(side);draft.design[side]=starter(id,side);markIndex=0;paint();},
  mirror:()=>{begin();const target=side==='me'?'ta':'me';if(!draft.design[side]&&!draft.css[side])touch(side);draft.design[target]=clone(draft.design[side]);draft.css[target]=draft.css[side];touched.add(target);paint();ui.toast('已经照搬到另一边');},
  undo:()=>{const old=stack.pop();if(!old)return;({draft,styles,selectedStyle,side,markIndex,linked}=old);touched.clear();old.touched.forEach(x=>touched.add(x));coalesce='';paint();},
  reset:()=>{begin();draft.design[side]=startFor(side);draft.css[side]='';touched.add(side);selectedStyle='';markIndex=0;paint();},
  mark:i=>{markIndex=Number(i);paint();},'add-mark':src=>addMark({kind:'mark',src,anchor:'tr'}),'remove-mark':()=>{if(!r().stickers[markIndex])return;begin();touch(side);draft.design[side].stickers.splice(markIndex,1);markIndex=Math.max(0,markIndex-1);paint();},
  load:selectStyle,'save-style':()=>saveStyle(),'copy-style':()=>saveStyle(true),'rename-style':()=>{if(protectedStyle())return;const name=tools.querySelector('[data-style-name]')?.value.trim();const s=styles.find(s=>s.id===selectedStyle);if(s&&name){begin();s.name=name.slice(0,24);paintTools();}},
  'delete-style':()=>{if(!selectedStyle||protectedStyle())return;if(confirmDelete!==selectedStyle){confirmDelete=selectedStyle;paintTools();return;}begin();const deleted=selectedStyle;styles=styles.filter(s=>s.id!==deleted);for(const id of ['me','ta'])if(bubbleOn(prefs,id)===deleted){draft.design[id]=null;draft.css[id]='';touched.delete(id);}selectedStyle='';confirmDelete='';paint();},
  'clear-css':()=>{begin();draft.css[side]='';touched.add(side);paint();},
  share:async()=>{const share=writeDesignShare(draft);try{await globalThis.navigator.clipboard.writeText(share);ui.toast('复制好了（上传图不随分享）');}catch{const area=tools.querySelector('[data-import]');area.value=share;area.select();ui.toast('请手动复制选中文字，上传图不随分享');}},
  import:()=>applyShare(tools.querySelector('[data-import]')?.value??''),
  save,close:()=>ui.closeSheet(),
 },{input:e=>{const el=e.target;if(el.matches('[data-css]')){if(coalesce!=='css'){begin();coalesce='css';}draft.css[side]=el.value;touched.add(side);paintPreview();const bad=cssClean(el.value).bad;tools.querySelector('[data-bad]').innerHTML=badLines(bad);const lines=tools.querySelector('[data-lines]');lines.innerHTML=lineNumbers(el.value,bad);lines.scrollTop=el.scrollTop;sheet.querySelector('[data-act=undo]').disabled=false;return;}if(el.dataset.field)editField(el);},
 change:async e=>{coalesce='';const el=e.target;if(!el.matches('[data-upload]')||!el.files?.[0])return;if(r().stickers.length>=3)return ui.toast('每边最多 3 枚贴纸');const chosenSide=side;el.disabled=true;try{const src=await data.uploadBubbleSticker(el.files[0]);if(!sheet.isConnected)return;if(side!==chosenSide)setSide(chosenSide);addMark({kind:'upload',src,anchor:'tr'});}catch(error){showError(ctx,error);}finally{el.disabled=false;el.value='';}}});
 paint(0);
}
