// Patterns such as  %artist% - $num(%track%,2) %title% [(%date%)]
const FN = {
  num: (a, n) => { const v = parseInt(a, 10); return isNaN(v) ? "" : String(v).padStart(+n || 1, "0"); },
  upper: (a) => a.toUpperCase(), lower: (a) => a.toLowerCase(), caps: (a) => titleCase(a),
  left: (a, n) => a.slice(0, +n || 0), right: (a, n) => (+n ? a.slice(-n) : ""), trim: (a) => a.trim(),
  replace: (a, x, y) => a.split(x).join(y ?? ""), len: (a) => String(a.length),
  if: (a, y, n) => (a ? y : n ?? ""), if2: (a, b) => a || b || "",
  eql: (a, b) => (a === b ? "1" : ""),
};
export const FUNCTIONS = Object.keys(FN);
// get(name) returns a field's text. Parts in [ ] vanish if a field inside is empty.
export function format(pat, get) {
  let i = 0;
  const run = (stop) => {
    let out = "", hit = 0, miss = 0;
    while (i < pat.length && !stop.includes(pat[i])) {
      const c = pat[i];
      if (c === "%") {
        const e = pat.indexOf("%", i + 1);
        if (e < 0) throw new Error("A % is missing its partner");
        const v = get(pat.slice(i + 1, e).toLowerCase());
        v ? hit++ : miss++;
        out += v; i = e + 1;
      } else if (c === "[") {
        i++;
        const r = run("]");
        if (pat[i] !== "]") throw new Error("A [ is missing its ]");
        i++;
        if (r.hit && !r.miss) { out += r.out; hit++; }
      } else if (c === "$") {
        const m = /^\$(\w+)\(/.exec(pat.slice(i));
        if (!m) { out += c; i++; continue; }
        if (!Object.hasOwn(FN, m[1])) throw new Error(`There is no function called $${m[1]}`);
        i += m[0].length;
        const args = [];
        for (;;) {
          const r = run(",)");
          args.push(r.out); hit += r.hit; miss += r.miss;
          if (i >= pat.length) throw new Error(`$${m[1]}( is missing its )`);
          if (pat[i++] === ")") break;
        }
        out += FN[m[1]](...args);
      } else if (c === "'") {            // 'text' is taken as it is
        const e = pat.indexOf("'", i + 1);
        if (e > i + 1 && /[%$[\](),]/.test(pat.slice(i, e))) { out += pat.slice(i + 1, e); i = e + 1; } else { out += c; i++; }
      } else { out += c; i++; }
    }
    return { out, hit, miss };
  };
  return run("").out;
}
// Turn a pattern into a matcher for file names. %dummy% skips text.
export function matcher(pat) {
  const names = [], src = pat.replace(/\//g, "\\").split(/(%[^%]+%)/).map((p) => {
    const m = /^%([^%]+)%$/.exec(p);
    if (!m) return p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/ +/g, "\\s+");
    names.push(m[1].toLowerCase());
    return ["track", "disc", "date", "bpm"].includes(m[1].toLowerCase()) ? "(\\d+)" : "([^\\\\]+?)";
  }).join("");
  if (!names.length) throw new Error("Add at least one field, such as %title%");
  const re = new RegExp(`(?:^|\\\\)${src}$`, "i"), depth = (pat.match(/[\\/]/g) || []).length;
  return (path) => {
    const parts = path.split(/[\\/]/), m = re.exec(parts.slice(-depth - 1).join("\\"));
    if (!m) return null;
    const out = {};
    names.forEach((n, k) => { if (n !== "dummy") out[n] = ["track", "disc"].includes(n) ? String(+m[k + 1]) : m[k + 1].trim(); });
    return out;
  };
}
const SMALL = new Set("a an and as at but by for from in into nor of on or the to vs with".split(" "));
export const titleCase = (s) => s.toLowerCase().replace(/(^|[\s([{"“/\\–-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
export function recase(s, how) {
  if (how === "upper") return s.toUpperCase();
  if (how === "lower") return s.toLowerCase();
  if (how === "sentence") return s.toLowerCase().replace(/^(\P{L}*)(\p{L})/u, (m, a, b) => a + b.toUpperCase());
  const t = titleCase(s);
  if (how === "words") return t;
  const w = t.split(" ");                  // headline style: little words stay small in the middle
  return w.map((x, i) => (i && i < w.length - 1 && SMALL.has(x.toLowerCase()) && !/[:.!?]$/.test(w[i - 1]) ? x.toLowerCase() : x)).join(" ");
}
