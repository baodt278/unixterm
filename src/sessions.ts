import { open, save } from "@tauri-apps/plugin-dialog";
import { api, type Hop, type Imported, type Session } from "./api";
import { h, icon } from "./dom";
import { live, tr } from "./i18n";
import { changed, onChange, store } from "./store";
import { askText, attempt, confirmBox, field, menu, modal, toast } from "./ui";

export const newSession = (part: Partial<Session> = {}): Session => ({
  id: crypto.randomUUID(),
  name: "",
  folder: "",
  kind: "ssh",
  host: "",
  port: 22,
  user: "",
  auth: "auto",
  keyPath: "",
  ...part,
});

export const label = (s: Session) => s.name || (s.user ? `${s.user}@${s.host}` : s.host);

/** Hiểu "user@host", "host:2222", "ssh -p 2222 user@host", "[::1]:22". */
export function parseTarget(text: string): Session | null {
  const words = text.trim().replace(/^(ssh|sftp):\/\//, "").split(/\s+/);
  const kind = words[0] === "sftp" ? "sftp" : "ssh";
  if (/^(ssh|sftp)$/.test(words[0])) words.shift();
  let port = 22;
  let user = "";
  let target = "";
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (/^-[pP]/.test(w)) port = Number(w.slice(2) || words[++i]);
    else if (w === "-l") user = words[++i] ?? "";
    else if (w.startsWith("-") || target) return null;
    else target = w;
  }
  const at = target.lastIndexOf("@");
  if (at >= 0) user = target.slice(0, at);
  let host = target.slice(at + 1).replace(/\/$/, "");
  const m = /^\[(.+)\](?::(\d+))?$/.exec(host) ?? /^([^:]+):(\d+)$/.exec(host);
  if (m) [host, port] = [m[1], m[2] ? Number(m[2]) : port];
  if (!host || !(port > 0 && port < 65536)) return null;
  return newSession({ kind, host, port, user });
}

/**
 * Đổi chuỗi máy trung gian thành các chặng. "a,b" nghĩa là qua a rồi tới b, như ProxyJump của ssh.
 * Tên trùng một phiên đã lưu thì dùng luôn cách đăng nhập của phiên đó.
 */
export function resolveJump(text = "", seen: string[] = []): Hop | null {
  let via: Hop | null = null;
  for (const hop of text.split(",").map((x) => x.trim()).filter(Boolean)) {
    if (seen.includes(hop)) throw tr(`Jump hosts loop back to "${hop}".`, `Máy trung gian lặp vòng về "${hop}".`);
    const saved = store.sessions.find((s) => s.name === hop);
    const s = saved ?? parseTarget(hop);
    if (!s) throw tr(`Unrecognised jump host "${hop}".`, `Không hiểu máy trung gian "${hop}".`);
    const { host, port, auth, keyPath } = s;
    const jump: Hop | null = via ?? resolveJump(saved?.jump, [...seen, hop]);
    via = { host, port, auth, keyPath, user: s.user || store.env.user, shell: false, cols: 0, rows: 0, jump };
  }
  return via;
}

