import { BUBBLE_MARKS, cleanOwn } from '../../../../src/apps/kit.js';
import { btn, esc } from '../../parts.js';
import { markArt, MARK_NAMES } from '../../looks/bubble-marks.js';
import { STARTERS, starter } from '../../looks/bubble-presets.js';
import { recipeAttrs, stickerHTML } from '../../looks/bubble-design.js';
import { glyph, plate } from './designer-preview.js';

export const GROUPS=[['styles','款式'],['color','底色'],['type','文字'],['shape','形状'],['edge','边影'],['marks','贴纸'],['advanced','高级']];
const palette=['#ffffff','#dce7ea','#d8e6f4','#a2bbc9','#355780','#25445f','#16191f','#f4ead6','#e5cfad','#d2e1cf','#98af91','#dfbdc5','#a76560','#cabee0'];
const row=(a,b)=>`<div class="lv-bd-row">${a}${b}</div>`;
const title=(name,count='')=>`<h3>${name} <small>${count}</small></h3>`;
const hint=text=>`<p class="lv-bd-hint">${text}</p>`;
const color=(name,key,val)=>`<label class="lv-bd-well"><input aria-label="${name}" type="color" data-field="${key}" value="${esc(val)}"><span>${val}</span></label>`;
const slider=(name,key,value,min,max,unit='')=>`<label class="lv-bd-range"><span>${key==='angle'?'':name}</span><input type="range" aria-label="${name}" data-field="${key}" data-unit="${unit}" min="${min}" max="${max}" value="${value}" style="--lv-progress:${(value-min)*100/(max-min)}%"><output>${value}${unit}</output></label>`;
const check=(name,key,value)=>`<label class="lv-bd-check"><span>${name}</span><input type="checkbox" aria-label="${name}" data-field="${key}"${value?' checked':''}></label>`;
const segment=(key,value,list,illustrate=()=>'')=>`<div class="lv-bd-seg">${list.map(([id,label])=>`<label><input type="radio" name="lv-bd-${key}" data-field="${key}" value="${id}"${id===value?' checked':''}>${illustrate(id)}${label}</label>`).join('')}</div>`;
const colors=val=>`<div class="lv-bd-palette" aria-label="颜色灵感">${palette.map(c=>`<button type="button" data-act="swatch:${c}" aria-pressed="${val===c}" title="${c}" aria-label="颜色 ${c}" style="--lv-bd-swatch:${c}"></button>`).join('')}</div>`;
const action=(act,text)=>btn(act,text,'lv-bd-action');
const more=(label,body)=>`<details class="lv-bd-more"><summary>${label}</summary>${body}</details>`;
const textures=[['none','无'],['paper','纸丝'],['dots','点阵'],['lines','横纹']];
const lines=[['solid','实线'],['dashed','虚线'],['dotted','点线'],['double','双线']];
const corners=['左上','右上','右下','左下'];

function paint(r,stop){
 const key=r.gradient?stop:'bg';
 const ends=r.gradient?`<div class="lv-bd-stops">${['bg','bg2'].map((k,i)=>btn('stop:'+k,`<i style="--lv-chip:${r[k]}"></i>${i?'终点':'起点'}`,key===k?'lv-bd-chosen':'')).join('')}</div>`:'';
 return `${row(segment('gradient',String(r.gradient),[['false','纯色'],['true','渐变']]),check('毛玻璃','glass',r.glass))}
 ${row(ends||title('填充色'),color(key==='bg'?'第一色':'第二色',key,r[key]))}
 ${colors(r[key])}
 ${r.gradient?`<div class="lv-bd-angle">${btn('rotate',glyph('arrow'),'','顺转 45 度')}${slider('渐变方向','angle',r.angle,0,360,'°')}</div>`:''}
 ${slider('不透明度','opacity',r.opacity,0,100,'%')}
 ${title('底纹')}${segment('texture',r.texture,textures,id=>`<i class="lv-bd-pattern" data-pattern="${id}"></i>`)}
 ${r.texture!=='none'?slider('浓淡','textureOpacity',r.textureOpacity,0,30,'%'):''}`;
}
function marks(r,index){
 const s=r.stickers[index];
 const slots=r.stickers.map((m,i)=>btn('mark:'+i,m.kind==='mark'?markArt(m.src):`<img src="${esc(m.src)}" alt="">`,'lv-bd-markslot'+(i===index?' lv-bd-chosen':''),'贴纸 '+(i+1))).join('');
 const upload=`<label class="lv-bd-upload">${glyph('upload')}上传<input type="file" accept="image/png,image/webp,image/jpeg,image/gif" aria-label="上传贴纸" data-upload></label>`;
 return `${row(title('贴纸',r.stickers.length+' / 3'),upload)}
 <div class="lv-bd-markgrid">${BUBBLE_MARKS.map(id=>btn('add-mark:'+id,markArt(id),'lv-bd-markpick',MARK_NAMES[id])).join('')}</div>
 ${s?`${row(`<div class="lv-bd-slots">${slots}</div>`,btn('remove-mark',glyph('trash')+'取下','','取下这枚'))}
 ${hint('在画布上拖动贴纸，或用方向键微调。')}
 ${slider('大小','mark.size',s.size,12,72,'px')}${slider('旋转','mark.angle',s.angle,-180,180,'°')}${slider('不透明度','mark.opacity',s.opacity,0,100,'%')}
 ${row(segment('mark.layer',s.layer,[['under','字下'],['over','字上 · 淡']]),check('翻转','mark.flip',s.flip))}
 ${more('定位微调',segment('mark.anchor',s.anchor,['tl','tr','br','bl'].map((id,i)=>[id,corners[i]]))+slider('横向','mark.x',s.x,-32,64,'px')+slider('纵向','mark.y',s.y,-32,64,'px'))}`:hint('点一枚贴上，再到画布上拖一拖。')}
 ${check('连续消息每条都贴','repeat',r.repeat)}`;
}

