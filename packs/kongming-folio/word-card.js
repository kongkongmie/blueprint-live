// 文字表情：没有图的表情写成一张小贴纸。表情包删了、找不到图的旧表情也落在这里。
import { esc } from './parts.js';

export const wordCard = words => `<span class="lv-wordcard${Array.from(String(words ?? '')).length > 12 ? ' lv-wordcard-long' : ''}"><b>${esc(words || '表情')}</b></span>`;
