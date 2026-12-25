import { listen } from "@tauri-apps/api/event";
import { api } from "./api";
import { formatSize } from "./core";
import { h, icon } from "./dom";
import { live, tr } from "./i18n";
import { toast } from "./ui";

interface Row {
  el: HTMLElement;
  bar: HTMLElement;
  info: HTMLElement;
  button: HTMLButtonElement;
  started: number;
  running: boolean;
}

const rows = new Map<string, Row>();
const list = h("div", { class: "transfer-list" });
export const dock = h(
  "section",
  { class: "transfers", hidden: true },
  h(
    "header",
    {},
    h("b", {}, live("File transfers", "Truyền file")),
    h("button", { class: "flat", onclick: clearDone }, live("Clear finished", "Xoá mục đã xong")),
    h("button", { class: "flat", title: live("Hide", "Ẩn"), onclick: () => (dock.hidden = true) }, icon("close", 14)),
  ),
  list,
);

export const toggleDock = () => {
  if (dock.hidden && !rows.size) toast(tr("No file transfers yet.", "Chưa có lượt truyền file nào."));
  else dock.hidden = !dock.hidden;
};
export const activeTransfers = () => [...rows.values()].filter((r) => r.running).length;

function clearDone() {
  for (const [id, r] of rows) if (!r.running) (r.el.remove(), rows.delete(id));
  if (!rows.size) dock.hidden = true;
}

listen<{ id: string; done: number; total: number }>("transfer", ({ payload: p }) => {
  const r = rows.get(p.id);
  if (!r?.running) return;
  const seconds = (performance.now() - r.started) / 1000;
  r.bar.style.width = `${p.total ? Math.min(100, (p.done / p.total) * 100) : 0}%`;
  r.info.textContent = `${formatSize(p.done)} / ${formatSize(p.total)} · ${formatSize(p.done / seconds)}/s`;
});

/** Runs one transfer and shows its progress. True when everything arrived. */
async function run(label: string, up: boolean, start: (id: string) => Promise<void>) {
  const id = crypto.randomUUID();
  let cancelled = false;
  const bar = h("i");
  const info = h("span", { class: "muted" }, tr("Preparing…", "Đang chuẩn bị…"));
  const button = h("button", { class: "flat", title: tr("Cancel", "Huỷ"), onclick: () => ((cancelled = true), void api.cancelTransfer(id)) }, icon("close", 14));
  const name = h("span", { class: "transfer-name", title: label }, label);
  const el = h("div", { class: "transfer" }, icon(up ? "upload" : "download", 15), name, h("div", { class: "bar" }, bar), info, button);
  const row: Row = { el, bar, info, button, started: performance.now(), running: true };
  rows.set(id, row);
  list.prepend(el);
  dock.hidden = false;
  let ok = true;
  try {
    await start(id);
    bar.style.width = "100%";
    info.textContent = tr("Done", "Hoàn tất");
    el.classList.add("ok");
  } catch (e) {
    ok = false;
    info.textContent = info.title = String(e);
    el.classList.add("bad");
    if (!cancelled) toast(`${label}: ${e}`, "error");
  }
  row.running = false;
  button.onclick = () => (el.remove(), rows.delete(id), rows.size || (dock.hidden = true));
  button.title = tr("Remove from list", "Bỏ khỏi danh sách");
  // All went well: tidy up by itself. After an error, leave it for the user to read.
  setTimeout(() => {
    if ([...rows.values()].every((r) => r.el.classList.contains("ok"))) clearDone();
  }, 5000);
  return ok;
}

const describe = (paths: string[]) => {
  const first = paths[0].split("/").pop()!;
  return paths.length > 1 ? tr(`${first} and ${paths.length - 1} more`, `${first} và ${paths.length - 1} mục khác`) : first;
};

export const upload = (conn: string, locals: string[], dest: string) =>
  run(describe(locals), true, (id) => api.upload(conn, id, locals, dest));

export const download = (conn: string, remotes: string[], dest: string) =>
  run(describe(remotes), false, (id) => api.download(conn, id, remotes, dest));
