// 只从已清洗配方生成 CSS 变量和绝对定位装饰；不把用户文字拼入 CSS。
import { cleanBubbleRecipe, cleanOwn } from '../../../src/apps/kit.js';
import { markArt } from './bubble-marks.js';
const rgb = hex => [1,3,5].map(i=>parseInt(hex.slice(i,i+2),16));
const lum = v => v.map(x=>(x/=255)<=.04045?x/12.92:((x+.055)/1.055)**2.4).reduce((s,x,i)=>s+x*[.2126,.7152,.0722][i],0);
const contrast=(a,b)=>(Math.max(a,b)+.05)/(Math.min(a,b)+.05);
const esc = s => String(s ?? '').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[c]);
export function bubbleInk(recipe, mode) {
 const r=cleanBubbleRecipe(recipe); if(!r)return {ink:'var(--lv-ink)',ratio:99};
 const surface=rgb(mode==='night'?'#20232a':'#f5f4f1');
 const colors=[r.bg,...(r.gradient?[r.bg2]:[])].map(hex=>lum(rgb(hex).map((v,i)=>v*r.opacity/100+surface[i]*(1-r.opacity/100))));
 const score=hex=>Math.min(...colors.map(l=>contrast(l,lum(rgb(hex)))));
 const light='#ffffff',dark=score('#16191f')>=4.5?'#16191f':'#000000',ink=r.ink||(score(light)>score(dark)?light:dark);
 return {ink,ratio:score(ink)};
}
const rgba=(hex,opacity)=>`rgb(${rgb(hex).join(' ')} / ${opacity/100})`;
export function recipeAttrs(raw) {
 const r=cleanBubbleRecipe(raw);if(!r)return '';
 const bg=rgba(r.bg,r.opacity), bg2=rgba(r.bg2,r.opacity), day=bubbleInk(r,'day'), night=bubbleInk(r,'night'), opaque=bubbleInk({...r,opacity:100},'day');
 const pattern={none:'none',paper:`repeating-linear-gradient(45deg,transparent 0 3px,rgb(120 115 110 / ${r.textureOpacity/100}) 4px 5px)`,dots:`radial-gradient(rgb(120 115 110 / ${r.textureOpacity/100}) 1px,transparent 1.6px)`,lines:`repeating-linear-gradient(0deg,transparent 0 14px,rgb(120 115 110 / ${r.textureOpacity/100}) 14px 15px)`}[r.texture];
 const vals={'bg':r.gradient?`linear-gradient(${r.angle}deg,${bg},${bg2})`:bg,'opaque':r.gradient?`linear-gradient(${r.angle}deg,${r.bg},${r.bg2})`:r.bg,'tail':bg,'day':day.ink,'night':night.ink,'opaque-ink':opaque.ink,'font':r.font+'px','radius':r.radius.map(x=>x+'px').join(' '),'pad':`${r.padY}px ${r.padX}px`,'border':`${r.width}px ${r.line} ${r.border}`,'shadow':r.shadow?`0 ${r.shadow}px ${r.shadow*3}px rgb(0 0 0 / ${r.shadow*.055})`:'none','texture':pattern,'texture-size':r.texture==='dots'?'8px 8px':'auto','glass':r.glass?'blur(7px)':'none'};
 return ` data-bubble-design${r.glass?' data-bubble-glass':''}${r.tail?' data-bubble-tail':''}${!r.ink&&(day.ratio<4.5||night.ratio<4.5)?' data-bubble-contrast':''} style="${esc(Object.entries(vals).map(([k,v])=>`--lv-bd-${k}:${v}`).join(';'))}"`;
}
export function stickerHTML(raw,continued=false) {
 const r=cleanBubbleRecipe(raw);if(!r||continued&&!r.repeat)return '';
 return r.stickers.map((s,i)=>{
  const [v,h]=s.anchor.split(''), opacity=s.opacity/100;
  const style=`${h==='l'?'left':'right'}:${s.x}px;${v==='t'?'top':'bottom'}:${s.y}px;width:${s.size}px;height:${s.size}px;transform:rotate(${s.angle}deg) scaleX(${s.flip?-1:1});opacity:${s.layer==='over'?Math.min(opacity,.65):opacity}`;
  return `<span class="lv-bubble-mark" data-mark-index="${i}" data-layer="${s.layer}" style="${style}" aria-hidden="true">${s.kind==='mark'?markArt(s.src):`<img src="${esc(s.src)}" alt="" decoding="async" loading="lazy" draggable="false">`}</span>`;
 }).join('');
}
export const advancedAttrs = css => {const cleaned=cleanOwn(css).css;return cleaned?` style="${esc(cleaned.replace(/\n/g,''))}"`:'';};
export function decorateVoice(html,look,continued) {
 if(!look.recipe&&!look.saved)return html;
 return html.replace('class="lv-rich lv-audio lv-skin"',`class="lv-rich lv-audio lv-skin"${advancedAttrs(look.css)}`).replace('</summary>',stickerHTML(look.recipe,continued)+'</summary>');
}
