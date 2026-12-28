import { cleanBubbleRecipe } from '../../../src/apps/kit.js';
const mark=(src,anchor='tr',extra={})=>({kind:'mark',src,anchor,x:-5,y:-7,size:28,...extra});
// 起手是成套风格，不是随机颜色。原生七款保留为选择入口；这里给能继续编辑的近似配方。
const PAIRS={
 'soft': {bg:'#dce7ea',bg2:'#a9c5d5',radius:[16,16,16,16]},
 'line': {bg:'#eef3f6',opacity:22,width:1,border:'#91a8ba',radius:[8,8,8,8]},
 'solid': {bg:'#355780',radius:[12,12,12,12]},
 'fold': {bg:'#eae0cb',radius:[3,3,2,3],width:1,border:'#d0b893'},
 'torn': {bg:'#ece4d6',radius:[2,4,2,3],texture:'paper',textureOpacity:8},
 'tape': {bg:'#f3e8c7',radius:[3,3,3,3],stickers:[mark('tape','tl',{size:33,x:9,y:-11})]},
 'plate': {bg:'#25445f',bg2:'#547c98',gradient:true,width:1,border:'#accbd8',radius:[3,3,3,3],texture:'lines',textureOpacity:5},
 'moon': {bg:'#d8e6f4',bg2:'#a2bbc9',gradient:true,angle:145,opacity:88,glass:true,radius:[16,16,5,16],width:1,border:'#bacdde',stickers:[mark('moon','tr',{size:27}),mark('spark','bl',{size:16,x:2,y:-5})]},
 'letter': {bg:'#f4ead6',bg2:'#e5cfad',gradient:true,angle:120,radius:[5,5,5,5],width:1,line:'dashed',border:'#ba9764',texture:'paper',textureOpacity:6,stickers:[mark('stamp','tr',{angle:8,size:31})]},
 'ginkgo': {bg:'#d2e1cf',bg2:'#f3e6ba',gradient:true,angle:145,radius:[11,11,11,4],border:'#98af91',width:1,stickers:[mark('ginkgo','tl',{angle:-17,size:34}),mark('leaf','br',{size:21,x:-8,y:-6})]},
};
export const STARTERS=[['moon','月光信号'],['letter','未寄的信'],['ginkgo','银杏手札'],['soft','柔墨'],['line','细线'],['solid','实色'],['fold','折角'],['torn','撕边'],['tape','便签'],['plate','蓝晒']];
export function starter(id='soft',side='me') {
 const r=structuredClone(PAIRS[id]??PAIRS.soft);
 if(id==='soft'&&side==='ta')r.bg='#f1ede4';
 return cleanBubbleRecipe(r);
}
