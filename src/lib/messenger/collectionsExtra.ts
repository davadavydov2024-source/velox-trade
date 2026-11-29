/**
 * Дополнительные коллекции NFT, нарисованные кодом (оригинальные рисунки): «Слизни», «Привидения», «Грибы».
 * Модель = сочетание признаков (цвет × лицо × аксессуар), у каждого признака свой вес, поэтому у моделей разная редкость.
 * Рисунок — строка SVG в квадрате 100×100; анимация — классы mx-nf-* из messenger.css.
 */

export interface ExtraItem { name: string; rarity: number; svg: string }
type Opt = { name: string; w: number };

/** Приводит веса к промилле: сумма по коллекции ровно 1000. */
function normalize(w: number[]): number[] {
  const sum = w.reduce((a, b) => a + b, 0);
  const r = w.map((x) => Math.max(1, Math.round((x * 1000) / sum)));
  r[r.indexOf(Math.max(...r))] += 1000 - r.reduce((a, b) => a + b, 0);
  return r;
}

/** Все сочетания признаков → список моделей с названием «А · Б · В». */
function build(dims: Opt[][], draw: (idx: number[], k: number) => string): ExtraItem[] {
  let acc: { name: string; w: number; idx: number[] }[] = [{ name: "", w: 1, idx: [] }];
  dims.forEach((d, di) => {
    const next: typeof acc = [];
    for (const a of acc) d.forEach((o, oi) => next.push({ name: di === 0 ? o.name : `${a.name} · ${o.name}`, w: a.w * o.w, idx: [...a.idx, oi] }));
    acc = next;
  });
  const r = normalize(acc.map((a) => a.w));
  return acc.map((a, k) => ({ name: a.name, rarity: r[k], svg: draw(a.idx, k) }));
}

const STAR = "M0 -5L1.3 -1.3L5 0L1.3 1.3L0 5L-1.3 1.3L-5 0L-1.3 -1.3Z";
const spark = (x: number, y: number, s: number, d: number) =>
  `<g transform="translate(${x} ${y}) scale(${s})"><path class="mx-nf mx-nf-twinkle" d="${STAR}" fill="#fff" style="animation-delay:${d}s"/></g>`;
const lid = (cx: number, cy: number, rx: number, ry: number, fill: string, d: number) =>
  `<ellipse class="mx-nf mx-nf-blink" cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" fill="${fill}" style="animation-delay:${d}s"/>`;
const eye = (cx: number, cy: number, r: number) =>
  `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#fff"/><circle cx="${cx + 0.6}" cy="${cy + 0.8}" r="${r * 0.58}" fill="#1b1530"/><circle cx="${cx - 0.9}" cy="${cy - 0.9}" r="${r * 0.2}" fill="#fff"/>`;

