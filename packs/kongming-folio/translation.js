// 双语气泡的译文：原文下面一行小字。点一下收成「译文」两个字，再点展开。
import { esc } from './parts.js';

export const translationLine = ({ translation }) => translation
    ? `<details class="lv-translation" open><summary><span>${esc(translation)}</span><small>译文</small></summary></details>` : '';
