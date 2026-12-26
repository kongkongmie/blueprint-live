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
