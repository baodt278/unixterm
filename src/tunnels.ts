import { api, type Tunnel } from "./api";
import { h, icon } from "./dom";
import { tr } from "./i18n";
import { changed, store } from "./store";
import type { Tab } from "./tabs";
import { attempt, field, modal, toast } from "./ui";

/** "8080" hoặc "0.0.0.0:8080" hoặc "[::1]:8080". */
function parseAddress(text: string, fallbackHost: string): [string, number] | null {
  const m = /^(?:(?:\[(.+)\]|([^:\s]+)):)?(\d{1,5})$/.exec(text.trim());
  const port = Number(m?.[3]);
  return m && port > 0 && port < 65536 ? [m[1] ?? m[2] ?? fallbackHost, port] : null;
}

const kindName = (k: Tunnel["kind"]) =>
  ({ local: tr("Local (-L)", "Local (-L)"), remote: tr("Remote (-R)", "Remote (-R)"), socks: "SOCKS5 (-D)" })[k];

function describe(t: Tunnel) {
  const listen = `${t.listenHost}:${t.listenPort}`;
  if (t.kind === "socks") return tr(`${listen} on this computer → anywhere via the server`, `${listen} trên máy này → đi đâu cũng qua server`);
  const target = `${t.targetHost}:${t.targetPort}`;
  return t.kind === "local"
    ? tr(`${listen} on this computer → ${target} from the server`, `${listen} trên máy này → ${target} nhìn từ server`)
    : tr(`${listen} on the server → ${target} from this computer`, `${listen} trên server → ${target} nhìn từ máy này`);
}

/** Bật các tunnel đã đánh dấu, gọi khi vừa kết nối xong. */
export async function startTunnels(conn: string, tunnels: Tunnel[] = []) {
  for (const t of tunnels.filter((x) => x.enabled))
    await api.tunnelStart(conn, t).catch((e) => toast(`Tunnel: ${e}`, "error"));
}

export async function openTunnels(tab: Tab) {
  const conn = () => (tab.state === "open" ? tab.conn : null);
  const list = h("div", { class: "tunnel-list" });

  const save = (tunnels: Tunnel[]) => {
    tab.session.tunnels = tunnels;
    const saved = store.sessions.find((s) => s.id === tab.session.id);
    if (saved) {
      saved.tunnels = tunnels;
      changed();
    }
    return draw();
  };

  const draw = async () => {
    const tunnels = tab.session.tunnels ?? [];
    const c = conn();
    const running = new Set(c ? await api.tunnelList(c) : []);
    list.replaceChildren(
      ...tunnels.map((t) =>
        h(
          "div",
          { class: "tunnel" },
          h("input", {
            type: "checkbox",
            checked: t.enabled,
            title: tr("On; also starts when this session connects", "Bật; tự chạy mỗi khi phiên kết nối"),
            onchange: async () => {
              const on = !t.enabled;
              if (c && !(await attempt(() => (on ? api.tunnelStart(c, t) : api.tunnelStop(c, t.id))))) return void draw();
              void save(tunnels.map((x) => (x.id === t.id ? { ...x, enabled: on } : x)));
            },
          }),
          h("i", { class: `dot ${running.has(t.id) ? "open" : ""}` }),
          h("span", {}, h("b", {}, kindName(t.kind)), h("small", { class: "muted" }, describe(t))),
          h(
            "button",
            {
              type: "button",
              class: "flat",
              title: tr("Delete", "Xoá"),
              onclick: async () => {
                if (c && running.has(t.id)) await attempt(() => api.tunnelStop(c, t.id));
                void save(tunnels.filter((x) => x.id !== t.id));
              },
            },
            icon("trash", 16),
          ),
        ),
      ),
      ...(tunnels.length ? [] : [h("p", { class: "empty" }, tr("No tunnels yet.", "Chưa có tunnel nào."))]),
    );
  };

  const kind = h(
    "select",
    { onchange: () => paint() },
    h("option", { value: "local" }, tr("Local (-L): reach a service behind the server", "Local (-L): vào dịch vụ phía sau server")),
    h("option", { value: "remote" }, tr("Remote (-R): let the server reach this computer", "Remote (-R): cho server vào máy này")),
    h("option", { value: "socks" }, tr("SOCKS5 (-D): browse through the server", "SOCKS5 (-D): lướt web qua server")),
  );
  const listen = h("input", { placeholder: "8080", spellcheck: false });
  const target = h("input", { placeholder: "localhost:5432", spellcheck: false });
  const targetRow = field(tr("Target", "Đích đến"), target);
  const paint = () => (targetRow.hidden = kind.value === "socks");
  const add = async () => {
    const from = parseAddress(listen.value, "127.0.0.1");
    const to = kind.value === "socks" ? (["", 0] as [string, number]) : parseAddress(target.value, "localhost");
    if (!from) return toast(tr("Enter the port to listen on, for example 8080.", "Hãy nhập cổng cần mở, ví dụ 8080."), "error");
    if (!to) return toast(tr("Enter the target as host:port.", "Hãy nhập đích đến dạng máy:cổng."), "error");
    const t: Tunnel = {
      id: crypto.randomUUID(),
      kind: kind.value as Tunnel["kind"],
      listenHost: from[0],
      listenPort: from[1],
      targetHost: to[0],
      targetPort: to[1],
      enabled: true,
    };
    const c = conn();
    if (c && !(await attempt(() => api.tunnelStart(c, t)))) return;
    listen.value = target.value = "";
    await save([...(tab.session.tunnels ?? []), t]);
  };
  // Enter trong form là thêm tunnel, không phải đóng hộp thoại.
  for (const i of [listen, target])
    i.addEventListener("keydown", (e) => {
      if (e.key === "Enter") (e.preventDefault(), void add());
    });

  await draw();
  await modal({
    title: tr("Tunnels (port forwarding)", "Tunnel (chuyển tiếp cổng)"),
    ok: tr("Close", "Đóng"),
    cancel: false,
    wide: true,
    body: [
      list,
      h("hr"),
      field(tr("Type", "Loại"), kind),
      field(tr("Listen on port", "Mở cổng"), listen),
      targetRow,
      h("button", { type: "button", onclick: () => void add() }, tr("Add tunnel", "Thêm tunnel")),
    ],
    value: () => true,
  });
}