export async function editSession(s: Session, isNew: boolean): Promise<Session | null> {
  let kind = s.kind;
  const kinds = (["ssh", "sftp"] as const).map((k) => {
    const b = h(
      "button",
      { type: "button", class: "kind", onclick: () => ((kind = k), paint()) },
      icon(k, 34),
      h("b", {}, k.toUpperCase()),
      h("small", {}, k === "ssh" ? tr("Terminal + file browser", "Terminal + duyệt file") : tr("File transfer only, two panes", "Chỉ truyền file, 2 khung")),
    );
    return { k, b };
  });
  const host = h("input", { value: s.host, required: true, placeholder: tr("192.168.1.10 or server.com", "192.168.1.10 hoặc server.com"), spellcheck: false, autofocus: true });
  host.setAttribute("autofocus", "");
  const port = h("input", { type: "number", min: "1", max: "65535", value: String(s.port), required: true, style: "width:90px;flex:none" });
  const user = h("input", { value: s.user, placeholder: tr("leave empty to be asked on connect", "để trống sẽ hỏi khi kết nối"), spellcheck: false });
  const name = h("input", { value: s.name, placeholder: tr("display name (optional)", "tên hiển thị (không bắt buộc)") });
  const folder = h("select", {}, h("option", { value: "" }, tr("(none)", "(không có)")), ...store.folders.map((f) => h("option", { value: f }, f)));
  folder.value = s.folder;
  const auth = h(
    "select",
    { onchange: () => paint() },
    h("option", { value: "auto" }, tr("Automatic (existing keys, then password)", "Tự động (khoá có sẵn, rồi mật khẩu)")),
    h("option", { value: "password" }, tr("Password", "Mật khẩu")),
    h("option", { value: "key" }, tr("Private key file (.pem, id_rsa, .ppk)", "File khoá riêng (.pem, id_rsa, .ppk)")),
  );
  auth.value = s.auth;
  const key = h("input", { value: s.keyPath, placeholder: "~/.ssh/id_ed25519", spellcheck: false });
  const browse = h(
    "button",
    {
      type: "button",
      onclick: async () => {
        const f = await open({ title: tr("Choose a key file", "Chọn file khoá"), defaultPath: `${store.env.home}/.ssh` });
        if (f) key.value = f;
      },
    },
    tr("Browse…", "Chọn…"),
  );
  const jump = h("input", { value: s.jump ?? "", placeholder: tr("optional: user@gateway:22 or a saved session's name", "không bắt buộc: user@gateway:22 hoặc tên phiên đã lưu"), spellcheck: false });
  jump.setAttribute("list", "jump-hosts");
  const jumps = h("datalist", { id: "jump-hosts" }, ...store.sessions.filter((x) => x.name && x.id !== s.id).map((x) => h("option", { value: x.name })));
  const keyRow = field(tr("Key file", "File khoá"), key, browse);
  const paint = () => {
    kinds.forEach(({ k, b }) => b.classList.toggle("on", k === kind));
    keyRow.hidden = auth.value !== "key";
    key.required = auth.value === "key";
  };
  paint();

  return modal<Session>({
    title: isNew ? tr("New session", "Phiên mới") : tr(`Edit session: ${label(s)}`, `Sửa phiên: ${label(s)}`),
    ok: isNew ? tr("Save and connect", "Lưu và kết nối") : tr("Save", "Lưu"),
    wide: true,
    body: [
      h("div", { class: "kinds" }, ...kinds.map((x) => x.b)),
      field(tr("Host *", "Máy chủ *"), host, h("span", { class: "muted" }, tr("Port", "Cổng")), port),
      field(tr("Username", "Tên đăng nhập"), user),
      field(tr("Authentication", "Xác thực"), auth),
      keyRow,
      field(tr("Jump host", "Máy trung gian"), jump, jumps),
      field(tr("Session name", "Tên phiên"), name),
      field(tr("Folder", "Thư mục"), folder),
    ],
    value: () => ({
      ...s,
      jump: jump.value.trim(),
      kind,
      host: host.value.trim(),
      port: Number(port.value),
      user: user.value.trim(),
      name: name.value.trim(),
      folder: folder.value,
      auth: auth.value as Session["auth"],
      keyPath: key.value.trim(),
    }),
  });
}

function addImported(found: Imported[], source: string, fallbackFolder = "") {
  const key = (s: { name: string; host: string; port: number; user: string }) => `${s.name}|${s.host}|${s.port}|${s.user}`;
  const have = new Set(store.sessions.map(key));
  const fresh = found.filter((f) => !have.has(key(f)));
  if (!fresh.length) return toast(tr(`No new sessions in ${source}.`, `Không có phiên nào mới trong ${source}.`));
  for (const { sftp, ...f } of fresh) {
    const folder = f.folder || fallbackFolder;
    if (folder && !store.folders.includes(folder)) store.folders.push(folder);
    store.sessions.push(newSession({ ...f, folder, kind: sftp ? "sftp" : "ssh", auth: f.keyPath ? "key" : "auto" }));
  }
  changed();
  toast(tr(`Imported ${fresh.length} session(s) from ${source}.`, `Đã nhập ${fresh.length} phiên từ ${source}.`));
}

