// 气泡款的名单和挂法；画法在同目录 bubbles.css。三款老的在单独选时也走这里，好和另一边分开。
import { OWN } from '../../../src/apps/kit.js';

export const BUBBLES = [
    { id: 'soft', name: '柔墨' }, { id: 'line', name: '细线' }, { id: 'solid', name: '实色' },
    { id: 'fold', name: '折角' }, { id: 'torn', name: '撕边' }, { id: 'tape', name: '便签' }, { id: 'plate', name: '蓝晒' },
];
const known = new Set([...BUBBLES.map(b => b.id), OWN]);

/** 消息那一行要加的属性。没单独选款就什么都不加，整台手机照老样子画。 */
export const bubbleAttr = id => (known.has(id) ? ` data-bub="${id}"` : '');
/** 语音条是卡片，单独挂上才跟着气泡走；别的卡片（红包、位置、链接）保持原样。 */
export const skinVoice = (html, id) => (known.has(id) ? html.replace('class="lv-rich lv-audio"', 'class="lv-rich lv-audio lv-skin"') : html);
export const skinClass = id => (known.has(id) ? 'lv-skin' : '');