/* ═════════ СЛИЗНИ: цвет × лицо ═════════ */
const SLIME_COLORS = [
  { name: "Мятный", w: 30, a: "#a7f3d0", b: "#14b8a6" }, { name: "Малиновый", w: 25, a: "#fda4af", b: "#e11d48" },
  { name: "Лавандовый", w: 20, a: "#ddd6fe", b: "#7c3aed" }, { name: "Лимонный", w: 12, a: "#fef08a", b: "#eab308" },
  { name: "Небесный", w: 8, a: "#bae6fd", b: "#0ea5e9" }, { name: "Мандариновый", w: 5, a: "#fed7aa", b: "#ea580c" },
];
const SLIME_FACES: Opt[] = [{ name: "Улыбка", w: 40 }, { name: "Удивление", w: 30 }, { name: "Котик", w: 20 }, { name: "Сон", w: 10 }];
export const SLIME_ITEMS = build(
  [SLIME_COLORS.map(({ name, w }) => ({ name, w })), SLIME_FACES],
  ([ci, fi], k) => {
    const c = SLIME_COLORS[ci], id = `sl${k}`;
    const open = fi !== 3;
    const eyes = open ? `${eye(38, 60, 6)}${eye(62, 60, 6)}${lid(38, 60, 6.6, 6.6, c.a, 0.2 + (k % 5) * 0.2)}${lid(62, 60, 6.6, 6.6, c.a, 0.22 + (k % 5) * 0.2)}`
      : `<path d="M32 61Q38 54 44 61M56 61Q62 54 68 61" stroke="#1b1530" stroke-width="2.4" fill="none" stroke-linecap="round"/>`;
    const mouth = [
      `<path d="M42 71Q50 78 58 71" stroke="#1b1530" stroke-width="2.2" fill="none" stroke-linecap="round"/>`,
      `<ellipse cx="50" cy="73" rx="3.2" ry="4.2" fill="#1b1530"/>`,
      `<path d="M44 71Q47 75 50 71Q53 75 56 71" stroke="#1b1530" stroke-width="2" fill="none" stroke-linecap="round"/><ellipse cx="29" cy="69" rx="4.5" ry="2.8" fill="#fb7185" opacity=".6"/><ellipse cx="71" cy="69" rx="4.5" ry="2.8" fill="#fb7185" opacity=".6"/>`,
      `<path d="M44 72Q50 76 56 72" stroke="#1b1530" stroke-width="2" fill="none" stroke-linecap="round"/>`,
    ][fi];
    return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.a}"/><stop offset="1" stop-color="${c.b}"/></linearGradient></defs>`
      + `<ellipse cx="50" cy="88" rx="31" ry="4.6" fill="#000" opacity=".2"/>`
      + `<g class="mx-nf mx-nf-squish" style="transform-origin:50% 86%;animation-delay:${(k % 7) * 0.2}s">`
      + `<path d="M17 79C12 50 29 25 50 25C71 25 88 50 83 79C83 87 71 89 50 89C29 89 17 87 17 79Z" fill="url(#${id})" stroke="${c.b}" stroke-width="1.6"/>`
      + `<ellipse cx="34" cy="42" rx="8" ry="4.2" fill="#fff" opacity=".55" transform="rotate(-30 34 42)"/>${eyes}${mouth}</g>`
      + spark(82, 24, 1.2, (k % 4) * 0.5) + spark(16, 58, 0.8, 1.2);
  },
);

/* ═════════ ПРИВИДЕНИЯ: цвет × аксессуар ═════════ */
const GHOST_COLORS = [
  { name: "Белое", w: 30, a: "#ffffff", b: "#cbd5e1" }, { name: "Мятное", w: 22, a: "#d1fae5", b: "#6ee7b7" },
  { name: "Розовое", w: 20, a: "#ffe4f1", b: "#f9a8d4" }, { name: "Лиловое", w: 16, a: "#ede9fe", b: "#a78bfa" }, { name: "Голубое", w: 12, a: "#e0f2fe", b: "#7dd3fc" },
];
const GHOST_ACC: Opt[] = [{ name: "Без аксессуара", w: 35 }, { name: "Бантик", w: 25 }, { name: "Колпак", w: 18 }, { name: "Корона", w: 12 }, { name: "Очки", w: 10 }];
export const GHOST_ITEMS = build(
  [GHOST_COLORS.map(({ name, w }) => ({ name, w })), GHOST_ACC],
  ([ci, ai], k) => {
    const c = GHOST_COLORS[ci], id = `gh${k}`;
    const acc = [
      "",
      `<path d="M50 30L40 24Q38 30 44 33ZM50 30L60 24Q62 30 56 33Z" fill="#f43f5e"/><circle cx="50" cy="30" r="3" fill="#fb7185"/>`,
      `<path d="M38 32L50 8L62 32Z" fill="#8b5cf6"/><circle cx="50" cy="8" r="3" fill="#fde047"/><path d="M41 28H59" stroke="#fde047" stroke-width="2"/>`,
      `<path d="M36 30L34 16L43 23L50 12L57 23L66 16L64 30Z" fill="#fde047" stroke="#eab308" stroke-width="1.2"/>`,
      `<circle cx="39" cy="50" r="8" fill="none" stroke="#1b1530" stroke-width="2.2"/><circle cx="61" cy="50" r="8" fill="none" stroke="#1b1530" stroke-width="2.2"/><path d="M47 50H53" stroke="#1b1530" stroke-width="2.2"/>`,
    ][ai];
    return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.a}"/><stop offset="1" stop-color="${c.b}"/></linearGradient></defs>`
      + `<ellipse cx="50" cy="90" rx="22" ry="3.6" fill="#000" opacity=".18"/>`
      + `<g class="mx-nf mx-nf-bob" style="transform-origin:50% 80%;animation-delay:${(k % 6) * 0.25}s">`
      + `<path d="M22 84V46C22 28 34 16 50 16C66 16 78 28 78 46V84L69 77L60 84L50 77L40 84L31 77Z" fill="url(#${id})" stroke="${c.b}" stroke-width="1.6" stroke-linejoin="round"/>`
      + `<ellipse cx="36" cy="30" rx="6" ry="3.2" fill="#fff" opacity=".6" transform="rotate(-35 36 30)"/>`
      + `<ellipse cx="39" cy="50" rx="4.2" ry="5.4" fill="#1b1530"/><ellipse cx="61" cy="50" rx="4.2" ry="5.4" fill="#1b1530"/>`
      + `<circle cx="37.8" cy="48" r="1.3" fill="#fff"/><circle cx="59.8" cy="48" r="1.3" fill="#fff"/>`
      + lid(39, 50, 4.8, 6, c.a, 0.3 + (k % 5) * 0.2) + lid(61, 50, 4.8, 6, c.a, 0.33 + (k % 5) * 0.2)
      + `<ellipse cx="30" cy="60" rx="4.4" ry="2.6" fill="#fb7185" opacity=".5"/><ellipse cx="70" cy="60" rx="4.4" ry="2.6" fill="#fb7185" opacity=".5"/>`
      + `<path d="M44 62Q50 68 56 62" stroke="#1b1530" stroke-width="2.2" fill="none" stroke-linecap="round"/>${acc}</g>`
      + spark(84, 28, 1.1, (k % 3) * 0.6) + spark(14, 44, 0.8, 1.4);
  },
);