function collection({styles,selectedStyle,side,confirmDelete,r,protectedStyle}){
 const selected=styles.find(s=>s.id===selectedStyle);
 const active=rec=>JSON.stringify(rec)===JSON.stringify(r)?'lv-bd-chosen':'';
 const cards=STARTERS.slice(0,3).map(([id,name],i)=>{
  const rec=starter(id,side);
  const sample=`<span class="lv-bd-print" data-print="${id}"${recipeAttrs(rec)}>${plate(id)}<span class="lv-skin">${['晚安','见字安','入秋了'][i]}${stickerHTML(rec)}</span></span>`;
  return btn('starter:'+id,sample+'<span>'+name+'</span>',active(rec),name);
 }).join('');
 const basics=STARTERS.slice(3).map(([id,name])=>btn('starter:'+id,`<i${recipeAttrs(starter(id,side))}></i>${name}`,active(starter(id,side)))).join('');
 const saved=styles.map(s=>btn('load:'+s.id,esc(s.name),selectedStyle===s.id?'lv-bd-chosen':'',s.name)).join('');
 return `${row(title('灵感手札'),hint('选一款，再动手改改'))}
 <div class="lv-bd-cards">${cards}</div>
 <div class="lv-bd-basics">${basics}</div>
 ${title('我的款式',styles.length+' / 12')}
 ${saved?`<div class="lv-bd-saved">${saved}</div>`:''}
 ${row(`<input type="text" aria-label="款式名" maxlength="24" data-style-name value="${esc(selected?.name??'')}" placeholder="给这款气泡起个名字">`,action('save-style',selected&&!protectedStyle?'更新款式':'存成款式'))}
 ${selected&&!protectedStyle?`<div class="lv-bd-actions">${action('copy-style','另存一份')}${action('rename-style','改名')}${action('delete-style',confirmDelete===selectedStyle?'确认删除':'删除')}</div>`:''}
 ${hint(protectedStyle?'编辑后会另存一份，原款式保留。':'在右上角保存后，就能在联系人里选用。')}`;
}
export function controls(state) {
 const {group,r,markIndex,draft,side,linked,stop}=state;
 if(group==='color')return paint(r,stop);
 if(group==='type')return `${row(title('文字颜色'),check('自动字色','autoInk',!r.ink))}
 ${r.ink?row(hint('自选字色'),color('文字颜色','ink',r.ink))+colors(r.ink):''}
 <p class="lv-bd-hint" data-contrast role="status"></p>
 ${title('文字大小')}${slider('字号','font',r.font,12,20,'px')}`;
 if(group==='shape')return `${row(title('圆角'),check('四角联动','linked',linked))}
 <div class="lv-bd-shapes">${[0,6,14,28].map(v=>btn('radius:'+v,`<i style="border-radius:${v}px"></i>${v}`,r.radius.every(x=>x===v)?'lv-bd-chosen':'',v+' 像素')).join('')}</div>
 ${corners.slice(0,linked?1:4).map((name,i)=>slider(linked?'四角':name,'radius'+i,r.radius[i],0,28,'px')).join('')}
 ${row(title('气泡留白'),check('小尾巴','tail',r.tail))}${slider('左右','padX',r.padX,6,24,'px')}${slider('上下','padY',r.padY,4,18,'px')}`;
 if(group==='edge')return `${row(title('描边'),color('边框颜色','border',r.border))}${colors(r.border)}
 ${segment('line',r.line,lines,id=>`<i class="lv-bd-line" style="border-top-style:${id}"></i>`)}
 ${slider('粗细','width',r.width,0,4,'px')}${title('投影')}${slider('深浅','shadow',r.shadow,0,5)}`;
 if(group==='marks')return marks(r,markIndex);
 if(group==='styles')return collection(state);
 const result=cleanOwn(draft.css[side],(prop,val)=>globalThis.CSS?.supports?.(prop,val)??true);
 return `${row(title('高级 CSS'),btn('clear-css','清空'))}
 <div class="lv-ownedit lv-bd-ownedit"><ol data-lines aria-hidden="true">${lineNumbers(draft.css[side],result.bad)}</ol><textarea rows="5" wrap="off" data-css aria-label="气泡样式" spellcheck="false" autocapitalize="off" autocomplete="off" placeholder="color: #26384a;">${esc(draft.css[side])}</textarea></div>
 <div class="lv-ownbad" data-bad role="status">${badLines(result.bad)}</div>
 ${hint('每行一条属性，优先于可视化配方。')}${title('分享与导入')}
 <textarea rows="2" data-import aria-label="粘贴气泡分享" placeholder="粘贴气泡配方或旧 CSS 分享"></textarea>
 <div class="lv-bd-actions">${action('import','应用分享')}${action('share','复制分享')}</div>${hint('仅分享内置贴纸，上传图片会移除。')}`;
}
export const badLines=bad=>bad.slice(0,6).map(b=>`<p><b>第 ${b.from} 行</b>${esc(b.why)}</p>`).join('')+(bad.length>6?`<p>另有 ${bad.length-6} 处</p>`:'');

export const lineNumbers=(text,bad)=>Array.from({length:Math.max(5,text.split("\n").length)},(_,i)=>`<li${bad.some(b=>i+1>=b.from&&i+1<=b.to)?' class="lv-bad"':''}>${i+1}</li>`).join('');
