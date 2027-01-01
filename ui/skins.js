// The playback buttons: drawings for play, skip and the seek knob, and the sets that go together.
import { ICONS } from "./icons.js";
import { h } from "./core.js";
import { move } from "./motion.js";
import { look, rgb } from "./themes.js";

const TAU = Math.PI * 2, n2 = (x) => +x.toFixed(2);
const at = (r, a, c = 24) => [n2(c + Math.sin(a) * r), n2(c - Math.cos(a) * r)];                 // clockwise from the top
const round = (n, f) => Array.from({ length: n }, (_, i) => f((i / n) * TAU, i)).join("");
const deg = (a) => n2((a / TAU) * 360);
const line = (p, q, w = 2) => `<path class="bs" d="M${p}L${q}" stroke-width="${w}"/>`;
const ring = (r, w = 2, more = "") => `<circle class="bs" cx="24" cy="24" r="${r}" stroke-width="${w}" ${more}/>`;
const disc = (r) => `<circle class="bf" cx="24" cy="24" r="${r}"/>`;
const cut = (r, w, more = "") => `<circle class="bz" cx="24" cy="24" r="${r}" stroke-width="${w}" ${more}/>`;

// a flame that leans to one side, and a barbed thorn, both growing out of a circle
const flame = (a, r, w, tip, lean, c = "bf") => `<path class="${c}" d="M${at(r, a - w)}Q${at((r + tip) / 2, a - w * .9 + lean * .1)} ${at(tip, a + lean)}Q${at((r + tip) / 2 + .6, a + w * .55 + lean * .35)} ${at(r, a + w)}z"/>`;
const thorn = (a) => `<path class="bf" d="M${at(14.6, a - .12)}Q${at(19.6, a + .3)} ${at(23.6, a + .98)}Q${at(19.4, a + .74)} ${at(16.6, a + .66)}L${at(12.6, a + .98)}Q${at(14.4, a + .62)} ${at(14.8, a + .4)}Q${at(15.6, a + .1)} ${at(14.6, a - .12)}z"/><path class="bf" d="M${at(17.2, a + .16)}Q${at(20.4, a + .1)} ${at(23.2, a - .1)}Q${at(20.8, a + .24)} ${at(18.4, a + .36)}z"/>`;

// what sits in the middle: [play, pause], drawn around 0,0 at about 16 units tall
const MARKS = {
  soft: ['<path d="M-4.6-7.1a1.6 1.6 0 0 1 2.4-1.4L8.4-1.4a1.6 1.6 0 0 1 0 2.8L-2.2 8.5a1.6 1.6 0 0 1-2.4-1.4z"/>', '<rect x="-6.6" y="-8" width="4.6" height="16" rx="1.3"/><rect x="2" y="-8" width="4.6" height="16" rx="1.3"/>'],
  shard: ['<path d="M-6.5-8.6 9.6 0-6.5 8.6-2.8 0z"/>', '<path d="M-7.4-8h5.6l-1 10.6-2.4 6zM1.8-8h5.6L5.2 8.6l-2.4-6z"/>'],
};

// the four signs around the 2093 crop circle, drawn around 24, 3.7: top, right, bottom, left
const arc = (from, to) => { const r = 4.55, p = (a) => at(r, a * TAU / 360).map((v, i) => n2(v - (i ? 20.3 : 0))); return `<path class="bs sign" d="M${p(from)}A${r} ${r} 0 ${Math.abs(to - from) > 180 ? 1 : 0} ${to > from ? 1 : 0} ${p(to)}"/>`; }, bar = (a, b) => `<path class="bs sign" d="M${a} 3.700H${b}"/>`;
const GLYPHS = [arc(-45, 90) + bar(19.45, 28.55) + arc(270, 135), '<circle class="bs sign" cx="24" cy="3.700" r="4.550"/>', arc(-90, 225) + bar(19.45, 28.55), arc(-45, 225) + bar(23.3, 28.55)];

/* Each play button: name, where its idea comes from, the mark and where it goes [x, y, size], and the drawing.
   f is filled, s is a line, c is cut out of what is under it. "turn", "rock", "bob" and "live" move while music plays. */
