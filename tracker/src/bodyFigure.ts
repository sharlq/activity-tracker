// A human figure, front and back, drawn like an anatomy chart, with each scored muscle group
// shaded by its strength level (strength.ts). Built as an SVG string so the PC window and the phone draw the same
// one. The shading is classes each page colours from its own palette: by level (bf-l0 …
// bf-l5, one hue, lighter to darker as the level rises) or against your average (bf-r-far,
// bf-r-behind, bf-r-near, bf-r-ahead), with bf-none for no score. Each group's score is
// shown once, and those numbers are what a keyboard tabs to.
import type { GroupId } from './strength.ts';

export interface FigureGroup {
  id: GroupId;
  name: string;
  score: number | null;
  level: string | null;
}

const W = 200;
const H = 476;
const mirror = `transform="matrix(-1 0 0 1 ${W} 0)"`;

// A continuous outer contour runs from the neck down to the fingertips,
// back up the inner arm, and from the armpit to the ankle. Mirror at x=100.
const OUTLINE =
  'M100 45 H87 C87 57 88 62 82 65 L63 73 C59 75 54 74 48 76 ' +
  'C35 78 30 87 29 99 L28 112 C24 123 21 132 21 143 L20 155 ' +
  'C13 168 12 179 12 192 L10 215 Q10 219 8 223 ' +
  // Thumb, then four relaxed fingers.
  'L3 234 Q2 237 2 242 Q3 245 6 241 L9 234 L9 246 L11 257 ' +
  'Q12 260 14 258 L13 245 L15 262 Q17 265 19 262 L18 245 ' +
  'L20 260 Q22 262 24 259 L23 243 L25 253 Q27 256 28 252 ' +
  'L27 239 Q27 234 24 226 Q22 221 23 217 ' +
  'C28 203 35 192 38 178 L41 161 C42 155 48 150 50 137 L53 117 ' +
  'C55 132 63 144 66 159 C69 171 68 183 64 195 ' +
  'C56 216 53 234 53 251 C53 277 59 296 58 308 ' +
  'Q56 316 57 326 C57 335 51 345 52 361 C52 378 58 398 57 410 L56 419 ';
const FRONT_FOOT =
  'Q57 423 52 430 L44 440 Q40 445 44 447 Q53 451 67 450 ' +
  'Q74 450 74 446 L73 433 Q73 429 76 421 ';
const BACK_FOOT =
  'Q56 426 50 433 Q42 439 43 443 Q44 446 50 446 L55 445 ' +
  'C59 444 59 451 66 451 Q76 451 75 442 L74 430 Q74 425 76 421 ';
const INNER_LEG =
  'Q77 418 76 413 C75 400 79 389 85 376 C90 366 90 355 87 342 ' +
  'Q84 330 86 322 C89 314 86 308 89 298 C94 285 98 264 98 249 Q98 231 100 230 Z';

// The front has a tapered jaw. The back of the skull meets the nape
// higher up so the left and right trapezius have room to meet.
const HEAD =
  'M100 10 C113 10 120 18 120 31 L119 35 Q123 32 122 39 ' +
  'Q121 46 118 46 ';
const FACE =
  'L116 52 Q115 55 108 60 Q105 63 100 63 Q95 63 92 60 Q85 55 84 52 L82 46 ';
const NAPE = 'Q115 50 112 51 Q100 48 88 51 Q85 50 82 46 ';
const CROWN = 'Q79 46 78 39 Q77 32 81 35 L80 31 C80 18 87 10 100 10Z';

const FRONT_DETAIL =
  'M83 34 L84 42 M70 80 Q83 79 96 84 ' +
  'M23 154 Q28 151 35 156 M12 218 L20 219 M12 225 Q20 228 20 236 ' +
  'M60 315 Q65 334 72 333 Q79 333 83 316 M64 337 Q60 358 65 388 ' +
  'M62 405 L64 421 L57 436 M69 430 L66 440 ' +
  'M49 448 L51 444 M54 449 L56 444 M60 450 L61 444 M66 450 L66 443';
const BACK_DETAIL =
  'M83 34 L84 42 M88 51 L90 59 M21 155 Q27 166 35 160 ' +
  'M12 217 L21 219 M12 227 L14 239 M16 225 L18 238 M20 228 L22 236 ' +
  'M62 322 Q69 319 80 324 M61 382 Q66 396 65 422 M72 394 L69 423 ' +
  'M57 434 Q63 427 72 433 M55 444 L59 438';

/** Curves follow the muscle bellies and taper into their attachments. */
type Muscle = [GroupId | null, string];

