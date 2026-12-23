// Keeping Patchbay current: a quiet look when it opens, a button when there is something newer, and the update itself.
import { S, api, attempt, btn, h, icon, modal, onNews, toast } from "./core.js";
import { drawNav } from "./nav.js";

let found = null, box = null, getting = false;
onNews("update", (m) => { const b = box?.querySelector(".getb"); if (b && getting) { b.querySelector(".l").textContent = `Downloading, ${Math.round(m.p * 100)}%`; b.style.setProperty("--p", m.p); } });

async function look() {
  const r = await api("update", { op: "check" });
  if (r.newest || r.ready) found = r;
  S.update = found?.old || found?.ready ? found : null;
  drawNav();
  return r;
}
/** When Patchbay opens. Being offline is no reason to bother anyone. */
export function startUpdates() {
  if (S.settings.updates) setTimeout(() => look().then(() => S.update && toast(`Patchbay ${found.newest} is out`, false, { label: "Update", run: openUpdate })).catch(() => {}), 2500);
}
export const lookNow = attempt(async () => {
  const r = await look();
  if (S.update) return openUpdate();
  if (!r.newest) throw new Error("Couldn't check for a new version. Check your internet connection and try again");
  toast(`Patchbay ${S.version} is the newest version`);
});

export function openUpdate() {
  if (box?.isConnected) return;
  const body = h("div", { class: "upd" });
  box = modal("Update Patchbay", body);
  const ready = () => body.replaceChildren(h("p", {}, S.native ? "The new version is in place. Restart Patchbay to start using it, or carry on and it will be there next time." : "The new version is in place. Close Patchbay and open it again to start using it."),
    ...(S.native ? [h("div", { class: "row" }, btn("Restart now", "refresh-cw", () => { box.close(); closing(true); }, "main"), btn("Later", null, () => box.close()))] : []));
  if (found.ready) return ready();
  const go = btn(getting ? "Downloading" : `Update to ${found.newest}`, "arrow-down-to-line", attempt(async () => {
    getting = go.disabled = true;
    try { await api("update", { op: "get" }); found.ready = true; if (box?.isConnected) ready(); else toast("The update is ready", false, { label: "Restart", run: openUpdate }); }
    finally { getting = false; const b = box?.querySelector(".getb"); if (b) { b.disabled = false; b.style.setProperty("--p", 0); b.querySelector(".l").textContent = `Update to ${found.newest}`; } }
  }), "main getb", { disabled: getting });
  body.append(h("p", {}, `Patchbay ${found.newest} is out. You have ${S.version}.`), h("p", { class: "dim small" }, "It downloads from GitHub, is checked, and takes this version's place. Your settings, library, presets and trackers stay as they are."),
    h("div", { class: "row wrap" }, go, btn("What's new", "external-link", () => open(found.news, "_blank", "noopener"), "ghost")));
}
