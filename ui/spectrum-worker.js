// Reads a song as raw samples and turns it into a grid of levels.
const LOG = 10 / Math.LN10;
function makeFFT(n) {
  const rev = new Uint32Array(n), cos = new Float64Array(n / 2), sin = new Float64Array(n / 2), bits = Math.log2(n);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) if (i & (1 << b)) r |= 1 << (bits - 1 - b); rev[i] = r; }
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = -Math.sin((2 * Math.PI * i) / n); }
  return (re, im) => {
    for (let i = 0; i < n; i++) { const j = rev[i]; if (j > i) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let size = 2; size <= n; size *= 2) {
      const half = size / 2, step = n / size;
      for (let s = 0; s < n; s += size) for (let k = 0, w = 0; k < half; k++, w += step) {
        const a = s + k, b = a + half, c = cos[w], d = sin[w], xr = re[b] * c - im[b] * d, xi = re[b] * d + im[b] * c;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
      }
    }
  };
}
function windowOf(kind, n) {
  const w = new Float64Array(n);
  let sum = 0;
  for (let i = 0; i < n; i++) {
    const x = (2 * Math.PI * i) / n;
    w[i] = kind === "hamming" ? .54 - .46 * Math.cos(x) : kind === "blackman" ? .35875 - .48829 * Math.cos(x) + .14128 * Math.cos(2 * x) - .01168 * Math.cos(3 * x) : .5 - .5 * Math.cos(x);
    sum += w[i];
  }
  return [w, 2 / sum];                          // a full-scale tone reads 0 dB
}

onmessage = async ({ data: o }) => {
  try {
    const { url, rate, n, t0, t1, cols, channel, win } = o, bins = n / 2 + 1, fft = makeFFT(n), [w, scale] = windowOf(win, n), pw = scale * scale;
    const spc = ((t1 - t0) * rate) / cols, hop = Math.max(16, Math.round(Math.min(n / 2, spc)));
    const sum = new Float64Array(bins), all = new Float64Array(bins), hist = new Uint32Array(bins * 141), out = new Float32Array(cols * bins).fill(-160);
    const env = [], envN = Math.round(rate / 100);
    let eSum = 0, eN = 0, col = 0, inCol = 0, frames = 0, pos = 0, seen = 0;
    const st = { peak: [0, 0], sq: [0, 0], clip: 0, dc: [0, 0], same: 0 };
    let runL = 0, runR = 0;
    const re = new Float64Array(n), im = new Float64Array(n);
    let L = new Float32Array(n * 64), R = new Float32Array(n * 64), have = 0;  // samples waiting; L[0] is sample "pos"
    const lead = n / 2;                          // centre each frame on its time
    have = lead;                                 // begin with silence
    const flush = (c) => { if (inCol) { for (let k = 0; k < bins; k++) { out[c * bins + k] = LOG * Math.log(sum[k] / inCol + 1e-16); sum[k] = 0; } inCol = 0; } };
    let heard = 0;
    const frame = (at, centre) => {
      let loud = 0;
      for (let i = 0; i < n; i += 2) loud = Math.max(loud, Math.abs(L[at + i]), Math.abs(R[at + i]));
      const count = loud > .004;                 // near silence says nothing about quality
      if (count) heard++;
      for (let i = 0; i < n; i++) { re[i] = L[at + i] * w[i]; im[i] = R[at + i] * w[i]; }
      fft(re, im);
      const c = Math.min(cols - 1, Math.floor(centre / spc));
      while (col < c) { const had = inCol; flush(col); col++; if (!had && col > 1) out.copyWithin((col - 1) * bins, (col - 2) * bins, (col - 1) * bins); }
      for (let k = 0; k < bins; k++) {           // separate left and right again
        const j = (n - k) & (n - 1), ar = (re[k] + re[j]) / 2, ai = (im[k] - im[j]) / 2, br = (im[k] + im[j]) / 2, bi = (re[j] - re[k]) / 2;
        let p;
        if (channel === "l") p = ar * ar + ai * ai; else if (channel === "r") p = br * br + bi * bi;
        else if (channel === "s") p = ((ar - br) ** 2 + (ai - bi) ** 2) / 4; else p = (ar * ar + ai * ai + br * br + bi * bi) / 2;
        p *= pw; sum[k] += p; all[k] += p;
        if (count) hist[k * 141 + Math.max(0, Math.min(140, Math.round(LOG * Math.log(p + 1e-16)) + 140))]++;
      }
      inCol++; frames++;
    };
    const res = await fetch(url);
    if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "The sound couldn't be read");
    const rd = res.body.getReader();
    let rest = new Uint8Array(0), last = 0;
    const feed = (buf) => {
      const cnt = buf.length / 2;
      if (have + cnt > L.length) { const g = Math.max(L.length * 2, have + cnt), a = new Float32Array(g), b = new Float32Array(g); a.set(L.subarray(0, have)); b.set(R.subarray(0, have)); L = a; R = b; }
      for (let i = 0; i < cnt; i++) {
        const l = buf[2 * i], r = buf[2 * i + 1], al = Math.abs(l), ar = Math.abs(r);
        L[have + i] = l; R[have + i] = r;
        if (al > st.peak[0]) st.peak[0] = al;
        if (ar > st.peak[1]) st.peak[1] = ar;
        st.sq[0] += l * l; st.sq[1] += r * r; st.dc[0] += l; st.dc[1] += r;
        if (l !== r) st.same++;
        runL = al >= .9999 ? runL + 1 : 0; runR = ar >= .9999 ? runR + 1 : 0;
        if (runL === 3 || runR === 3) st.clip++;
        eSum += l * l + r * r;
        if (++eN === envN) { env.push(eSum / eN / 2); eSum = 0; eN = 0; }
      }
      have += cnt; seen += cnt;
      let at = 0;
      while (at + n <= have) { frame(at, pos); at += hop; pos += hop; }
      if (at) { const k = Math.min(at, have); L.copyWithin(0, k, have); R.copyWithin(0, k, have); have -= k; if (at > k) { have = 0; } }
    };
    for (;;) {
      const { done, value } = await rd.read();
      if (done) break;
      let b = value;
      if (rest.length) { b = new Uint8Array(rest.length + value.length); b.set(rest); b.set(value, rest.length); }
      const use = b.length - (b.length % 8);
      rest = b.slice(use);
      if (use) feed(new Float32Array(b.slice(0, use).buffer));
      const p = seen / rate / (t1 - t0);
      if (p - last > .02) { last = p; postMessage({ p: Math.min(1, p) }); }
    }
    const real = seen;
    if (!real) throw new Error("There is no sound in this part of the file");
    // finish the tail with silence, without counting it in the figures
    const keep = JSON.parse(JSON.stringify(st)), ke = env.length;
    feed(new Float32Array(n));
    env.length = ke; flush(col);
    for (let c = col + 1; c < cols; c++) if ((c * spc) < real) out.copyWithin(c * bins, col * bins, (col + 1) * bins);
    const avg = new Float32Array(bins);
    for (let k = 0; k < bins; k++) avg[k] = LOG * Math.log(all[k] / frames + 1e-16);
    const e = Float32Array.from(env);
    postMessage({ done: { grid: out, bins, cols, t0, t1, rate, n, avg, hist, heard, env: e, seconds: real / rate, stats: {
      peak: keep.peak, rms: keep.sq.map((x) => Math.sqrt(x / real)), dc: keep.dc.map((x) => x / real), clip: keep.clip, mono: keep.same === 0 } } }, [out.buffer, avg.buffer, hist.buffer, e.buffer]);
  } catch (e) { postMessage({ error: e.message }); }
};