const FRONT: Muscle[] = [
  ['back', 'M85 64 Q82 74 91 80 Q72 74 59 77 Q76 70 85 64Z'],
  [null, 'M87 56 Q91 64 99 66 L98 81 Q90 76 87 56Z'],
  ['shoulders', 'M65 77 C48 73 34 79 31 96 Q29 106 30 116 C36 106 46 108 53 99 Q58 85 65 77Z'],
  ['chest', 'M98 85 Q84 79 68 78 C61 83 57 94 53 101 C65 106 59 116 78 120 Q96 124 98 116 Q100 101 98 85Z'],
  ['biceps', 'M49 105 Q43 111 36 112 C28 122 23 139 28 150 Q36 158 44 141 Q51 126 49 105Z'],
  [null, 'M29 114 Q18 138 23 153 Q23 132 33 113Z'],
  [null, 'M51 117 Q42 148 37 155 Q48 148 51 117Z'],
  ['forearms', 'M21 157 C11 175 16 194 12 212 Q17 201 22 183 Q29 164 34 158 Q26 154 21 157Z'],
  ['forearms', 'M37 159 Q27 170 23 191 L19 215 C25 200 38 185 37 159Z'],
  [null, 'M56 111 Q60 117 69 120 Q63 126 59 124Z'],
  [null, 'M60 126 Q65 127 72 121 L77 123 Q72 132 63 134Z'],
  [null, 'M63 136 Q70 134 77 128 L79 135 Q73 143 66 144Z'],
  [null, 'M66 146 Q73 145 80 138 L80 145 Q78 151 68 155Z'],
  [null, 'M69 157 Q76 155 81 148 C82 164 80 185 89 201 Q74 193 69 184 Q72 168 69 157Z'],
  ['abs', 'M80 123 Q90 126 98 121 L98.5 135 Q98 137 94 137 Q87 137 82 141 Q79 132 80 123Z'],
  ['abs', 'M82 145 Q85 139 96 139 Q99 139 98.5 146 L98 155 Q90 154 83 159 Q81 154 82 145Z'],
  ['abs', 'M83 162 Q88 156 97 157 Q99 159 98 174 Q90 171 85 177 Q82 170 83 162Z'],
  ['abs', 'M85 180 Q89 174 98 176 Q100 193 99 215 Q89 204 85 180Z'],
  [null, 'M67 190 Q85 202 94 217 Q81 212 73 204Z'],
  [null, 'M78 214 Q87 218 97 228 Q97 251 93 266 Q87 237 78 214Z'],
  ['quads', 'M65 199 C52 227 52 269 61 298 Q72 286 66 256 Q60 228 65 199Z'],
  ['quads', 'M67 203 C79 210 83 236 82 256 Q80 279 71 300 Q71 276 67 251 Q62 223 67 203Z'],
  ['quads', 'M84 241 C88 251 94 267 89 282 Q85 296 84 306 Q81 313 76 305 Q73 299 79 280 Q86 259 84 241Z'],
  [null, 'M62 305 Q69 300 75 308 L81 314 Q78 326 71 329 Q62 328 61 316Z'],
  [null, 'M59 331 C51 354 54 370 59 387 C58 367 64 345 59 331Z'],
  ['tibialis', 'M63 331 Q71 338 72 348 L69 408 C62 385 59 359 63 331Z'],
  ['calves', 'M82 330 C93 358 84 373 76 389 Q78 357 74 346Z'],
];
const BACK: Muscle[] = [
  ['back', 'M99 51 L89 53 Q88 64 84 68 Q76 73 61 77 Q77 79 84 92 C90 110 90 127 99 139Z'],
  ['shoulders', 'M68 79 C45 71 29 82 30 111 Q37 103 46 101 Q55 97 68 79Z'],
  ['back', 'M69 81 Q61 90 54 99 Q68 103 78 112 Q83 111 85 100 L81 91Z'],
  ['back', 'M53 102 Q63 104 78 116 Q69 121 60 116Z'],
  ['back', 'M55 114 C67 125 78 122 86 111 Q89 132 96 143 Q89 168 80 181 Q69 177 69 165 Q66 137 55 114Z'],
  ['triceps', 'M30 114 Q35 107 43 105 C36 119 39 130 32 137 Q26 143 25 151 C20 141 24 125 30 114Z'],
  ['triceps', 'M46 104 C55 117 49 145 35 155 Q37 145 34 138 C41 130 38 119 46 104Z'],
  ['forearms', 'M22 159 Q12 173 13 211 Q21 185 28 164Z'],
  ['forearms', 'M31 164 L38 161 C37 184 27 191 21 213 Q23 184 31 164Z'],
  [null, 'M98 145 Q96 173 99 202 Q94 195 87 185 C84 180 90 173 98 145Z'],
  [null, 'M69 173 Q74 180 82 183 L66 194Z'],
  ['glutes', 'M65 198 Q74 191 85 188 Q91 195 94 203 Q76 201 60 220Z'],
  ['glutes', 'M98 207 C78 199 54 226 58 243 Q67 254 83 250 Q98 247 99 238 Q100 223 98 207Z'],
  [null, 'M96 245 Q96 273 89 284 L85 253Z'],
  ['hamstrings', 'M55 245 Q62 252 69 253 C77 276 69 301 61 311 C62 291 54 278 55 245Z'],
  ['hamstrings', 'M72 254 Q82 255 90 250 C86 270 88 295 83 310 C69 299 78 273 72 254Z'],
  [null, 'M70 298 Q74 306 80 317 Q69 314 63 318Z'],
  ['calves', 'M60 329 Q66 325 70 334 C72 347 67 366 59 374 Q49 363 60 329Z'],
  ['calves', 'M73 332 Q79 324 84 329 C91 357 85 376 73 382 Q66 378 71 357Z'],
  ['calves', 'M58 377 Q64 376 67 368 Q69 389 65 402Z'],
  ['calves', 'M74 384 L81 379 Q76 390 71 405Z'],
];