export const PLAYS = {
  plain: { name: "Classic" },
  ring: { name: "Progress", note: "The ring fills as the song plays", mark: ["soft", 25, 24, 1.05], d: ring(21, 3, 'opacity=".25"') + '<circle class="bs at" cx="24" cy="24" r="21" stroke-width="3" pathLength="100" transform="rotate(-90 24 24)"/>' },
  tile: { name: "Tile", mark: ["soft", 24.6, 24, 1.05], on: 1, d: '<rect class="bf" x="3" y="3" width="42" height="42" rx="13"/>' },
  outline: { name: "Outline", mark: ["soft", 25, 24, .95], d: ring(21.5, 2.2) },
  record: { name: "Record", note: "Turns while it plays", mark: ["soft", 24.5, 24, .62], on: 1, d: `<g class="turn">${disc(22.5)}${[19, 16.4, 13.8].map((r) => cut(r, .8, 'opacity=".55"')).join("")}<path class="bq" opacity=".3" d="M24 24 14 4.500A22.500 22.500 0 0 1 24 1.500zM24 24 34 43.500A22.500 22.500 0 0 1 24 46.500z"/></g>${cut(10.2, 1.4)}` },
  glyphs: { name: "Crop circle", note: "After Yeat's 2093. Turns slowly while it plays", mark: ["soft", 24.4, 24, .53], on: 1, d: `<g class="turn slow"><circle class="bs" cx="24" cy="24" r="13.700" stroke-width="1.700"/>${round(8, (a, i) => line([24, 24], at(i % 2 ? 13.7 : 15.9, a), 1.4) + (i % 2 ? `<circle class="bf" cx="${at(13.7, a)[0]}" cy="${at(13.7, a)[1]}" r="2.300"/>` : ""))}${GLYPHS.map((g, i) => `<g transform="rotate(${i * 90} 24 24)"><path class="bf" d="M17.280 3.040A7.900 7.900 0 1 0 30.720 3.040A6.750 6.750 0 1 1 17.280 3.040z"/><g transform="rotate(${-i * 90} 24 3.700)">${g}</g></g>`).join("")}</g>${disc(6.8)}` },
  crop: { name: "Labyrinth", note: "After Yeat", mark: ["shard", 24.4, 24, .66], on: 1, d: `<g class="turn">${ring(22, 1.9)}${ring(18.2, 1.9, 'pathLength="64" stroke-dasharray="6 2"')}${ring(14.4, 1.9, 'pathLength="64" stroke-dasharray="2 2 5 1 4 2" stroke-dashoffset="3"')}${round(16, (a, i) => (i % 4 === 3 ? "" : line(at(i % 2 ? 14.4 : 18.2, a + .1), at(i % 2 ? 18.2 : 22, a + .1), 1.9)))}</g>${disc(10.6)}` },
  shutter: { name: "Shutter", note: "After Yeat. Opens when you press play", mark: ["shard", 24.4, 24, .66], on: 1, d: `${ring(22, 1.8)}<g class="iris">${round(7, (a) => `<path class="bs" stroke-width="1.8" d="M${at(21.5, a)}L${at(10.6, a + 1.15)}"/><path class="bf" opacity=".34" d="M${at(21.5, a)}L${at(10.6, a + 1.15)}L${at(21.5, a + TAU / 7)}z"/>`)}</g>${disc(10.4)}` },
  chain: { name: "Chain", note: "After Yeat", mark: ["shard", 24.6, 24, .92], d: `<g class="turn">${round(9, (a) => `<g transform="rotate(${deg(a)} 24 24)"><rect class="bs" x="18.200" y="2.300" width="11.600" height="6.400" rx="3.200" stroke-width="2"/><path class="bs" d="M30.500 6.300l3.300 1.200" stroke-width="2.800"/></g>`)}</g>` },
  bell: { name: "Bell", note: "After Yeat. Rings while it plays", mark: ["shard", 24.3, 24.5, .78], on: 1, d: '<g class="rock" style="transform-origin:24px 4px"><path class="bf" d="M24 2.500a3 3 0 0 1 3 3c6.400 1.400 10 6.600 10.600 13.500.7 8.300 1.700 12.700 5.600 17a1.500 1.500 0 0 1-1.100 2.500H5.900A1.500 1.500 0 0 1 4.800 36c3.900-4.300 4.900-8.700 5.600-17C11 12.100 14.600 6.900 21 5.500a3 3 0 0 1 3-3z"/><path class="bf" d="M18.500 40.500h11a5.500 5.500 0 0 1-11 0z"/></g>' },
  jaws: { name: "Fangs", note: "After Playboi Carti", mark: ["shard", 24.4, 18.5, .74], on: 1, d: '<path class="bf bite2" d="M10.500 28h10.200c-.3 7-2.200 13.300-5.200 19-3-5.700-4.700-12-5-19zM27.300 28h10.200c-.3 7-2 13.300-5 19-3-5.700-4.900-12-5.200-19z"/><path class="bz" stroke-width="3.200" d="M5.500 26.500C10 33.500 16.500 37 24 37s14-3.500 18.500-10.500" style="stroke-linecap:butt;stroke:var(--room2)"/><path class="bf" d="M24 1.500c10.500 0 19.500 7.300 19.500 17.200C43.500 28.500 34.500 35 24 35S4.500 28.500 4.500 18.700C4.500 8.800 13.500 1.500 24 1.500z"/>' },
  wheel: { name: "Big wheel", note: "After Travis Scott", mark: ["soft", 24.4, 22, .52], on: 1, d: `<path class="bs" stroke-width="2.200" d="M24 22 13.500 46M24 22l10.500 24M10 46h28"/><g class="turn" style="transform-origin:24px 22px">${[17, 13].map((r) => `<circle class="bs" cx="24" cy="22" r="${r}" stroke-width="1.500"/>`).join("")}${round(8, (a) => { const [x, y] = at(17, a), [p, q] = at(8, a); return `<path class="bs" stroke-width="1.300" d="M${p} ${n2(q - 2)}L${x} ${n2(y - 2)}"/><circle class="bf" cx="${x}" cy="${n2(y - 2)}" r="3.300"/>`; })}</g><circle class="bf" cx="24" cy="22" r="9"/>` },
  sunflower: { name: "Sunflower", note: "After Tyler, the Creator", mark: ["soft", 24.4, 24, .62], on: 1, d: `<g class="turn">${round(13, (a) => `<ellipse class="bf" cx="24" cy="7.300" rx="4" ry="6.300" transform="rotate(${deg(a)} 24 24)"/>`)}</g>${cut(11.6, 1.5)}${disc(10.8)}` },
  taped: { name: "Taped disc", note: "After Kanye West", mark: ["soft", 24.5, 24, .62], on: 1, d: `<g class="turn"><circle class="bf" cx="24" cy="24" r="22" opacity=".2"/>${ring(22, 1.6)}${ring(13, 1, 'opacity=".6"')}<path class="bq" opacity=".32" d="M24 24 8.500 8.500A22 22 0 0 1 17 3.200zM24 24 39.500 39.500A22 22 0 0 1 31 44.800z"/><path class="tape" d="M33 15.500h13.800v17H33z"/></g>${disc(10)}` },
  prism: { name: "Prism", note: "After Pink Floyd. Splits light while it plays", mark: ["soft", 24.4, 28.6, .6], d: `<path class="bs" stroke-width="1.700" d="M0 30.500 15.300 24"/><g class="live">${["#ff4d4d", "#ff9f3d", "#ffe14d", "#5fe07a", "#4db4ff", "#a77bff"].map((c, i) => `<path fill="none" stroke="${c}" stroke-width="1.700" d="M${n2(32.2 + i * .62)} ${n2(22.200 + i * 1.200)}L48 ${n2(24 + i * 1.9)}"/>`).join("")}</g><path class="bs" stroke-width="2.300" stroke-linejoin="round" d="M24 6 42 38.500H6z"/>` },
  pyramid: { name: "Pyramid", note: "After Daft Punk", mark: ["soft", 24.4, 31, .62], on: 1, d: `<path class="bf" d="M22.700 5.200a1.500 1.500 0 0 1 2.600 0L45.700 40a1.500 1.500 0 0 1-1.300 2.300H3.600A1.500 1.500 0 0 1 2.300 40z"/><g class="live">${[13.5, 18.5, 38.5].map((y) => { const w = n2((y - 4.5) * .585 - 1.4); return `<path class="bz" stroke-width="1.200" d="M${n2(24 - w)} ${y}h${n2(w * 2)}"/>`; }).join("")}</g>` },
  saucer: { name: "Saucer", note: "After Lil Uzi Vert", mark: ["soft", 24.4, 22.8, .52], on: 1, d: '<path class="live bf" opacity=".3" d="M15 29h18l9 18H6z"/><g class="bob"><path class="bf" d="M13.500 14.500a10.500 9.500 0 0 1 21 0z" opacity=".55"/><ellipse class="bf" cx="24" cy="22.500" rx="23" ry="9.500"/><g class="c0"><circle cx="8" cy="22.500" r="1.500"/><circle cx="13.500" cy="25.800" r="1.500"/><circle cx="40" cy="22.500" r="1.500"/><circle cx="34.500" cy="25.800" r="1.500"/></g></g>' },
  heart: { name: "Heartbreak", note: "Beats while it plays", mark: ["soft", 24.4, 22.5, .74], on: 1, d: '<g class="beat"><path class="bf" d="M24 44.500 5.800 26.600C-.4 20.400.6 11 6.600 6.700 12.300 2.600 19.700 4 24 10.200 28.300 4 35.700 2.600 41.400 6.700c6 4.300 7 13.700.8 19.900z"/><path class="bz" stroke-width="1.500" stroke-linejoin="round" d="m24 9.500-2.500 3.300M24 31.500l-3 4 5 2.500-2 6.500"/></g>' },
  web: { name: "Web", note: "After Metro Boomin", mark: ["soft", 24.4, 24, .62], on: 1, d: `${round(8, (a) => line(at(10, a), at(23, a), 1.4))}${[22, 17.2, 13].map((r) => `<path class="bs" stroke-width="1.300" d="${round(8, (a, i) => { const b = a + TAU / 8, m = at(r * .8, a + TAU / 16); return `${i ? "" : `M${at(r, a)}`}Q${m} ${at(r, b)}`; })}"/>`).join("")}${disc(10)}` },
  eye: { name: "Bleeding eye", note: "After Slayr. Opens and bleeds while it plays", mark: ["shard", 24.3, 24, .62], d: `<g class="turn">${round(9, (a) => flame(a, 14, .3, 23.8, .42))}${round(9, (a) => flame(a + TAU / 18, 14, .22, 20.8, -.36, "bf alt"))}</g><g class="live"><path class="bf drip" d="M19 38.500c1.500 2.600 2 3.700 2 4.800a2 2 0 0 1-4 0c0-1.100.5-2.200 2-4.800z"/><path class="bf drip d2" d="M28.500 39c1.200 2.200 1.700 3.200 1.700 4.200a1.700 1.700 0 0 1-3.400 0c0-1 .5-2 1.700-4.200z"/></g>${cut(15.2, 1.6)}${disc(14.4)}<path class="bq lid" d="M10.800 24C14.500 18.700 19 16.300 24 16.300S33.500 18.700 37.200 24C33.500 29.300 29 31.700 24 31.700S14.500 29.300 10.800 24z"/><path class="bz live" stroke-width="1.500" d="M19 30v5.200M28.500 30.500v6"/>` },
  thorns: { name: "Thorns", note: "After Slayr", mark: ["shard", 24.4, 24, .74], d: `<g class="turn">${round(7, thorn)}</g>` },
  eclipse: { name: "Eclipse", mark: ["soft", 24.5, 24, .8], d: `<g class="turn">${round(24, (a, i) => line(at(17.5, a), at(i % 2 ? 20.3 : 23, a), 1.8))}</g>${ring(14.6, 2.6)}` },
  saturn: { name: "Saturn", mark: ["soft", 24.4, 24, .72], on: 1, d: `${disc(14)}<g transform="rotate(-20 24 24)"><path class="bs" stroke-width="2.300" d="M10.500 20.500C4.500 22 1.500 24 1.500 26c0 4.200 10 7 22.500 7s22.500-2.800 22.500-7c0-2-3-4-9-5.500"/></g>` },
  tape: { name: "Cassette", note: "The reels turn", mark: ["soft", 24.3, 21.5, .5], d: `<rect class="bs" x="1.500" y="7" width="45" height="33" rx="5" stroke-width="2.200"/><rect class="bs" x="6.500" y="12.500" width="35" height="18" rx="9" stroke-width="1.500"/><path class="bs" stroke-width="1.900" d="m11 40 2.800-5h20.400l2.800 5"/>${[13.5, 34.5].map((x) => `<g class="turn" style="transform-origin:${x}px 21.500px"><circle class="bs" cx="${x}" cy="21.500" r="4.800" stroke-width="1.700"/>${[0, 1, 2].map((i) => { const a = (i / 3) * TAU; return `<path class="bs" stroke-width="1.500" d="M${x} 21.500L${n2(x + Math.sin(a) * 4.500)} ${n2(21.5 - Math.cos(a) * 4.500)}"/>`; }).join("")}</g>`).join("")}` },
  own: { name: "Your picture" },
};