/* ═════════ ГРИБЫ: цвет шляпки × узор ═════════ */
const SHROOM_COLORS = [
  { name: "Красный", w: 30, a: "#f87171", b: "#b91c1c" }, { name: "Оранжевый", w: 24, a: "#fdba74", b: "#c2410c" },
  { name: "Лиловый", w: 20, a: "#c4b5fd", b: "#6d28d9" }, { name: "Голубой", w: 14, a: "#7dd3fc", b: "#0369a1" }, { name: "Розовый", w: 12, a: "#f9a8d4", b: "#be185d" },
];
const SHROOM_SPOTS: Opt[] = [{ name: "Горошек", w: 50 }, { name: "Крупный горох", w: 30 }, { name: "Звёздочки", w: 20 }];
export const SHROOM_ITEMS = build(
  [SHROOM_COLORS.map(({ name, w }) => ({ name, w })), SHROOM_SPOTS],
  ([ci, si], k) => {
    const c = SHROOM_COLORS[ci], id = `sh${k}`;
    const spots = [
      [[30, 38, 5], [52, 28, 4], [68, 42, 5.5], [44, 46, 3.4], [78, 54, 3.4], [22, 54, 3.4]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" opacity=".9"/>`).join(""),
      [[34, 40, 8], [62, 34, 9], [50, 52, 6]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" opacity=".9"/>`).join(""),
      [[32, 40, 1.3], [54, 30, 1.6], [68, 44, 1.3], [46, 50, 1]].map(([x, y, s]) => `<path transform="translate(${x} ${y}) scale(${s})" d="${STAR}" fill="#fff"/>`).join(""),
    ][si];
    return `<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c.a}"/><stop offset="1" stop-color="${c.b}"/></linearGradient></defs>`
      + `<ellipse cx="50" cy="91" rx="24" ry="3.6" fill="#000" opacity=".2"/>`
      + `<g class="mx-nf mx-nf-sway" style="transform-origin:50% 92%;animation-delay:${(k % 5) * 0.3}s">`
      + `<path d="M38 56H62V84C62 90 38 90 38 84Z" fill="#fff7e6" stroke="#e7d3a8" stroke-width="1.4"/>`
      + `<path d="M12 58C12 30 30 14 50 14C70 14 88 30 88 58C88 62 80 63 50 63C20 63 12 62 12 58Z" fill="url(#${id})" stroke="${c.b}" stroke-width="1.6"/>${spots}`
      + `<ellipse cx="29" cy="26" rx="7" ry="3.2" fill="#fff" opacity=".45" transform="rotate(-35 29 26)"/>`
      + `${eye(44, 72, 4.2)}${eye(56, 72, 4.2)}${lid(44, 72, 4.8, 4.8, "#fff7e6", 0.4 + (k % 5) * 0.2)}${lid(56, 72, 4.8, 4.8, "#fff7e6", 0.43 + (k % 5) * 0.2)}`
      + `<path d="M46 79Q50 83 54 79" stroke="#1b1530" stroke-width="1.8" fill="none" stroke-linecap="round"/></g>`
      + spark(86, 20, 1.2, (k % 4) * 0.5) + spark(12, 40, 0.8, 1.3);
  },
);