export const importSessions = () =>
  attempt(async () => addImported(await api.importSshConfig(), "~/.ssh/config", "SSH config"));

const pickFile = (title: string, name: string, extensions: string[]) =>
  open({ title, defaultPath: store.env.downloads, filters: [{ name, extensions }] });

const importMobaxterm = () =>
  attempt(async () => {
    const path = await pickFile(tr("Choose the file exported from MobaXterm", "Chọn file xuất từ MobaXterm"), "MobaXterm", ["mxtsessions", "ini"]);
    if (path) addImported(await api.importMobaxterm(path), "MobaXterm");
  });

const exportBackup = () =>
  attempt(async () => {
    const path = await save({ title: tr("Export sessions", "Xuất phiên"), defaultPath: `${store.env.downloads}/unixterm-sessions.json` });
    if (!path) return;
    const { sessions, folders, macros } = store;
    await api.saveText(path, JSON.stringify({ unixterm: 1, sessions, folders, macros }, null, 2));
    toast(tr(`Exported ${sessions.length} session(s), without passwords.`, `Đã xuất ${sessions.length} phiên, không kèm mật khẩu.`));
  });

const importBackup = () =>
  attempt(async () => {
    const path = await pickFile(tr("Choose a UnixTerm export", "Chọn file đã xuất từ UnixTerm"), "UnixTerm", ["json"]);
    if (!path) return;
    let data: { unixterm?: number; sessions?: Session[]; folders?: string[]; macros?: typeof store.macros } = {};
    try {
      data = JSON.parse(await api.readText(path));
    } catch {
      /* báo chung ở dưới */
    }
    if (!data?.unixterm || !Array.isArray(data.sessions)) throw tr("This is not a UnixTerm export.", "Đây không phải file xuất từ UnixTerm.");
    const merge = <T extends { id: string }>(old: T[], more: T[] = []) => [...old, ...more.filter((x) => !old.some((y) => y.id === x.id))];
    const before = store.sessions.length;
    store.sessions = merge(store.sessions, data.sessions.filter((s) => s.id && s.host).map((s) => newSession(s)));
    store.macros = merge(store.macros, data.macros);
    store.folders = [...new Set([...store.folders, ...(data.folders ?? [])])];
    changed();
    toast(tr(`Added ${store.sessions.length - before} session(s).`, `Đã thêm ${store.sessions.length - before} phiên.`));
  });

export const importMenu = (e: MouseEvent) =>
  menu(e, [
    { label: tr("Import from ~/.ssh/config", "Nhập từ ~/.ssh/config"), icon: "import", run: importSessions },
    { label: tr("Import from MobaXterm…", "Nhập từ MobaXterm…"), icon: "import", run: importMobaxterm },
    "-",
    { label: tr("Restore from a UnixTerm export…", "Khôi phục từ file UnixTerm…"), icon: "upload", run: importBackup },
    { label: tr("Export all sessions…", "Xuất toàn bộ phiên…"), icon: "download", run: exportBackup },
  ], (e.target as Element).closest("button")!);

export function saveSession(s: Session) {
  const i = store.sessions.findIndex((x) => x.id === s.id);
  if (i >= 0) store.sessions[i] = s;
  else store.sessions.push(s);
  changed();
}