// drawn for "next" in a 32 by 24 box; "previous" is the same thing mirrored
const wheel = (x, y, r) => `<circle class="bf" cx="${x}" cy="${y}" r="${r}"/><circle class="c0" cx="${x}" cy="${y}" r="${n2(r * .42)}"/>`;
export const SKIPS = {
  plain: { name: "Classic" },
  double: { name: "Double", d: '<path class="bf" d="M4 6.200a1.200 1.200 0 0 1 1.900-1L15 11.500V6.200a1.200 1.200 0 0 1 1.900-1l8.800 5.900a1.100 1.100 0 0 1 0 1.800l-8.800 5.900a1.200 1.200 0 0 1-1.900-1v-5.300l-9.100 6.300a1.200 1.200 0 0 1-1.900-1z"/>' },
  chevron: { name: "Lines", d: '<path class="bs" stroke-width="2.300" d="m8 5 7 7-7 7M17 5l7 7-7 7"/>' },
  blade: { name: "Blades", note: "After Yeat", d: '<path class="bf" d="M5 2.500C11 5.500 14.800 9 15.500 12 14.800 15 11 18.500 5 21.500 8.300 17.500 9.800 14.500 9.800 12S8.300 6.500 5 2.500zM15.500 2.500C21.500 5.500 25.300 9 26 12c-.7 3-4.500 6.500-10.500 9.500 3.300-4 4.800-7 4.800-9.500s-1.500-5.500-4.800-9.500z"/>' },
  crescent: { name: "Crescents", note: "After Yeat's 2093", d: '<path class="bs" stroke-width="1.700" d="M3 12h7"/><circle class="bf" cx="2.700" cy="12" r="2.900"/><path class="bf" d="M21 4A9 9 0 1 0 21 20A8.200 8.200 0 1 1 21 4z"/><path class="bf" d="M17.700 7.700a1 1 0 0 1 1.500-.9l9 4.300a1 1 0 0 1 0 1.800l-9 4.300a1 1 0 0 1-1.500-.9z"/>' },
  truck: { name: "Big wheels", note: "After Yeat", d: `<path class="bf" d="M2.500 7.500h9.800L14.700 3a1 1 0 0 1 .9-.5h6.200a1 1 0 0 1 .8.400l3.400 4.600 3.600.9a1 1 0 0 1 .8 1v3.800H2.500a1 1 0 0 1-1-1V8.500a1 1 0 0 1 1-1z"/><path class="c0" d="M16.300 4.300h4.700l2.200 3.200h-8.500z"/>${wheel(8, 16.8, 5.4)}${wheel(24, 16.8, 5.4)}` },
  coupe: { name: "Coupe", note: "After Frank Ocean", d: `<path class="bf" d="M1.500 15.200c0-3 1.200-4.600 4.500-5.100C9.300 7 12.300 5.700 16 5.700c4 0 6.800 1.700 9.300 4.500 3.700.5 5.200 1.900 5.200 4.300v1.300a1 1 0 0 1-1 1h-27a1 1 0 0 1-1-1z"/><path class="c0" d="M9.300 10.200c2-1.700 3.700-2.500 5.700-2.600v2.600zM16.500 7.600c2.500.1 4.300 1 6 2.600h-6z"/>${wheel(8, 16.8, 3.7)}${wheel(24.2, 16.8, 3.7)}` },
  bat: { name: "Bats", note: "After Playboi Carti", d: '<path class="bf flap" d="M16 7.500 14.600 5l-.8 3c-1 .8-2 .9-3.300.2L7.800 4.500C5 6 2.200 9.500 1 15.500c2.300-1.600 4.300-1.700 6-.2 1.500-1.300 3.200-1.100 4.700.7 1.800-.5 3.200.5 4.300 3.500 1.100-3 2.500-4 4.300-3.500 1.500-1.800 3.200-2 4.700-.7 1.700-1.500 3.700-1.400 6 .2-1.200-6-4-9.500-6.800-11l-2.700 3.700c-1.300.7-2.300.6-3.300-.2l-.8-3z"/>' },
  bee: { name: "Bees", note: "After Tyler, the Creator", d: '<g opacity=".55"><ellipse class="bf" cx="13" cy="6.500" rx="3.400" ry="5" transform="rotate(-28 13 6.500)"/><ellipse class="bf" cx="18.500" cy="6.300" rx="3" ry="4.500" transform="rotate(10 18.500 6.300)"/></g><path class="bf" d="M4 14.500c2.500-4 6-5.500 10.500-5.500 4 0 6.500 1 8 2.600a4.200 4.200 0 1 1-.3 6.300c-1.500 1.500-4 2.300-7.700 2.300-4.500 0-8-1.700-10.500-5.700z"/><path class="bz" stroke-width="1.900" d="M11 9.200v10.900M15.500 9v11.200M20 10v9.200"/><path class="bs" stroke-width="1.200" d="M26.500 11.500c.2-2.200 1.200-3.500 3-3.900"/>' },
  rocket: { name: "Rockets", note: "After Travis Scott", d: '<path class="bf" d="M31 12c-2.600-3.300-6-4.900-10.200-4.900H12L7.500 2.300a.8.800 0 0 0-1.400.5l.6 5.300C5.600 8.900 5 10.300 5 12s.6 3.100 1.700 3.900l-.6 5.300a.8.800 0 0 0 1.400.5l4.500-4.800h8.800c4.200 0 7.600-1.600 10.200-4.900z"/><circle class="c0" cx="21.500" cy="12" r="2.300"/><path class="bz" stroke-width="1.200" d="M10.500 12h6"/><path class="bs" stroke-width="1.900" d="M2.300 9.600H.8M2.300 12h-3.600M2.300 14.400H.8"/>' },
  saucer: { name: "Saucers", note: "After Lil Uzi Vert", d: '<path class="bf" opacity=".55" d="M10 9.500a6 6 0 0 1 12 0z"/><ellipse class="bf" cx="16" cy="12" rx="14.500" ry="4.700"/><g class="c0"><circle cx="7.500" cy="12" r="1.100"/><circle cx="13" cy="13.500" r="1.100"/><circle cx="19" cy="13.500" r="1.100"/><circle cx="24.500" cy="12" r="1.100"/></g><path class="bs" stroke-width="1.700" d="m11 18.500-1.500 3M16 19v3M21 18.500l1.500 3"/>' },
  butterfly: { name: "Butterflies", note: "After Juice WRLD", d: '<g class="flap"><path class="bf" d="M15.200 11C13 5.500 9 2.500 5.500 2.500 2.500 2.500 1.800 5 2.800 8c.8 2.500 2.500 4.200 5 4.700-2.300.6-3.500 2.200-3.200 4.600.4 3 3 4.500 5.700 3.400 2.400-1 4.200-3.700 4.900-7.200zM16.800 11C19 5.500 23 2.500 26.500 2.500c3 0 3.700 2.500 2.700 5.500-.8 2.500-2.500 4.200-5 4.700 2.300.6 3.500 2.200 3.200 4.600-.4 3-3 4.500-5.700 3.400-2.400-1-4.200-3.700-4.900-7.200z"/></g><path class="bs" stroke-width="1.500" d="M16 7.500v11M16 7.500 13.800 4M16 7.500 18.200 4"/>' },
  dagger: { name: "Daggers", d: '<path class="bf" d="M31 12 20 8.800h-7.500V5a1 1 0 0 0-2.400 0v5.300H4.500a1.700 1.700 0 1 0 0 3.400h5.600V19a1 1 0 0 0 2.400 0v-3.800H20z"/><path class="bz" stroke-width="1" d="M14 12h11"/>' },
  sword: { name: "Swords", note: "After Slayr", d: '<path class="bf" d="M10.500 8.900c2-1.100 3.700-1 5.300-.1s3 .9 4.600.1 3.200-.6 4.500.4c1.700 1.300 3.900 2.200 7.100 2.700-3.200.5-5.400 1.400-7.100 2.700-1.300 1-2.900 1.200-4.500.4s-3-.8-4.600.1-3.300 1-5.300-.1z"/><path class="bf" d="M13.300 1.500C10.200 3.600 9.300 6.300 9.500 9.800v.8H3.700a1.900 1.900 0 1 0 0 2.800h5.800v.8c-.2 3.500.7 6.200 3.800 8.300-1.300-2.700-1.400-4.500-.5-6.700.5-1.300.5-6.300 0-7.600-.9-2.200-.8-4 .5-6.700z"/><path class="bz" stroke-width="1.100" d="M13.500 12h11"/>' },
  thorns: { name: "Thorns", note: "After Slayr", d: '<path class="bf" d="M1.500 2.500C7.500 4 12.500 7.500 15.500 12c-3 4.500-8 8-14 9.500 2.700-2 4.600-3.900 5.700-5.800L2 15.500c3.200-.8 5.200-2 6-3.500-.8-1.500-2.800-2.700-6-3.500l5.200-.2C6.100 6.400 4.200 4.500 1.500 2.500zM15.500 1.500C22 3.700 27.500 7.500 31 12c-3.500 4.500-9 8.300-15.500 10.500 3-2.400 5-4.600 6-6.700l-4.300-.2c2.800-.9 4.500-2.100 5.300-3.600-.8-1.500-2.500-2.700-5.300-3.600l4.300-.2c-1-2.100-3-4.300-6-6.700z"/>' },
  chrome: { name: "Chrome daggers", note: "After Yeat", d: '<g class="down"><path class="bf" opacity=".58" d="M-2.9 9.3L-1.2 9.7L0.5 9.4L2 8.6L3.1 8.2L4.5 8.3L6 9L6.9 10.1L7.8 10.9L9.3 11L8.9 10.1L9.8 10.2L10.9 10.8L11.8 11.3L12.3 11.4L12.7 10.1L12.9 7.8L12.4 6.5L12.1 5.5L12.4 5L13.7 4.2L15.1 3.9L16.6 3.6L17.4 3.2L18.6 4.3L20 5.6L20.9 6.8L19.6 6.3L18.3 5.7L17.1 5.3L16.5 5L15.8 5.6L15.1 6.7L14.9 8.2L15.1 10L15.6 10.5L17.7 10.4L20.7 10.4L22.6 10.3L21.3 9.7L22.7 9.7L23.6 10.2L24.9 10.4L29.4 10.4L30.6 10.6L32.6 10.4L33.4 10.5L34.7 11L33.4 11.3L31.5 11.8L30.2 12.2L29.5 12.6L28.1 13L26.9 13.7L27.5 14.3L26.4 14.5L25.1 14.4L23.6 14L23 13.2L22.4 12.9L21.9 13.7L21.3 13.7L20.7 13.3L19.8 13.4L18.3 14.3L18.9 13.2L18.3 12.8L17.4 13.3L16.9 14.4L16 14.6L15.8 16.3L15.9 17.5L16.4 18.2L15.9 18.4L16.2 18.9L17.1 19.2L17.8 19.4L18.1 19.8L17.2 20.4L16.3 20.8L15.4 20.2L14.5 19.8L13.5 19.5L13.2 18.9L13.2 16.3L12.8 15.4L12 15.1L11.1 15L10 14.7L11.1 14.4L12 14.3L12.8 14L12.3 13.6L11.7 13.5L9.8 13.6L8.3 13.7L7.9 14L7.8 15L6.7 15L6.2 15.6L5.8 16.3L4.3 16.7L3 16.9L2 16.3L1 15.2L0.6 13.9L0.3 12.8L1.3 14.2L2 15L3.5 15.2L4.7 14.9L5.5 13.9L6 13.2L6 12.7L4 12.3L5.6 11.9L5.5 11L4.7 10.2L3.7 9.5L2.8 9.4L1.4 9.8L0.7 10.3L-1.2 10.1z"/><path class="bs" stroke-width=".7" stroke-linejoin="round" d="M-2.9 9.3L-1.2 9.7L0.5 9.4L2 8.6L3.1 8.2L4.5 8.3L6 9L6.9 10.1L7.8 10.9L9.3 11L8.9 10.1L9.8 10.2L10.9 10.8L11.8 11.3L12.3 11.4L12.7 10.1L12.9 7.8L12.4 6.5L12.1 5.5L12.4 5L13.7 4.2L15.1 3.9L16.6 3.6L17.4 3.2L18.6 4.3L20 5.6L20.9 6.8L19.6 6.3L18.3 5.7L17.1 5.3L16.5 5L15.8 5.6L15.1 6.7L14.9 8.2L15.1 10L15.6 10.5L17.7 10.4L20.7 10.4L22.6 10.3L21.3 9.7L22.7 9.7L23.6 10.2L24.9 10.4L29.4 10.4L30.6 10.6L32.6 10.4L33.4 10.5L34.7 11L33.4 11.3L31.5 11.8L30.2 12.2L29.5 12.6L28.1 13L26.9 13.7L27.5 14.3L26.4 14.5L25.1 14.4L23.6 14L23 13.2L22.4 12.9L21.9 13.7L21.3 13.7L20.7 13.3L19.8 13.4L18.3 14.3L18.9 13.2L18.3 12.8L17.4 13.3L16.9 14.4L16 14.6L15.8 16.3L15.9 17.5L16.4 18.2L15.9 18.4L16.2 18.9L17.1 19.2L17.8 19.4L18.1 19.8L17.2 20.4L16.3 20.8L15.4 20.2L14.5 19.8L13.5 19.5L13.2 18.9L13.2 16.3L12.8 15.4L12 15.1L11.1 15L10 14.7L11.1 14.4L12 14.3L12.8 14L12.3 13.6L11.7 13.5L9.8 13.6L8.3 13.7L7.9 14L7.8 15L6.7 15L6.2 15.6L5.8 16.3L4.3 16.7L3 16.9L2 16.3L1 15.2L0.6 13.9L0.3 12.8L1.3 14.2L2 15L3.5 15.2L4.7 14.9L5.5 13.9L6 13.2L6 12.7L4 12.3L5.6 11.9L5.5 11L4.7 10.2L3.7 9.5L2.8 9.4L1.4 9.8L0.7 10.3L-1.2 10.1z"/><path class="bf" d="M5.500 11.300 13.500 11.500 15.500 8.500 17 11.500 25 12.700 32 11.800 24 11.400 15.500 14.800 14 12.800z"/></g>' },
  bolt: { name: "Bolts", d: '<path class="bf" d="m1.500 13.500 12-7 2.500 4 6.500-4.200-1 5.200 9-1-12 7-2.500-4-6.500 4.200 1-5.200z"/>' },
  own: { name: "Your picture" },
};
const heart = "polygon(50% 100%,5% 52%,0 30%,10% 10%,28% 4%,42% 9%,50% 22%,58% 9%,72% 4%,90% 10%,100% 30%,95% 52%)";
export const KNOBS = { plain: ["Classic", ""], dot: ["Dot", "circle(46%)"], gem: ["Gem", "polygon(22% 8%,78% 8%,100% 40%,50% 98%,0 40%)"], diamond: ["Diamond", "polygon(50% 0,100% 50%,50% 100%,0 50%)"], heart: ["Heart", heart], star: ["Star", "polygon(50% 0,63% 34%,100% 37%,71% 60%,81% 97%,50% 76%,19% 97%,29% 60%,0 37%,37% 34%)"], fang: ["Fang", "polygon(18% 0,82% 0,72% 45%,50% 100%,28% 45%)"], bolt: ["Bolt", "polygon(62% 0,14% 56%,44% 56%,34% 100%,86% 42%,55% 42%)"], bar: ["Bar", "inset(0 32% round 3px)"], drop: ["Drop", "polygon(50% 0,64% 26%,79% 50%,84% 68%,78% 86%,64% 97%,50% 100%,36% 97%,22% 86%,16% 68%,21% 50%,36% 26%)"], sword: ["Sword", "polygon(0 36%,5% 28%,9% 40%,24% 40%,24% 8%,32% 0,31% 30%,82% 30%,100% 50%,82% 70%,31% 70%,32% 100%,24% 92%,24% 60%,9% 60%,5% 72%,0 64%)"] };