// A translucent edge and a broad highlight give curved regions volume
// while preserving the underlying score colour in both themes.
const DEPTH = `<defs>
  <radialGradient id="bf-volume" cx="46%" cy="34%" r="73%">
    <stop stop-color="#fff" stop-opacity=".20"/>
    <stop offset=".58" stop-color="#fff" stop-opacity="0"/>
    <stop offset="1" stop-color="#142d32" stop-opacity=".18"/>
  </radialGradient>
  <linearGradient id="bf-light" x1="0" y1="0" x2="1" y2=".4">
    <stop stop-color="#fff" stop-opacity=".32"/>
    <stop offset=".5" stop-color="#fff" stop-opacity="0"/>
    <stop offset="1" stop-color="#183335" stop-opacity=".11"/>
  </linearGradient>
</defs>`;

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** 0 below Beginner, 1 Beginner … 5 Elite; null when there's no score. */
export const levelStep = (score: number | null): number | null => (score === null ? null : Math.max(0, Math.min(5, Math.floor(score / 100))));

/**
 * How the muscles are shaded: 'level' by each group's own level, 'relative' against the
 * mean of your other groups (far behind, behind, near, ahead), so a lagging group shows
 * even when most of the body sits in one level.
 */
export type FigureMode = 'level' | 'relative';

/** Points from the mean of the other groups that count as behind or ahead (strength.ts' balance gap). */
const NEAR = 40;
const FAR = 80;

/** Each group's relative class: null without a score, or with under three groups to compare. */
export function relativeSteps(list: readonly FigureGroup[]): Map<GroupId, string> {
  const scored = list.filter((g): g is FigureGroup & { score: number } => g.score !== null);
  const out = new Map<GroupId, string>();
  if (scored.length < 3) return out;
  for (const g of scored) {
    const others = scored.filter((o) => o.id !== g.id);
    const diff = g.score - others.reduce((a, o) => a + o.score, 0) / others.length;
    out.set(g.id, diff <= -FAR ? 'bf-r-far' : diff <= -NEAR ? 'bf-r-behind' : diff >= NEAR ? 'bf-r-ahead' : 'bf-r-near');
  }
  return out;
}

// Compact views place scores over the muscles. With space on either side,
// the very same focusable numbers move into labelled callouts.
type Label = [GroupId, number, number, number, number];
const LABELS: Record<'Front' | 'Back', Label[]> = {
  Front: [['shoulders', 45, 90, 63, 17], ['chest', 78, 103, 106, 21],
    ['biceps', 37, 132, 148, 14], ['abs', 92, 165, 192, 53], ['quads', 71, 259, 279, 45],
    ['tibialis', 66, 355, 362, 40]],
  Back: [['back', 125, 123, 92, 160], ['triceps', 163, 133, 140, 181],
    ['forearms', 177, 181, 181, 192], ['glutes', 122, 230, 227, 153],
    ['hamstrings', 130, 276, 284, 160], ['calves', 132, 355, 362, 160]],
};

