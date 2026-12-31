// Hands a mix over in pieces while it's being made, so a long one doesn't have to fit in memory twice.
registerProcessor("tap", class extends AudioWorkletProcessor {
  constructor(o) { super(); this.left = o.processorOptions.frames; this.size = Math.round(sampleRate); this.b = new Float32Array(this.size * 2); this.n = 0; this.peak = 0; }
  process([input]) {
    const L = input[0], R = input[1] || L, k = Math.min(128, this.left);
    for (let i = 0; i < k; i++) {
      const l = L ? L[i] : 0, r = R ? R[i] : 0, m = Math.max(Math.abs(l), Math.abs(r));
      if (m > this.peak) this.peak = m;
      this.b[this.n * 2] = l; this.b[this.n * 2 + 1] = r;
      if (++this.n === this.size) this.send();
    }
    this.left -= k;
    if (this.left <= 0) { if (this.n) this.send(); this.port.postMessage({ end: true, peak: this.peak }); return false; }
    return true;
  }
  send() { const b = this.b.slice(0, this.n * 2); this.port.postMessage({ b }, [b.buffer]); this.n = 0; }
});