/** Buttons that go together. */
export const SETS = [
  ["Classic", "", { play: "plain", skip: "plain", knob: "plain", col: "text", fin: "flat" }],
  ["Crop circle", "Yeat", { play: "glyphs", skip: "crescent", knob: "dot", col: "text", fin: "flat" }],
  ["Bells", "Yeat", { play: "bell", skip: "blade", knob: "gem", col: "text", fin: "chrome" }],
  ["Vampire", "Playboi Carti", { play: "jaws", skip: "bat", knob: "fang", col: "own", own: "#ff2b3d", fin: "glow" }],
  ["Bloodshot", "Slayr", { play: "eye", skip: "sword", knob: "sword", col: "own", own: "#ff3b30", fin: "flat" }],
  ["Thorns", "Slayr", { play: "thorns", skip: "thorns", knob: "drop", col: "text", fin: "chrome" }],
  ["Theme park", "Travis Scott", { play: "wheel", skip: "rocket", knob: "star", col: "own", own: "#ffb454", fin: "flat" }],
  ["Taped up", "Kanye West", { play: "taped", skip: "double", knob: "bar", col: "text", fin: "flat" }],
  ["Garden", "Tyler, the Creator", { play: "sunflower", skip: "bee", knob: "dot", col: "own", own: "#ffc933", fin: "flat" }],
  ["Lift off", "Lil Uzi Vert", { play: "saucer", skip: "saucer", knob: "star", col: "own", own: "#c58bff", fin: "glow" }],
  ["Butterflies", "Juice WRLD", { play: "heart", skip: "butterfly", knob: "heart", col: "own", own: "#ff7aa8", fin: "flat" }],
  ["Spectrum", "Pink Floyd", { play: "prism", skip: "chevron", knob: "diamond", col: "text", fin: "flat" }],
  ["Robots", "Daft Punk", { play: "pyramid", skip: "chevron", knob: "diamond", col: "own", own: "#ffd166", fin: "chrome" }],
  ["Night drive", "Frank Ocean", { play: "tile", skip: "coupe", knob: "bar", col: "own", own: "#ff9b42", fin: "chrome" }],
  ["Heroes", "Metro Boomin", { play: "web", skip: "dagger", knob: "bolt", col: "theme", fin: "glow" }],
  ["Mixtape", "", { play: "tape", skip: "double", knob: "bar", col: "theme", fin: "flat" }],
  ["Orbit", "", { play: "saturn", skip: "bolt", knob: "star", col: "art", fin: "flat" }],
  ["Record", "", { play: "record", skip: "plain", knob: "dot", col: "text", fin: "flat" }],
];

