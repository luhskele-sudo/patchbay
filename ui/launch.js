// The launch screen: the logo's cable is plugged in, the name appears, and the page takes over by itself.
import { api, h } from "./core.js";
import { move } from "./motion.js";

const STAY = 1150;                                         // milliseconds until the page takes over
let leave = null;
/** Put the launch screen away at once, because something else needs the window. */
export const endLaunch = () => leave?.(true);

const LOGO = `<svg viewBox="0 0 64 64" aria-hidden="true"><defs><linearGradient id="lga" x2="0" y2="1"><stop stop-color="#3a3e48"/><stop offset="1" stop-color="#17181c"/></linearGradient><linearGradient id="lgb" x2="1" y2="1"><stop stop-color="#7fe3f2"/><stop offset=".5" stop-color="#7db6ff"/><stop offset="1" stop-color="#b9a0ff"/></linearGradient></defs>
<rect width="64" height="64" rx="15" fill="url(#lga)"/><rect x=".75" y=".75" width="62.5" height="62.5" rx="14.3" fill="none" stroke="#fff" stroke-opacity=".16" stroke-width="1.5"/><circle cx="46" cy="19" r="4.5" fill="#0c0d10"/><circle cx="18" cy="45" r="4.5" fill="#0c0d10"/>
<path d="M18 20C18 46 46 18 46 44" pathLength="1" fill="none" stroke="url(#lgb)" stroke-width="6.5" stroke-linecap="round"/><circle cx="18" cy="19" r="6.5" fill="#d8f6fb"/><circle class="end" cx="46" cy="45" r="6.5" fill="#dccfff"/></svg>`;

/** Show it. The promise is kept once it has gone. Any click or key ends it early. */
export function launch() {
  if (leave) return Promise.resolve();
  let done;
  const gone = new Promise((ok) => { done = ok; }), app = [...document.querySelectorAll(".rail,main,.tray,.edge")], logo = h("i"), el = h("section", { class: "launch", "aria-label": "Patchbay" }, logo, h("b", {}, "Patchbay"));
  logo.innerHTML = LOGO;
  const early = (e) => { if (e.type === "keydown") { e.preventDefault(); e.stopImmediatePropagation(); } close(); };
  function close(now = false) {
    if (!leave) return;
    leave = null; clearTimeout(wait);
    removeEventListener("keydown", early, true);
    app.forEach((e) => { e.inert = false; });
    el.inert = true;
    // the name goes first and the page comes after it, so they never lie on top of each other
    const next = () => { el.remove(); document.body.classList.remove("launching"); document.body.classList.add("boot"); setTimeout(() => document.body.classList.remove("boot"), 1700); done(); };
    const a = now === true ? null : move(el, [{ opacity: 1 }, { opacity: 0 }], { duration: 200, fill: "forwards" });
    a ? (a.onfinish = next) : next();
  }
  leave = close;
  app.forEach((e) => { e.inert = true; });
  document.body.classList.add("launching"); document.body.append(el);
  addEventListener("keydown", early, true); el.addEventListener("pointerdown", early);
  let wait = setTimeout(close, 4000);                       // counted from the first picture, since the window may still be hidden
  requestAnimationFrame(() => { if (leave === close) { clearTimeout(wait); wait = setTimeout(close, STAY); } });
  api("greeted").catch(() => {});
  return gone;
}