/** Cây phiên ở thanh bên. */
export function sessionTree(connect: (s: Session) => void) {
  const search = h("input", { type: "search", placeholder: live("Search sessions…", "Tìm phiên…"), oninput: () => draw() });
  const tree = h("div", { class: "tree" });
  let selected = "";

  const create = async (folder = "") => {
    const s = await editSession(newSession({ folder }), true);
    if (s) (saveSession(s), connect(s));
  };
  const addFolder = async () => {
    const name = await askText(tr("New session folder", "Tạo thư mục phiên"), tr("Folder name", "Tên thư mục"));
    if (!name) return;
    if (store.folders.includes(name)) return toast(tr("That folder already exists.", "Thư mục này đã có."), "error");
    store.folders.push(name);
    changed();
  };

  const sessionMenu = (e: MouseEvent, s: Session) => {
    menu(e, [
      { label: tr("Connect", "Kết nối"), icon: s.kind, key: "Enter", run: () => connect(s) },
      s.kind === "ssh"
        ? { label: tr("Open two-pane SFTP", "Mở SFTP hai khung"), icon: "sftp", run: () => connect({ ...s, kind: "sftp" }) }
        : { label: tr("Open SSH terminal", "Mở terminal SSH"), icon: "ssh", run: () => connect({ ...s, kind: "ssh" }) },
      "-",
      {
        label: tr("Edit session…", "Sửa phiên…"),
        run: async () => {
          const edited = await editSession(s, false);
          if (edited) saveSession(edited);
        },
      },
      { label: tr("Duplicate", "Nhân bản"), run: () => saveSession({ ...s, id: crypto.randomUUID(), name: `${label(s)} ${tr("(copy)", "(bản sao)")}`, lastUsed: undefined }) },
      {
        label: tr("Forget saved password", "Quên mật khẩu đã lưu"),
        run: () => attempt(() => api.forgetPassword(s)).then((ok) => ok && toast(tr("Password removed from the keyring.", "Đã xoá mật khẩu khỏi Keyring."))),
      },
      "-",
      {
        label: tr("Delete session", "Xoá phiên"),
        icon: "trash",
        danger: true,
        run: async () => {
          if (!(await confirmBox(tr("Delete session?", "Xoá phiên?"), tr(`Remove "${label(s)}" from the list.`, `Xoá "${label(s)}" khỏi danh sách.`), tr("Delete", "Xoá"), true))) return;
          store.sessions = store.sessions.filter((x) => x.id !== s.id);
          changed();
        },
      },
    ]);
  };

  const folderMenu = (e: MouseEvent, f: string) =>
    menu(e, [
      { label: tr("New session in this folder", "Phiên mới trong thư mục này"), icon: "add", run: () => create(f) },
      {
        label: tr("Rename folder", "Đổi tên thư mục"),
        run: async () => {
          const name = await askText(tr("Rename folder", "Đổi tên thư mục"), tr("New name", "Tên mới"), f);
          if (!name || name === f) return;
          if (store.folders.includes(name)) return toast(tr("That folder already exists.", "Thư mục này đã có."), "error");
          store.folders = store.folders.map((x) => (x === f ? name : x));
          store.settings.collapsed = store.settings.collapsed.map((x) => (x === f ? name : x));
          store.sessions.forEach((s) => s.folder === f && (s.folder = name));
          changed();
        },
      },
      {
        label: tr("Delete folder", "Xoá thư mục"),
        icon: "trash",
        danger: true,
        run: async () => {
          const n = store.sessions.filter((s) => s.folder === f).length;
          const text = n ? tr(`${n} session(s) inside will be moved out, not deleted.`, `${n} phiên bên trong sẽ được đưa ra ngoài, không bị xoá.`) : tr("The folder is empty.", "Thư mục đang trống.");
          if (!(await confirmBox(tr(`Delete folder "${f}"?`, `Xoá thư mục "${f}"?`), text, tr("Delete", "Xoá"), true))) return;
          store.folders = store.folders.filter((x) => x !== f);
          store.settings.collapsed = store.settings.collapsed.filter((x) => x !== f);
          store.sessions.forEach((s) => s.folder === f && (s.folder = ""));
          changed();
        },
      },
    ]);

  const item = (s: Session, deep: boolean) =>
    h(
      "div",
      {
        class: `node${deep ? " deep" : ""}${s.id === selected ? " selected" : ""}`,
        title: `${s.user ? `${s.user}@` : ""}${s.host}:${s.port}\n${tr("Double-click to connect", "Nhấp đúp để kết nối")}`,
        onmousedown: (e: Event) => {
          // Không vẽ lại cây ở đây: thay phần tử giữa hai lần nhấn làm mất sự kiện nhấp đúp.
          selected = s.id;
          tree.querySelector(".selected")?.classList.remove("selected");
          (e.currentTarget as Element).classList.add("selected");
        },
        ondblclick: () => connect(s),
        oncontextmenu: (e: MouseEvent) => (e.stopPropagation(), sessionMenu(e, s)),
      },
      icon(s.kind, 18),
      h("span", {}, label(s)),
      // Phiên không đặt tên thì nhãn đã là địa chỉ, khỏi lặp lại.
      s.name && h("small", { class: "address" }, s.port === 22 ? s.host : `${s.host}:${s.port}`),
    );

  const toggle = (f: string) => {
    // Đang tìm thì thư mục luôn mở; bấm vào không đổi trạng thái đã lưu.
    if (search.value.trim()) return;
    const old = store.settings.collapsed;
    store.settings.collapsed = old.includes(f) ? old.filter((x) => x !== f) : [...old, f];
    changed();
  };

  function draw() {
    const q = search.value.trim().toLowerCase();
    const shown = store.sessions
      .filter((s) => !q || `${s.name} ${s.user}@${s.host}:${s.port} ${s.folder}`.toLowerCase().includes(q))
      .sort((a, b) => label(a).localeCompare(label(b), "vi", { numeric: true }));
    const nodes: Node[] = [];
    for (const f of [...store.folders].sort((a, b) => a.localeCompare(b, "vi"))) {
      const inside = shown.filter((s) => s.folder === f);
      if (q && !inside.length) continue;
      const open = !!q || !store.settings.collapsed.includes(f);
      nodes.push(
        h(
          "div",
          {
            class: `node folder${open ? " open" : ""}`,
            onclick: () => toggle(f),
            oncontextmenu: (e: MouseEvent) => (e.stopPropagation(), folderMenu(e, f)),
          },
          icon("chevron", 12),
          icon("folder", 18),
          h("span", {}, f),
          h("small", { class: "muted" }, String(inside.length)),
        ),
      );
      if (open) nodes.push(...inside.map((s) => item(s, true)));
    }
    nodes.push(...shown.filter((s) => !store.folders.includes(s.folder)).map((s) => item(s, false)));
    if (!nodes.length)
      nodes.push(h("p", { class: "empty" }, q ? tr("No matching sessions.", "Không tìm thấy phiên nào.") : tr("No sessions yet. Click “New session” to add your first server.", "Chưa có phiên nào. Bấm “Phiên mới” để thêm server đầu tiên.")));
    tree.replaceChildren(...nodes);
  }

  tree.tabIndex = 0;
  tree.addEventListener("keydown", (e) => {
    const s = store.sessions.find((x) => x.id === selected);
    if (e.key === "Enter" && s) connect(s);
  });
  tree.addEventListener("contextmenu", (e) =>
    menu(e, [
      { label: tr("New session", "Phiên mới"), icon: "add", run: () => create() },
      { label: tr("New folder", "Tạo thư mục"), icon: "newFolder", run: addFolder },
      { label: tr("Import from ~/.ssh/config", "Nhập từ ~/.ssh/config"), icon: "import", run: importSessions },
    ]),
  );
  onChange(draw);
  draw();

  const el = h(
    "div",
    { class: "sessions" },
    h("div", { class: "pane-tools" }, search, h("button", { class: "flat", title: live("New session folder", "Tạo thư mục phiên"), onclick: addFolder }, icon("newFolder", 17))),
    tree,
  );
  return { el, create };
}