const BASE = { play: "plain", skip: "plain", knob: "plain", col: "text", own: "#ff5d73", fin: "flat", size: 1, move: true };
export const buttons = () => ({ ...BASE, ...look("btns", {}) });
const pics = () => look("btnPics", {});

let uid = 0;
function svg(box, cls, inner, chrome, dir) {
  const t = document.createElement("template"), id = `ch${++uid}`, [, , w, hh] = box.split(" ");
  // bands of light and shade, like polished metal
  const defs = chrome ? `<defs><linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="${w}" y2="${hh}">${[[0, 0], [.18, 62], [.34, 8], [.47, 72], [.58, 0], [.74, 50], [.86, 12], [1, 66]].map(([o, k]) => `<stop offset="${o}" style="stop-color:color-mix(in oklab,var(--bc),${k > 40 ? `#fff calc(${k}% * var(--chr,1))` : `#000 ${22 - k}%`})"/>`).join("")}</linearGradient></defs>` : "";
  t.innerHTML = `<svg class="${cls}${dir < 0 ? " flip" : ""}" viewBox="${box}" aria-hidden="true"${chrome ? ` style="--ink0:url(#${id})"` : ""}>${defs}${inner}</svg>`;
  return t.content.firstChild;
}
const mark = ([k, x, y, s], on) => MARKS[k].map((m, i) => `<g class="${i ? "mpause" : "mplay"}${on ? " on" : ""}" transform="translate(${i ? 24 : x} ${y}) scale(${s})">${m}</g>`).join("");
const plainIcon = (name) => svg("0 0 24 24", "i", ICONS[name]);
const picture = (src, dir) => h("img", { class: `bpic${dir < 0 ? " flip" : ""}`, src, alt: "", draggable: false });

