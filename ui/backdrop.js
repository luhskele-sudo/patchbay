// The moving background. A small picture (the theme's colours, or the artwork) is bent and folded by the graphics card.
import { still } from "./motion.js";

const HEAD = `#version 300 es
precision highp float;
uniform vec2 R;uniform float T,M,B,G,CAP;uniform sampler2D A0,A1;out vec4 o;
float h1(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);return mix(mix(h1(i),h1(i+vec2(1,0)),f.x),mix(h1(i+vec2(0,1)),h1(i+1.),f.x),f.y);}
const mat2 W=mat2(.8,.6,-.6,.8);
float fb(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*n2(p);p=W*p*2.03+7.1;a*=.5;}return s;}
vec3 pal(vec2 u){u=abs(fract(u*.5)*2.-1.);return mix(texture(A0,u).rgb,texture(A1,u).rgb,M);}
`, TAIL = `
void main(){vec2 u=gl_FragCoord.xy/R,p=(gl_FragCoord.xy-.5*R)/R.y;vec3 c=scene(u,p,T);
float l=dot(c,vec3(.2126,.7152,.0722));
if(CAP>0.){float k=CAP*(1.+B*.25);l=max(l,.002);c*=k*(1.-exp(-l*1.35/k))/l;}else{c=min(c,vec3(1.35));l=dot(c,vec3(.2126,.7152,.0722));float n=l>.8?.8+.17*(1.-exp(-(l-.8)/.3)):l;n=max(n,-CAP);c=n+(c-l)*(l>.8?.6:.9);}
c+=(h1(gl_FragCoord.xy+fract(T))-.5)/200.;o=vec4(c,1);}`;
const STYLES = {
  smoke: [.3, `vec3 scene(vec2 u,vec2 p,float t){t*=.045;p*=1.35;vec2 q=vec2(fb(p+t),fb(p+vec2(5.2,1.3)-t*.8));vec2 r=vec2(fb(p+2.6*q+vec2(1.7,9.2)+t*1.3),fb(p+2.6*q+vec2(8.3,2.8)-t));float f=fb(p+2.8*r+B*.15);
    vec3 c=pal(u*.7+r*.75-.2);float v=smoothstep(.22,.82,f)*1.25+pow(length(q),3.)*.5;return c*(.16+v*(1.25+B*.5));}`],
  liquid: [.36, `vec3 scene(vec2 u,vec2 p,float t){t*=.11;vec2 q=p*1.7;for(int i=1;i<6;i++){float f=float(i);q.x+=.62/f*cos(f*1.55*q.y+t+f*1.3);q.y+=.62/f*cos(f*1.35*q.x-t*.9+f);}
    float s=.5+.5*sin(q.x+q.y*1.3),e=.5+.5*cos(q.x*1.6-q.y);vec3 c=pal(vec2(s,e)*.85+u*.2);return c*(.24+1.15*s*s+pow(e,7.)*(.5+B*.6));}`],
  canyon: [.45, `vec3 scene(vec2 u,vec2 p,float t){t*=.05;p=W*p*1.1;float w=fb(p*.8+t)*3.2+fb(p*1.7-t*1.3)*.9;float a=p.x*1.5+w+t*2.;vec3 c=vec3(0);float s=0.;
    for(int i=0;i<4;i++){float k=float(i),f=fract(a*.62+k*.27+.12*sin(p.y*(1.2+k*.4)+k*2.+t*3.)),e=exp(-f*(3.2+k*1.4));vec3 z=pal(vec2(k*.27+w*.13,u.y*.5+f*.35));c+=z*(e*.62+pow(1.-f,22.)*(.22+B*.4));}return c*(.75+.35*fb(p*2.));}`],
  aurora: [.34, `vec3 scene(vec2 u,vec2 p,float t){t*=.06;vec3 c=pal(vec2(.08+u.x*.2,.05))*(.12+.25*(1.-u.y));for(int i=0;i<4;i++){float k=float(i),bend=fb(vec2(p.x*(.9+k*.2)+t*(.8+k*.2),k*7.+t*.5));float y0=.18+k*.13+bend*.55;
    float d=(u.y-y0)/(.34+.16*n2(vec2(p.x*2.+t,k)));float x=p.x*(7.+k*3.)+bend*9.;float ray=.45+.75*pow(fb(vec2(x,t*2.5+k*5.)),1.4)+.35*n2(vec2(x*4.,t*3.));float v=d<0.?exp(d*16.):exp(-d*2.1);
    c+=pal(vec2(k*.23+p.x*.17+.1,.35+d*.4))*v*ray*(.72+B*.7);}return c;}`],
  tide: [.42, `vec3 scene(vec2 u,vec2 p,float t){t*=.09;vec3 c=pal(vec2(u.x*.3,.05))*.3;for(int i=0;i<6;i++){float k=float(i),y=.86-k*.16+.09*sin(p.x*(1.5+k*.22)+t*(1.4+k*.22)+k*2.)+.07*fb(vec2(p.x*1.3+k*4.,t+k));y+=B*.03*sin(p.x*6.+k+t*9.);
    float d=y-u.y,m=smoothstep(0.,.006,d);vec3 w=pal(vec2(u.x*.35+k*.14,.12+k*.16))*(.32+.13*k*.6);w*=1.+.75*exp(-d*13.);c=mix(c,w,m*.86);}return c;}`],
  drift: [.16, `vec3 scene(vec2 u,vec2 p,float t){t*=.1;vec2 q=u+.22*vec2(sin(t+u.y*3.1),cos(t*.8+u.x*2.7))+.12*vec2(sin(t*1.7+u.y*5.),cos(t*1.3-u.x*4.));vec3 c=pal(q*.9+.05*t);return c*(.72+.4*sin(q.x*3.+q.y*2.+t)+B*.3);}`],
  contour: [1, `vec3 scene(vec2 u,vec2 p,float t){t*=.02;float f=fb(p*1.05+vec2(t,-t*.6)+fb(p*.7-t)*.7)*15.+B*.25,w=fwidth(f),a=abs(fract(f)-.5),l=1.-smoothstep(0.,w*1.15,.5-a);float big=step(mod(floor(f+.5),5.),.5);
    vec3 c=pal(u*.6+f*.03);return c*.34+(pal(vec2(f*.05,u.x))+.1)*l*(.5+big*1.1)*(.9+B*.6);}`],
  stardust: [1, `vec3 scene(vec2 u,vec2 p,float t){vec3 c=pal(u*.7+.1*vec2(sin(t*.05),cos(t*.04)))*(.2+.55*fb(p*1.3+t*.02));for(int i=0;i<4;i++){float k=float(i),s=6.+k*6.;vec2 g=p*s+vec2(t*(.06+.03*k),t*(.05-.02*k)+k*7.),d=floor(g),f=fract(g)-.5;
    float r=h1(d+k*31.);vec2 z=.33*vec2(sin(r*40.+t*.2),cos(r*70.+t*.17));float on=step(.72,r),e=length(f-z)*(R.y/s)/(900./s);float b=(.011+.013*fract(r*17.))*(1./(length(f-z)+.004)-1./.168);c+=pal(vec2(r*3.,.7))*max(0.,b)*on*(.7+.5*sin(t*(.5+r)+r*50.)+B)*(1.6-k*.25);}return c;}`],
};
export const BACKDROPS = [["smoke", "Smoke", "wind"], ["liquid", "Liquid", "droplets"], ["canyon", "Canyon", "layers"], ["aurora", "Aurora", "sparkles"], ["tide", "Tide", "waves"], ["drift", "Drift", "blend"], ["contour", "Contour", "mountain"], ["stardust", "Stardust", "star"], ["still", "Still", "moon"]];
const VERT = "#version 300 es\nvoid main(){vec2 p=vec2((gl_VertexID<<1)&2,gl_VertexID&2);gl_Position=vec4(p*2.-1.,0,1);}";

