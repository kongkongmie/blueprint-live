const pigment = (n) => `var(--lv-${n})`;
function ginkgo(x, y, scale, rotate) {
  const edge = (t) => {
    const a = ((-155 + 135 * t) * Math.PI) / 180;
    const r =
      54 +
      6 * Math.sin(t * Math.PI) -
      6 * Math.exp(-((t - 0.52) ** 2) / 0.00045) +
      2 * Math.sin(t * 35) +
      1.2 * Math.sin(t * 88);
    return [r * Math.cos(a), r * Math.sin(a)];
  };
  const p = Array.from({ length: 94 }, (_, i) => edge(i / 93));
  const veins = p
    .filter((_, i) => i % 2 === 0)
    .map(
      ([a, b], i) =>
        `M0 0Q${a * 0.21} ${b * 0.41} ${a} ${b} M${a * 0.52} ${b * 0.61}Q${a * 0.63} ${b * 0.77} ${a + 1.6} ${b - 1}`,
    )
    .join(" ");
  return `<g transform="translate(${x} ${y}) rotate(${rotate}) scale(${scale})"><path d="M0 0 Q1 13 4 22" fill="none" stroke="${pigment("folio-leaf")}" stroke-width="1.3"/><path d="M0 0 Q-17 -12 ${p.map((a) => a.map((v) => v.toFixed(2)).join(" ")).join(" L")}Z" fill="${pigment("folio-leaf")}"/><path d="${veins}" fill="none" stroke="${pigment("folio-plate")}" stroke-width=".45" opacity=".8"/></g>`;
}
export function botanical() {
  let leaves = [
    [207, 169, 0.98, -42],
    [241, 138, 1.15, 27],
    [269, 112, 0.84, 56],
    [195, 119, 0.91, -39],
    [225, 93, 0.83, 15],
    [249, 67, 0.77, 62],
    [183, 76, 0.73, -30],
    [205, 51, 0.66, 16],
    [310, 141, 0.78, 48],
    [312, 90, 0.63, 75],
    [282, 59, 0.58, 30],
    [160, 145, 0.7, -70],
  ];
  return `<svg class="lv-art" viewBox="0 0 360 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="360" height="200" fill="${pigment("folio-plate")}"/><g fill="none" stroke="${pigment("folio-leaf")}" stroke-width="1.1"><path d="M152 212Q213 151 242 30M181 178Q216 164 280 116M191 158Q187 122 165 83M209 128Q245 112 277 72M217 106Q213 84 186 64M179 187Q166 170 150 151M195 171Q262 177 320 144M252 163Q298 145 315 98"/></g>${leaves.map((a) => ginkgo(...a)).join("")}<g stroke="${pigment("folio-leaf")}" opacity=".5"><path d="M12 19v-7h7m322 0h7v7m0 162v7h-7m-322 0h-7v-7" fill="none"/></g></svg>`;
}
export function station() {
  const c = pigment,
    windows = Array.from({ length: 9 }, (_, i) => {
      const a = 144 + i * 17.5,
        y = 100 - i * 1.14;
      return `<path d="M${a} ${y}l12-1v13l-12 1.8z" fill="${c("folio-plate")}"/>`;
    }).join("");
  const slats = Array.from({ length: 30 }, (_, i) => `M${100 + i * 9} 172l42-4`).join(" ");
  const dots = Array.from({ length: 95 }, (_, i) => `M${i * 4} 174l-15 17`).join(" ");
  return `<svg class="lv-art" viewBox="0 0 360 200" preserveAspectRatio="xMidYMid slice" aria-hidden="true"><rect width="360" height="200" fill="${c("folio-sky")}"/><circle cx="264" cy="59" r="37" fill="${c("folio-flare")}"/><g class="lv-rail-night"><circle cx="275" cy="47" r="32" fill="${c("folio-sky")}"/><g fill="${c("folio-carriage")}"><circle cx="112" cy="15" r="1.1"/><circle cx="155" cy="45" r=".8"/><circle cx="217" cy="18" r="1.2"/><circle cx="342" cy="49" r=".9"/></g></g><g fill="none" stroke="${c("folio-plate")}" opacity=".7"><path d="M0 26q119 21 242 7t141-12M0 32q132 23 248 7t130-11M0 48l360-21M0 21l360 37"/><path d="M24 25v110m-10-99h29m264-17v90m-11-80h27" stroke-width="2.5"/></g><path d="m0 108 39-12 24 6 40-20 27 9 44-27 21 9 24-12 43 23 37-14 61 19v57H0z" fill="${c("folio-hill")}"/><path d="M0 108h14v-8h11v8h14v-4h13v6h42v-9h9v12h17v33H0z" fill="${c("folio-plate")}"/><path d="M0 145l360-38v93H0z" fill="${c("folio-sky")}"/><path d="M0 157l360-40M0 166l360-45M0 179l360-51M0 198l360-62" stroke="${c("folio-plate")}" stroke-width="2.1"/><g fill="${c("folio-carriage")}" stroke="${c("folio-plate")}" stroke-width="2.4" stroke-linejoin="round"><path d="M60 132l15-32q3-8 17-11l28-4 188-14 10 4 8 33-200 40-55-1q-13-1-11-15z"/><path d="M120 85l14 7 184-17M134 92l-7 56M65 131l61 1 197-34M63 139l63 1 199-36"/><path d="m70 122 9-20q1-3 5-3l36-5-5 26z" fill="${c("folio-plate")}"/></g><path d="m74 136 13 0m18-1 11-1" stroke="${c("folio-flare")}" stroke-width="4"/>${windows}<g fill="${c("folio-plate")}"><path d="m66 146 5 9 43 1 12-9zM135 145l7 3 18-4 5-5zM278 116l5 4 12-4 3-5z"/><path d="M0 192l360-58v66H0z"/></g><path d="M0 188l360-56" stroke="${c("folio-flare")}" stroke-width="3"/><path d="${dots}" stroke="${c("folio-plate")}" stroke-width=".55" opacity=".55"/><path d="${slats}" stroke="${c("folio-sky")}" stroke-width=".5" opacity=".5"/></svg>`;
}
export function cat() {
  return `<svg width="50" height="38" viewBox="0 0 60 46" aria-label="猫猫探头" role="img"><g stroke="currentColor" stroke-width="1.8" fill="${pigment("sheet")}"><path d="M10 39Q8 31 12 21l1-13 12 8q5-2 11 0l11-8 2 17q5 9-1 14z"/><path d="M5 39h49 M18 25l4 1m13 0 4-2m-13 6q3 4 6-1m-21 1 7 2m23-2 9-2" fill="none"/></g></svg>`;
}