/** Put the chosen drawing on a play button. `want` shows another choice, for the tiles in Appearance. */
export function playFace(b, playing, want) {
  const o = want ? { ...buttons(), ...want } : buttons(), own = o.play === "own" && pics().play, k = PLAYS[o.play]?.d ? o.play : own ? "own" : "plain", key = k + o.fin + (own ? own.length : "");
  b.classList.toggle("going", !!playing);
  if (k === "plain" || k === "own") {
    const ic = playing ? "pause" : "play"; if (b.dataset.face === key + ic) return; b.dataset.face = key + ic;
    b.classList.toggle("drawn", k === "own"); b.replaceChildren(...(k === "own" ? [picture(own), h("i", { class: "bover" }, plainIcon(ic))] : [plainIcon(ic)]));
    return;
  }
  if (b.dataset.face === key) return; b.dataset.face = key; b.classList.add("drawn");
  const p = PLAYS[k]; b.replaceChildren(svg("0 0 48 48", "bface", p.d + mark(p.mark, p.on), o.fin === "chrome"));
}
export function skipFace(b, dir, want) {
  const o = want ? { ...buttons(), ...want } : buttons(), own = o.skip === "own" && pics().skip, k = SKIPS[o.skip]?.d ? o.skip : own ? "own" : "plain", key = k + o.fin + (own ? own.length : "");
  if (b.dataset.face === key) return; b.dataset.face = key; b.classList.toggle("drawn", k !== "plain");
  b.replaceChildren(k === "own" ? picture(own, dir) : k === "plain" ? plainIcon(dir < 0 ? "skip-back" : "skip-forward") : svg("0 0 32 24", "kf", SKIPS[k].d, o.fin === "chrome", dir));
  drop(b, dir);
}