/** A small soft picture made from four colours. */
export function wash(cols, seed = 0) {
  const c = document.createElement("canvas"); c.width = c.height = 48;
  const g = c.getContext("2d"), s = (k, a = 1) => `rgb(${cols[k].join(" ")} / ${a})`;
  g.fillStyle = s(0); g.fillRect(0, 0, 48, 48);
  for (const [k, x, y, r] of [[1, 10, 8, 34], [2, 40, 14, 25], [3, 12, 42, 24], [1, 34, 38, 22], [0, 24, 25, 13], [2, 4, 25, 11]]) {
    const X = (x + seed * 7) % 48, l = g.createRadialGradient(X, y, 0, X, y, r); l.addColorStop(0, s(k)); l.addColorStop(1, s(k, 0)); g.fillStyle = l; g.fillRect(0, 0, 48, 48);
  }
  return c;
}
/** The same kind of picture taken from artwork, blurred until only its colours are left. */
export function washArt(im, light) {
  const a = document.createElement("canvas"); a.width = a.height = 48;
  const g = a.getContext("2d", { willReadFrequently: true });
  g.filter = "blur(3px) saturate(1.35)"; g.drawImage(im, -4, -4, 56, 56); g.filter = "none";
  const d = g.getImageData(0, 0, 48, 48), p = d.data;
  let lo = 255, hi = 0;
  for (let i = 0; i < p.length; i += 4) { const l = .3 * p[i] + .59 * p[i + 1] + .11 * p[i + 2]; lo = Math.min(lo, l); hi = Math.max(hi, l); }
  for (let i = 0; i < p.length; i += 4) {                       // spread it out, so flat covers still have light and shade
    const l = .3 * p[i] + .59 * p[i + 1] + .11 * p[i + 2], u = (l - lo) / Math.max(30, hi - lo), w = light ? 208 + 38 * u : 8 + 150 * u, k = w / Math.max(4, l);
    for (let j = 0; j < 3; j++) p[i + j] = light ? w + (p[i + j] - l) * .34 : p[i + j] * k;                 // pastel on a light theme, deep on a dark one
  }
  g.putImageData(d, 0, 0);
  return a;
}

