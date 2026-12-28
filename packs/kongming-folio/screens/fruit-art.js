// 果实时间 · 原创线描，按已过时长换一档，不需要图片、动画循环或模型。
export const growthStage = (elapsed, total, full = false) => full ? 3 : !total ? 0 : Math.min(2, Math.max(0, Math.floor(elapsed / total * 3)));
export const growthLabels = ['萌芽', '开花', '坐果', '成熟'];
export function fruitArt(stage = 0) {
    return `<svg class="lv-fruit-art" data-growth="${stage}" viewBox="0 0 96 96" aria-hidden="true" fill="none" stroke-linecap="round" stroke-linejoin="round">
        <g class="lv-fruit-ground"><path d="M22 78Q48 73 74 78M32 83H64"/><path d="M48 75V19" stroke-dasharray="1 5" opacity=".3"/></g>
        <g data-stage="0"><ellipse class="lv-fruit-seed" cx="48" cy="69" rx="8" ry="4"/><path class="lv-fruit-stem" d="M48 69V51Q47 42 39 36"/><path class="lv-fruit-leaf" d="M47 54Q26 57 25 39Q43 38 47 54ZM49 48Q49 29 69 29Q70 46 49 48Z"/><path class="lv-fruit-vein" d="m32 44 14 9m15-18-11 13"/></g>
        <g data-stage="1"><path class="lv-fruit-stem" d="M48 76V35"/><path class="lv-fruit-leaf" d="M48 59Q24 62 22 44Q41 41 48 59ZM48 67Q64 48 76 54Q70 71 48 67Z"/><path class="lv-fruit-flower" d="M48 17q8-11 9 2 13-2 8 9 11 8-1 13-4 12-15 3-11 9-16-3-13-5-2-13-5-11 8-9 1-13 9-2Z"/><circle class="lv-fruit-seed" cx="48" cy="31" r="5"/></g>
        <g data-stage="2"><path class="lv-fruit-stem" d="M48 21Q50 35 48 47"/><path class="lv-fruit-leaf" d="M50 32Q28 31 26 15Q43 15 50 32ZM51 27Q61 10 76 17Q69 33 51 27Z"/><path class="lv-fruit-unripe" d="M48 43C27 34 19 55 27 68s34 15 43-2S68 35 48 43Z"/><path class="lv-fruit-vein" d="M48 43l-8 7 8-3 9 3-7-7m-17 8q-8 10-1 18"/></g>
        <g data-stage="3"><path class="lv-fruit-ripe" d="M48 35C31 25 14 37 16 55c2 19 18 27 32 25 15 2 31-6 32-25 1-18-15-30-32-20Z"/><path class="lv-fruit-stem" d="M48 35Q42 22 49 15"/><path class="lv-fruit-leaf" d="M48 32Q32 26 22 17Q43 12 49 29Q61 13 78 19Q66 32 52 33L60 43 48 38 36 44Z"/><path class="lv-fruit-glint" d="M30 43Q21 55 30 65M34 70l3 2"/><path class="lv-fruit-vein" d="M48 38Q43 54 46 72M55 39Q64 54 59 72" opacity=".35"/></g>
    </svg>`;
}