// The daggers stab down when a song is skipped: up a little, down hard, a shiver, and back.
const STAB = { duration: 520, easing: "linear" }, stabbed = {};
function drop(b, dir) {
  const g = b.querySelector(".down"), t = performance.now() - (stabbed[dir] ?? -1e9); if (!g || t > STAB.duration) return;
  g.getAnimations().forEach((a) => a.cancel());
  const a = move(g, [{ translate: "0 0", easing: "ease-out" }, { translate: "0 -6px", offset: .26, easing: "cubic-bezier(.7,0,1,.6)" }, { translate: "0 6.500px", scale: "1 1.04", offset: .42 }, { translate: "-.8px 6px", offset: .49 }, { translate: ".7px 6.300px", offset: .56 }, { translate: "0 6px", offset: .64, easing: "cubic-bezier(.3,0,.2,1)" }, { translate: "0 0" }], STAB);
  if (a) a.currentTime = t;            // a button drawn again halfway through goes on where it was
}
/** A song was skipped (1) or rewound (-1). `box` keeps it to one part of the window. */
export function stab(dir, box = document) {
  stabbed[dir] = performance.now();
  box.querySelectorAll(".down").forEach((g) => { const v = g.closest("svg"); if (!v.closest(".bt") && v.classList.contains("flip") === dir < 0) drop(v.parentNode, dir); });
}
/** Tell the rest of the window which colour, finish and size the buttons have. */
export function dressButtons() {
  const o = buttons(), d = document.documentElement, s = d.style;
  Object.assign(d.dataset, { bcol: o.col, bfin: o.fin, bknob: o.knob, bmove: o.move ? "on" : "off" });
  s.setProperty("--bsize", o.size); s.setProperty("--bown", o.own);
  const [r, g, b] = rgb(o.own); s.setProperty("--bownon", r * .299 + g * .587 + b * .114 > 140 ? "#131417" : "#fff");
  const c = KNOBS[o.knob]?.[1]; c ? s.setProperty("--kclip", c) : s.removeProperty("--kclip");
}
/** How far the song is, for the drawings that show it. */
export const progress = (b, f) => { if (b.dataset.face?.startsWith("ring")) b.style.setProperty("--at", (f * 100).toFixed(2)); };

/** A picture of the person's own, made small enough to keep with the settings. */
export async function shrink(src) {
  const i = new Image(); i.src = src; await i.decode();
  const z = 192, k = Math.min(1, z / Math.max(i.naturalWidth, i.naturalHeight)), c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(i.naturalWidth * k)); c.height = Math.max(1, Math.round(i.naturalHeight * k));
  const g = c.getContext("2d"); g.imageSmoothingQuality = "high"; g.drawImage(i, 0, 0, c.width, c.height);
  return c.toDataURL("image/webp", .9);
}