export class Backdrop {
  constructor(canvas) {
    this.c = canvas; this.t = 40 + Math.random() * 400; this.speed = 1; this.strength = .7; this.style = "still"; this.beat = 0; this.mix = 1; this.cap = .24; this.progs = {}; this.full = false;
    this.start();
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.gl = null; });
    canvas.addEventListener("webglcontextrestored", () => { this.progs = {}; this.start(); this.texture(this.src || wash([[20, 20, 24], [40, 42, 50], [70, 90, 110], [60, 50, 90]]), 0); this.go(); });
    addEventListener("resize", () => this.size());
    document.addEventListener("visibilitychange", () => this.go());
  }
  start() {
    const how = { antialias: false, alpha: false, depth: false, powerPreference: "low-power", preserveDrawingBuffer: true };
    let gl = this.c.getContext("webgl2", { ...how, failIfMajorPerformanceCaveat: true });
    if (!gl) { gl = this.c.getContext("webgl2", how); this.weak = !!gl; }              // no graphics card: fewer, smaller frames, so the processor stays free
    this.gl = gl;
    if (!gl) return;
    gl.bindVertexArray(gl.createVertexArray());
    this.tex = [0, 1].map((k) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, t); for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([20, 21, 25, 255])); return t; });
  }
  prog(k) {
    if (this.progs[k] !== undefined) return this.progs[k];
    const gl = this.gl, p = gl.createProgram();
    for (const [t, s] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, HEAD + STYLES[k][1] + TAIL]]) { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(p, x); if (!gl.getShaderParameter(x, gl.COMPILE_STATUS) && !gl.isContextLost()) console.warn("Backdrop", k, gl.getShaderInfoLog(x)); }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return (this.progs[k] = null);
    p.u = Object.fromEntries(["R", "T", "M", "B", "CAP", "A0", "A1"].map((n) => [n, gl.getUniformLocation(p, n)]));
    return (this.progs[k] = p);
  }
  texture(src, k) { const gl = this.gl; if (!gl) return; gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, this.tex[k]); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src); }
  /** Change the colours; the old ones melt into the new. */
  colours(src, now) {
    this.src = src;
    if (now || still() || !this.live) { this.texture(src, 0); this.texture(src, 1); this.mix = 1; } else { if (this.last) this.texture(this.last, 0); this.texture(src, 1); this.mix = 0; }
    this.last = src;
    this.draw(); this.go();
  }
  set(o) {
    const style = o.style ?? this.style, was = this.style;
    Object.assign(this, o);
    if (style !== was) {
      if (this.live && was !== "still" && !still()) { this.style = was; this.c.style.opacity = 0; clearTimeout(this.sw); this.sw = setTimeout(() => { this.style = style; this.size(); this.shown(); this.go(); }, 260); return; }
    }
    this.size(); this.shown(); this.go();
  }
  shown() { this.c.style.opacity = this.style === "still" || !this.gl ? 0 : 1; }
  size() {
    const k = (STYLES[this.style]?.[0] ?? .3) * (this.weak ? .55 : 1), w = Math.min(1600, Math.max(64, Math.round(innerWidth * k))), hh = Math.max(40, Math.round(w * innerHeight / innerWidth));
    if (this.c.width !== w || this.c.height !== hh) { this.c.width = w; this.c.height = hh; }
    this.draw();
  }
  /** Stand still while nobody can see it. */
  hold(on) { this.held = on; this.go(); }
  get live() { return this.gl && !this.rest && !this.held && this.style !== "still" && !document.hidden; }
  draw(style = this.style, w = this.c.width, hh = this.c.height) {
    const gl = this.gl;
    if (!gl || style === "still" || !STYLES[style]) return;
    const p = this.prog(style);
    if (!p) return;
    gl.viewport(0, 0, w, hh); gl.useProgram(p);
    gl.uniform2f(p.u.R, w, hh); gl.uniform1f(p.u.T, this.t); gl.uniform1f(p.u.M, this.mix * this.mix * (3 - 2 * this.mix)); gl.uniform1f(p.u.B, this.beat); gl.uniform1f(p.u.CAP, this.cap); gl.uniform1i(p.u.A0, 0); gl.uniform1i(p.u.A1, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
  go() {
    if (this.raf || !this.live) return;
    if (still()) return this.draw();
    let last = performance.now();
    const step = (now) => {
      this.raf = 0;
      if (!this.live) return;
      const gap = now - last, min = this.weak ? 110 : document.hasFocus() || this.full ? 31 : 62;
      if (gap >= min) {
        const dt = Math.min(.1, gap / 1000); last = now;
        this.t += dt * this.speed * (1 + this.beat * .8);
        if (this.mix < 1) this.mix = Math.min(1, this.mix + dt / 1.1);
        this.draw();
      }
      this.raf = requestAnimationFrame(step);
    };
    this.raf = requestAnimationFrame(step);
  }
  /** Small pictures of every style in the present colours, for choosing between them. */
  samples(list, w = 132, hh = 82) {
    if (!this.gl) return {};
    const out = {}, was = [this.c.width, this.c.height], cap = this.cap;
    this.c.width = w * 2; this.c.height = hh * 2; this.cap = cap > 0 ? .5 : cap;
    for (const k of list) { if (!STYLES[k]) continue; this.draw(k, w * 2, hh * 2); const c = document.createElement("canvas"); c.width = w * 2; c.height = hh * 2; c.getContext("2d").drawImage(this.c, 0, 0); out[k] = c; }
    this.cap = cap; [this.c.width, this.c.height] = was; this.draw();
    return out;
  }
}
