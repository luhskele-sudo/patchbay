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
if(CAP>0.){float k=CAP*(1.+B*.25);l=max(l,.002);c*=k*(1.-exp(-l*1.35/k))/l;}else if(PALE){float n=mix(-CAP,.985,1.-exp(-l*l*1.9));c=n+(c-l)/max(l,.3)*.62;}else{c=min(c,vec3(1.35));l=dot(c,vec3(.2126,.7152,.0722));float n=l>.8?.8+.17*(1.-exp(-(l-.8)/.3)):l;n=max(n,-CAP);c=n+(c-l)*(l>.8?.6:.9);}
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
  silk: [.5, `float sk(vec2 p,float t){for(int i=1;i<4;i++){float k=float(i);p+=.42/k*vec2(sin(p.y*1.5*k+t*1.1+k*2.),cos(p.x*1.3*k-t+k));}return sin(p.x*3.1+p.y*1.4+t)*.5+.22*sin(p.x*6.3-p.y*2.2-t*1.4)+.07*sin(p.x*15.+p.y*5.+t*2.);}
    vec3 scene(vec2 u,vec2 p,float t){t*=.13;p=W*p*1.25;float a=sk(p,t),e=.01;vec2 g=vec2(sk(p+vec2(e,0),t)-a,sk(p+vec2(0,e),t)-a)/e;vec3 n=normalize(vec3(-g*.5,1.));float d=max(0.,dot(n,normalize(vec3(-.6,.5,.62)))),s=pow(max(0.,dot(n,normalize(vec3(-.35,.3,1.)))),26.);
    vec3 c=pal(u*.7+a*.12+n.xy*.1);return c*(.07+1.05*d*d+s*(.6+B*.5));}`],
  glass: [.7, `vec3 scene(vec2 u,vec2 p,float t){t*=.09;float w=p.x*15.,f=fract(w)-.5,x=(floor(w)+.5)/15.+f*.34;vec2 q=vec2(x,p.y);vec3 c=pal(vec2(x*.4+t*.2,u.y*.5))*.16;
    for(int i=0;i<5;i++){float k=float(i);vec2 z=vec2(.85*sin(t*(.7+k*.13)+k*2.4),.42*cos(t*(.9-k*.09)+k*1.7));float d=length((q-z)*vec2(1.,.8));c+=pal(vec2(.15+k*.21,.3+k*.17))*exp(-d*d*(7.+k*2.))*(.85+B*.5);}
    return c*(1.-.75*pow(abs(f)*2.,5.))*(1.+.35*f)+c*.55*smoothstep(.1,.0,abs(f+.36));}`],
  threads: [.9, `vec3 scene(vec2 u,vec2 p,float t){t*=.12;vec3 c=pal(vec2(u.x*.5,u.y*.4+t*.1))*(.1+.12*u.y),c0=pal(vec2(u.x*.3,.2)),c1=pal(vec2(.8+u.x*.3,.7)),g=vec3(0);float a=p.x*1.7+t,b=p.x*3.1-t*1.3,v=.45+.55*sin(p.x*.9+t*.5+1.),w=.42*sin(p.x*1.2-t*.6);
    vec2 A=vec2(sin(a),cos(a)),D=vec2(sin(b),cos(b));const mat2 X=mat2(.997883,-.065040,.065040,.997883),Y=mat2(.993639,-.112612,.112612,.993639);
    for(int i=0;i<24;i++){float k=float(i)/23.,s=.357*A.y+.304*D.y,d=(p.y-(.3*A.x+.14*D.x)*v-(k-.5)*w)*R.y,e=d*d/(1.+s*s);g+=mix(c0,c1,k)*(.8/(1.+e*e*.5)+.9/(sqrt(e)+9.))*(.35+2.6*k*(1.-k));A=X*A;D=Y*D;}return c+g*(1.+B*.8);}`],
  halftone: [1, `vec3 scene(vec2 u,vec2 p,float t){t*=.04;float s=34.;vec2 g=W*p*s,d=floor(g)+.5,q=d/s*W;float f=fb(q*1.5+vec2(t,-t)+1.3*fb(q*1.1-t)),r=.5*smoothstep(.22,.78,f)*(1.+B*.12),e=length(g-d),a=s/R.y;
    vec3 c=pal(q*.45+.5+f*.3);return pal(u*.5+f*.1)*.16+c*(.45+.8*f)*smoothstep(a,-a,e-r);}`],
  pool: [.6, `float cs(vec2 q,float t){for(int i=1;i<5;i++){float k=float(i);q+=.55/k*vec2(sin(q.y*k*1.2+t*1.3+k),cos(q.x*k*1.1-t+k*2.));}return abs(sin(q.x*1.4)+cos(q.y*1.4))*.5;}
    vec3 scene(vec2 u,vec2 p,float t){t*=.22;float a=cs(p*4.2,t),b=cs(W*p*5.3+9.,-t*.8),l=pow(1.-a,9.)+pow(1.-b,9.)*.7+pow(1.-min(a,b),3.)*.16;vec3 c=pal(u*.6+.1*vec2(a,b)+t*.02);return c*(.3+.2*u.y)+(c+.12)*l*(.75+B*.6);}`],
  ripple: [.6, `vec3 scene(vec2 u,vec2 p,float t){t*=.11;vec2 g=vec2(0);float s=0.;for(int i=0;i<6;i++){float k=float(i),a=t+k/6.,n=floor(a)*7.+k*13.;a=fract(a);vec2 z=p-vec2((h1(vec2(n,1.))-.5)*1.9,(h1(vec2(n,5.))-.5)*1.1);float d=length(z),x=d-a*1.25;
    float e=exp(-x*x*34.)*(1.-a)*smoothstep(0.,.08,a);g+=z/(d+.02)*cos(x*46.)*e;s+=e*max(0.,sin(x*46.));}
    vec3 c=pal(u*.7+g*.1+.03*t);float l=max(0.,dot(g,vec2(-.5,.75)));return c*(.26+.3*fb(p*1.1+t*.3))+(c+.06)*(l*l*1.1+s*.22)*(1.+B*.7);}`],
  bokeh: [.5, `vec3 scene(vec2 u,vec2 p,float t){t*=.05;vec3 c=pal(u*.7+t*.1)*(.14+.16*fb(p+t));for(int i=0;i<5;i++){float k=float(i),s=1.05+k*.5;vec2 g=p*mat2(cos(k),sin(k),-sin(k),cos(k))*s+vec2(t*(.5-.22*k),t*.35+k*5.3),d=floor(g),f=fract(g)-.5;float r=h1(d+k*17.),z=.17+.15*fract(r*13.);
    vec2 o=(.48-z)*vec2(sin(r*50.+t*2.),cos(r*80.-t*1.7));float e=length(f-o),w=.03+.09*fract(r*29.),m=smoothstep(z,z-w,e);c+=pal(vec2(r*2.,.3+r))*m*(.42+.3*smoothstep(z*.4,z*.95,e))*step(.4,r)*(.65+.35*sin(t*9.*r+r*40.)+B*.4);}return c;}`],
  rain: [.8, `vec3 scene(vec2 u,vec2 p,float t){vec3 c=pal(u*.8+t*.006)*(.14+.42*fb(p*vec2(1.6,.7)+vec2(t*.02,t*.05)));p.x+=p.y*.09;for(int i=0;i<5;i++){float k=float(i),s=26.+k*17.,x=p.x*s+k*3.7,n=floor(x),r=h1(vec2(n,k)),y=p.y*(.55+.18*k)+t*(.24+.2*r)*(1.25-k*.12)+r*17.,f=fract(y),m=h1(vec2(n,floor(y)+k*9.));
    float w=abs(fract(x)-.5),l=smoothstep(.0,.03,f)*pow(1.-f,7.)*smoothstep(.36,.0,w);c+=(pal(vec2(m*1.7,u.y))+.05)*l*step(.5,m)*(1.15-k*.16)*(1.+B*.5);}return c;}`],
  embers: [.8, `vec3 scene(vec2 u,vec2 p,float t){float h=fb(vec2(p.x*1.6,p.y*1.1-t*.09)+fb(p*1.4-t*.04));vec3 c=pal(vec2(u.x*.6,.15+u.y*.6))*(.1+1.15*exp(-u.y*3.2)*h*(1.2+B*.6));for(int i=0;i<5;i++){float k=float(i),s=4.5+k*3.6;vec2 g=p*s;g.y-=t*(.34+.13*k);g.x+=.35*sin(g.y*.7+t*.25+k*2.)+k*9.;vec2 d=floor(g),f=fract(g)-.5;float r=h1(d+k*23.);
    vec2 z=.3*vec2(sin(r*60.+t*.7),cos(r*90.+t*.5));float e=length(f-z);c+=(pal(vec2(r*2.6,.6))+.08)*max(0.,(.018+.026*fract(r*19.))*(1./(e+.012)-5.2))*step(.62,r)*(1.-u.y*.75)*(.65+.35*sin(t*(1.+r*2.)+r*70.)+B*.7);}return c;}`],
  beams: [.4, `vec3 scene(vec2 u,vec2 p,float t){t*=.12;float z=.55+.65*fb(p*1.7+vec2(t*.7,-t*.3));vec3 c=pal(vec2(u.x*.5,.2))*(.1+.1*u.y);for(int i=0;i<7;i++){float k=float(i);vec2 q=p-vec2((k-3.)*.34,.66);float a=atan(q.x,-q.y)-.5*sin(t*(.7+k*.11)+k*1.9),l=length(q),w=.05+.035*sin(k*3.);
    c+=pal(vec2(k*.17,.25+k*.11))*(exp(-a*a/(w*w))*.95+exp(-a*a/(w*w*9.))*.2)*exp(-l*.95)*z*(1.15+B*.9);}return c;}`],
  eclipse: [.5, `vec3 scene(vec2 u,vec2 p,float t){t*=.05;vec2 q=p-vec2(.04*sin(t),.03*cos(t*.8));float l=length(q),d=l-.31-B*.008;vec2 n=q/max(l,.001);float r=fb(n*2.1+vec2(t,-t)+l*.5),y=fb(n*6.+vec2(-t,t*1.4));vec3 a=pal(n*.35+.5+t*.1),b=pal(vec2(.7-n.y*.3,.3+n.x*.3));
    vec3 c=pal(u*.7)*.1;if(d>0.)c+=a*exp(-d*(7.-5.*r))*(.35+.9*r+.45*y)*(1.+B*.8)+(b+.15)*exp(-d*46.)*(.5+.8*max(0.,dot(n,normalize(vec2(.6,.7)))));else c=c*.35+a*exp(d*60.)*.35;return c;}`],
  mosaic: [.8, `vec3 scene(vec2 u,vec2 p,float t){t*=.12;vec2 g=p*4.6+vec2(t*.3,0),d=floor(g),f=g-d,b=vec2(0),m=vec2(0);float v=9.,e=9.;for(int k=0;k<9;k++){vec2 o=vec2(k%3-1,k/3-1);float r=h1(d+o);vec2 z=o+.5+.4*vec2(sin(t+r*40.),cos(t*.8+r*70.))-f;float q=dot(z,z);if(q<v){v=q;b=z;m=d+o;}}
    for(int k=0;k<25;k++){vec2 o=vec2(k%5-2,k/5-2);float r=h1(d+o);vec2 z=o+.5+.4*vec2(sin(t+r*40.),cos(t*.8+r*70.))-f;if(dot(z-b,z-b)>.0001)e=min(e,dot(.5*(b+z),normalize(z-b)));}
    float r=h1(m+3.);vec3 c=pal((m+b*.0)/9.+r*.35);return c*(.22+.55*r+.3*dot(b,vec2(.5,-.7))+B*.2*r)*smoothstep(.0,.035,e)+c*.5*smoothstep(.09,.03,e)*smoothstep(.02,.035,e);}`],
};
/** On a light theme these are drawn by how bright they are, or their fine lines and dark parts would be lost in the white. */
const PALE = new Set(["silk", "glass", "threads", "halftone", "pool", "ripple", "bokeh", "rain", "embers", "beams", "eclipse", "mosaic"]);
/** Every background with its symbol, in the groups they are shown in. */
export const GROUPED = [
  ["Flowing", [["smoke", "Smoke", "wind"], ["liquid", "Liquid", "droplets"], ["silk", "Silk", "spline"], ["canyon", "Canyon", "layers"], ["aurora", "Aurora", "sparkles"], ["tide", "Tide", "waves"], ["drift", "Drift", "blend"], ["pool", "Pool", "droplet"], ["ripple", "Ripple", "orbit"]]],
  ["Lights", [["stardust", "Stardust", "star"], ["embers", "Embers", "sunset"], ["bokeh", "Bokeh", "circle"], ["rain", "Rain", "cloud"], ["beams", "Beams", "sun"], ["eclipse", "Eclipse", "contrast"]]],
  ["Lines and shapes", [["contour", "Contour", "mountain"], ["threads", "Threads", "chart-spline"], ["halftone", "Halftone", "grid-3x3"], ["glass", "Glass", "columns-3"], ["mosaic", "Mosaic", "hexagon"]]],
  ["Without movement", [["still", "Still", "moon"]]],
];
export const BACKDROPS = GROUPED.flatMap((g) => g[1]);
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
    this.c = canvas; this.t = 40 + Math.random() * 400; this.speed = 1; this.strength = .7; this.style = "still"; this.beat = 0; this.mix = 1; this.cap = .24; this.progs = {}; this.made = {}; this.full = false;
    this.start();
    canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.gl = null; });
    canvas.addEventListener("webglcontextrestored", () => { this.progs = {}; this.made = {}; this.start(); this.texture(this.src || wash([[20, 20, 24], [40, 42, 50], [70, 90, 110], [60, 50, 90]]), 0); this.go(); });
    addEventListener("resize", () => this.size());
    document.addEventListener("visibilitychange", () => this.go());
  }
  start() {
    const how = { antialias: false, alpha: false, depth: false, powerPreference: "low-power", preserveDrawingBuffer: true };
    let gl = this.c.getContext("webgl2", { ...how, failIfMajorPerformanceCaveat: true });
    if (!gl) { gl = this.c.getContext("webgl2", how); this.weak = !!gl; }              // no graphics card: fewer, smaller frames, so the processor stays free
    this.gl = gl;
    if (!gl) return;
    this.par = gl.getExtension("KHR_parallel_shader_compile");
    gl.bindVertexArray(gl.createVertexArray());
    this.tex = [0, 1].map((k) => { const t = gl.createTexture(); gl.activeTexture(gl.TEXTURE0 + k); gl.bindTexture(gl.TEXTURE_2D, t); for (const [a, b] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, a, b); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([20, 21, 25, 255])); return t; });
  }
  /** Hand a style to the graphics card, which prepares it on its own time. Asking how it went would make everything wait. */
  begin(k) {
    if (this.progs[k] !== undefined || this.made[k]) return;
    const gl = this.gl, p = gl.createProgram(), parts = [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, HEAD + `const bool PALE=${PALE.has(k)};` + STYLES[k][1] + TAIL]].map(([t, s]) => { const x = gl.createShader(t); gl.shaderSource(x, s); gl.compileShader(x); gl.attachShader(p, x); return x; });
    gl.linkProgram(p); this.made[k] = { p, parts };
  }
  ready(k) { const m = this.made[k]; return !m || !this.par || this.gl.getProgramParameter(m.p, this.par.COMPLETION_STATUS_KHR); }
  prog(k) {
    if (this.progs[k] !== undefined) return this.progs[k];
    this.begin(k);
    const gl = this.gl, { p, parts } = this.made[k]; delete this.made[k];
    for (const x of parts) if (!gl.getShaderParameter(x, gl.COMPILE_STATUS) && !gl.isContextLost()) console.warn("Backdrop", k, gl.getShaderInfoLog(x));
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
  /** Small pictures of the styles in the present colours, for choosing between them. They come one by one as `each(style, picture)`, until that says false. */
  samples(list, each, w = 264, hh = 164) {
    let left = list.filter((k) => STYLES[k]);
    const next = () => {
      if (!this.gl || !left.length) return;
      left.forEach((k) => this.begin(k));                      // again after a lost graphics card
      const k = left.find((x) => this.ready(x));
      if (k) {
        left = left.filter((x) => x !== k);
        const was = [this.c.width, this.c.height], cap = this.cap, c = document.createElement("canvas"); c.width = w; c.height = hh;
        this.c.width = w; this.c.height = hh; this.cap = cap > 0 ? .5 : cap;
        this.draw(k); c.getContext("2d").drawImage(this.c, 0, 0);
        this.cap = cap; [this.c.width, this.c.height] = was; this.draw();
        if (each(k, c) === false) return;
      }
      requestAnimationFrame(next);
    };
    requestAnimationFrame(next);
  }
}
