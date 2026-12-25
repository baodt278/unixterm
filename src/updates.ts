import { openUrl } from "@tauri-apps/plugin-opener";
import { api, type Update } from "./api";
import { formatSize, isUpdateCheckDue } from "./core";
import { h, icon } from "./dom";
import { live, tr } from "./i18n";
import { changed, flush, store } from "./store";
import { toast } from "./ui";

/** Tells about a new version, below the tabs. Nothing is ever installed without a click. */
export const updateBar = h("div", { class: "update-bar", hidden: true });

export async function checkUpdates(manual: boolean) {
  if (!manual && !(store.settings.autoUpdate && isUpdateCheckDue(store.settings.lastUpdateCheck, Date.now()))) return;
  try {
    const found = await api.updateCheck();
    store.settings.lastUpdateCheck = Date.now();
    changed();
    if (found) show(found);
    else if (manual) toast(tr(`UnixTerm ${store.env.version} is the latest version.`, `UnixTerm ${store.env.version} là bản mới nhất.`));
  } catch (e) {
    // No network during a silent check is fine, the next start tries again.
    if (manual) toast(String(e), "error");
  }
}

function show(u: Update) {
  const text = h("b", {}, live(`UnixTerm ${u.version} is available`, `Đã có UnixTerm ${u.version}`));
  const go = h("button", {}, live(`Update (${formatSize(u.size)})`, `Cập nhật (${formatSize(u.size)})`));
  go.onclick = async () => {
    go.disabled = true;
    go.textContent = tr("Downloading and installing…", "Đang tải và cài…");
    try {
      await api.updateApply();
      const restart = h("button", { onclick: async () => (await flush(), api.relaunch()) }, live("Restart UnixTerm", "Mở lại UnixTerm"));
      updateBar.replaceChildren(h("b", {}, live(`UnixTerm ${u.version} is installed. Restarting closes open sessions.`, `Đã cài UnixTerm ${u.version}. Mở lại sẽ ngắt các phiên đang mở.`)), h("span", { class: "grow" }), restart, later);
    } catch (e) {
      toast(String(e), "error");
      show(u);
    }
  };
  const later = h("button", { class: "flat", title: live("Later", "Để sau"), onclick: () => (updateBar.hidden = true) }, icon("close", 14));
  const notes = h("button", { onclick: () => void openUrl(u.page) }, live("What's new", "Có gì mới"));
  updateBar.replaceChildren(text, h("span", { class: "grow" }), notes, go, later);
  updateBar.hidden = false;
}
