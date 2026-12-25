// 八枚小印共用 64 格版心。内置轮廓同时是 2× 纸印的制版底稿。
export const plates = {
    ridge: 'M6 45 26 19l10 14 6-7 16 19ZM18 30l7-1 3 4 3-6M11 49h30m4 0h6M47 16a5 5 0 1 1-10 0 5 5 0 1 1 10 0',
    cat: 'M15 46q1-9 10-13-7-4-5-13l1-8 9 6q4-1 8 1l8-5-1 11q2 7-6 10 6 6 4 15H20Q5 48 11 35q4-6 6 0-5 8 2 10M26 26l3 1m11-1-3 1M32 30h2M27 50v-7m8 7v-7',
    sprig: 'M19 54q15-13 18-33M34 31q-15-1-17-15 17 1 17 15Zm-6 13Q13 46 10 34q12-2 18 10Zm9-22Q32 11 45 8q2 10-8 14ZM33 35q5-14 20-12-5 12-20 12ZM25 48q13-12 23-5-8 10-23 5Z',
    book: 'M10 19q13-5 22 3 9-8 22-3v26q-13-5-22 3-9-8-22-3Zm22 3v26M16 25q6-2 11 1m-11 5q6-2 11 1m-11 5h6M40 18v15l4-4 4 3V18',
    lute: 'M35 28 46 11l5 4-13 16q5 9-4 10-3 14-15 9Q6 42 17 32q7 0 8-5 4-6 10 1ZM22 39l7 5m5-9a4 4 0 1 1-8 0 4 4 0 1 1 8 0M44 11l7 6',
    crane: 'M8 32q12-3 17 1Q14 21 17 11q10 3 18 18 0-13 10-12l10 5-11-1q-3 0-3 8-2 19-25 9L8 32ZM28 41l-6 12m13-13 5 12M19 19l11 12',
    lamp: 'M17 47h30l-5-7H22l-5 7Zm5-7 2-17h16l2 17M21 23h22L32 10Zm11 3q-10 11 0 11t0-11M9 29h7m32 0h7M12 14l5 4m30 0 5-4M23 51h18',
    fish: 'M10 30Q24 11 44 29l10-8q-4 10 0 20l-10-8Q24 51 10 30ZM23 21q8 11 0 18M18 29h1m8-5q13-14 11 1M17 47h20m4 0h4M16 15a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
};
export const landscape = {
    ferry: 'M175 98h68l-9 7h-48ZM208 95V28l-29 65ZM212 51l24 42h-24Z',
    cape: 'M141 110l41-14 11-27 21 6 8 16 55 19M192 69l3-25h10l4 28M192 44h16l-8-9Z',
    islet: 'M110 109q62-20 92-17t73 17M192 92V42m-22 51V68m38 24V59M192 24l-19 42h38Zm-22 28-14 31h28Zm38-12-16 38h32Z',
    sails: 'M141 86h46l-6 5h-31ZM166 84V47l-17 37ZM213 107h58l-8 5h-42ZM240 104V35l-25 69ZM244 54v50h21Z',
};
export function shore(scene) {
    return `<svg viewBox="0 0 360 140" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><circle cx="264" cy="39" r="18" fill="currentColor" opacity=".55"/><path fill="currentColor" opacity=".3" d="M0 95Q70 46 145 83T295 60L360 42V140H0Z"/><path fill="none" stroke="currentColor" stroke-width="1.5" d="${landscape[scene]}M82 112h122m10 5h68m-117 6h44"/></svg>`;
}
