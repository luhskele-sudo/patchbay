// Live pitch shifting for the preview: two moving taps on a short delay line,
// faded over each other. The export uses Rubber Band, which sounds cleaner.
class Pitch extends AudioWorkletProcessor {
  static get parameterDescriptors() { return [{ name: "ratio", defaultValue: 1, minValue: .25, maxValue: 4, automationRate: "k-rate" }]; }
  constructor() {
    super();
    this.n = 16384; this.w = 0; this.ph = 0;
    this.buf = [new Float32Array(this.n), new Float32Array(this.n)];
    this.win = Math.round(sampleRate * .075);
  }
  process([input], [out], { ratio }) {
    const r = ratio[0], n = this.n, mask = n - 1, win = this.win, len = out[0].length;
    for (let i = 0; i < len; i++) {
      for (let c = 0; c < 2; c++) this.buf[c][this.w] = (input[c] || input[0] || [])[i] || 0;
      if (Math.abs(r - 1) < 1e-4) {
        for (let c = 0; c < out.length; c++) out[c][i] = this.buf[c][this.w];
      } else {
        this.ph = (this.ph + (1 - r) / win + 1) % 1;
        const p2 = (this.ph + .5) % 1;
        const g1 = Math.sin(Math.PI * this.ph) ** 2, g2 = 1 - g1;
        for (let c = 0; c < out.length; c++) out[c][i] = this.tap(c, this.ph * win, mask) * g1 + this.tap(c, p2 * win, mask) * g2;
      }
      this.w = (this.w + 1) & mask;
    }
    return true;
  }
  tap(c, d, mask) {
    const p = this.w - d - 1 + this.n, a = Math.floor(p), f = p - a, b = this.buf[c];
    return b[a & mask] * (1 - f) + b[(a + 1) & mask] * f;
  }
}
registerProcessor("pitch", Pitch);