function view(muscles: Muscle[], groups: Map<GroupId, FigureGroup>, label: 'Front' | 'Back', dx: number, classOf: (g: FigureGroup | undefined) => string): string {
  const front = label === 'Front';
  const titleOf = (id: GroupId) => {
    const g = groups.get(id);
    return g ? `${g.name}: ${g.score === null ? 'no recent lifts' : `${g.score} · ${g.level ?? 'below Beginner'}`}` : id;
  };
  const shape = ([id, d]: Muscle) => {
    const light = `<path class="bf-fx" d="${d}" fill="url(#bf-volume)"/>`;
    if (id === null) return `<path class="bf-core" d="${d}"/>${light}`;
    return `<path class="bf-m ${classOf(groups.get(id))}" data-group="${id}" d="${d}"><title>${esc(titleOf(id))}</title></path>${light}`;
  };
  const nums = LABELS[label].map(([id, x, y, row, elbow]) => {
    const g = groups.get(id);
    if (!g || g.score === null) return '';
    const scoreX = front ? -32 : W + 32;
    return `<g class="bf-score">
      <g class="bf-callout" aria-hidden="true">
        <path class="bf-leader" d="M${front ? -12 : W + 12} ${row} H${elbow} L${x} ${y}"/>
        <circle class="bf-dot" cx="${x}" cy="${y}" r="2.6"/>
        <text class="bf-name" data-group="${id}" x="${front ? -52 : W + 52}" y="${row}" text-anchor="${front ? 'end' : 'start'}" dominant-baseline="central">${esc(g.name)}</text>
      </g>
      <text class="bf-num" data-group="${id}" tabindex="0" role="button" aria-label="${esc(titleOf(id))}" x="${x}" y="${y}" transform="translate(${scoreX-x} ${row-y})" text-anchor="middle" dominant-baseline="central">${g.score}</text>
    </g>`;
  }).join('');
  const side = OUTLINE + (front ? FRONT_FOOT : BACK_FOOT) + INNER_LEG;
  const head = HEAD + (front ? FACE : NAPE) + CROWN;
  const pair = (half: string) => `<g>${half}</g><g ${mirror}>${half}</g>`;
  return (
    `<g transform="translate(${dx} 0)">` +
    `<ellipse class="bf-ground" cx="100" cy="449" rx="68" ry="5"/>` +
    // Cover the shared center edge before drawing surface anatomy.
    pair(`<path class="bf-body" d="${side}"/>`) +
    pair(`<path class="bf-skin" d="${side}"/><path class="bf-fx" d="${side}" fill="url(#bf-light)"/>`) +
    pair(muscles.map(shape).join('')) +
    `<path class="bf-head" d="${head}"/><path class="bf-fx" d="${head}" fill="url(#bf-volume)"/>` +
    pair(`<path class="bf-line" d="${front ? FRONT_DETAIL : BACK_DETAIL}"/>`) +
    nums +
    `<text class="bf-label" x="${W / 2}" y="${H - 8}" text-anchor="middle">${label}</text>` +
    `</g>`
  );
}

/** Front and back side by side, shaded by level or against your average. */
export function bodyFigureSvg(list: readonly FigureGroup[], mode: FigureMode = 'level'): string {
  const groups = new Map(list.map((g) => [g.id, g]));
  const relative = relativeSteps(list);
  const classOf = (g: FigureGroup | undefined) => {
    if (!g || g.score === null) return 'bf-none';
    if (mode === 'relative') return relative.get(g.id) ?? 'bf-r-near';
    return `bf-l${levelStep(g.score)}`;
  };
  const summary = list.map((g) => `${g.name} ${g.score ?? 'no score'}`).join(', ');
  const what = mode === 'relative' ? 'Muscle scores against your average' : 'Muscle levels';
  return (
    `<svg class="body-figure" viewBox="0 0 ${W * 2 + 20} ${H}" role="group" aria-label="${what} on a body figure: ${esc(summary)}" xmlns="http://www.w3.org/2000/svg">` +
    DEPTH +
    view(FRONT, groups, 'Front', 0, classOf) +
    view(BACK, groups, 'Back', W + 20, classOf) +
    `</svg>`
  );
}

/** The legend for the relative shading, behind first. */
export const RELATIVE_LEGEND: [string, string][] = [
  ['bf-none', 'No recent lifts'],
  ['bf-r-far', 'Far behind your average'],
  ['bf-r-behind', 'Behind'],
  ['bf-r-near', 'Near your average'],
  ['bf-r-ahead', 'Ahead'],
];

/** The legend's steps, lowest first. */
export const FIGURE_LEGEND: [string, string][] = [
  ['bf-none', 'No recent lifts'],
  ['bf-l0', 'Below beginner'],
  ['bf-l1', 'Beginner'],
  ['bf-l2', 'Novice'],
  ['bf-l3', 'Intermediate'],
  ['bf-l4', 'Advanced'],
  ['bf-l5', 'Elite'],
];
