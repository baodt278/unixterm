import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import "@xterm/xterm/css/xterm.css";
import { api, type Session } from "./api";
import { appearanceFields, applyAppearance } from "./appearance";
import { h, icon, type IconName } from "./dom";
import { live, tr, type Text } from "./i18n";
import { macroList } from "./macros";
import { answerPrompts } from "./prompts";
import { FONT_SAMPLE } from "./sample";
import { importMenu, importSessions, label, newSession, editSession, parseTarget, saveSession, sessionTree } from "./sessions";
import { changed, flush, loadStore, onChange, store } from "./store";
import "./style.css";
import "./looks.css";
import { fontFamily, routeEvents, SftpTab, SshTab, type Tab } from "./tabs";
import { activeTransfers, dock, toggleDock } from "./transfers";
import { openTunnels } from "./tunnels";
import { checkUpdates, updateBar } from "./updates";
import { check, confirmBox, field, menu, modal, toast } from "./ui";

const tabs: Tab[] = [];
let active: Tab | null = null;
/** MultiExec: type in one session, several receive it. */
let multi = false;
let sideView: "sessions" | "sftp" | "macros" = "sessions";

async function start() {
  await loadStore();
  applyAppearance();
  answerPrompts();
  routeEvents(() => tabs);

  const tree = sessionTree(connect);

  // ---- Toolbar ----
  const big = (name: IconName, text: Text, title: Text, run: (e: MouseEvent) => void) =>
    h("button", { class: "big", title, onclick: run }, icon(name, 26), h("span", {}, text));
  const drag = (tag: "span" | "div", cls: string) => h(tag, { class: cls, "data-drag": "" });
  const multiButton = big("multi", "MultiExec", live("Type once, run in several sessions (Ctrl+Shift+M)", "Gõ một nơi, nhiều phiên cùng nhận (Ctrl+Shift+M)"), toggleMulti);
  const toolbar = h(
    "nav",
    { class: "toolbar", "data-drag": "" },
    big("add", live("New session", "Phiên mới"), live("Create an SSH or SFTP session (Ctrl+Shift+N)", "Tạo phiên SSH hoặc SFTP (Ctrl+Shift+N)"), () => void tree.create()),
    big("import", live("Import", "Nhập/xuất"), live("Import or export sessions", "Nhập hoặc xuất phiên"), importMenu),
    h("i", { class: "sep" }),
    big("sidebar", live("Sidebar", "Thanh bên"), live("Show/hide the sidebar (Ctrl+Shift+B)", "Ẩn/hiện thanh bên (Ctrl+Shift+B)"), toggleSidebar),
    big("transfer", live("Transfers", "Truyền file"), live("Show/hide file transfers", "Ẩn/hiện danh sách truyền file"), toggleDock),
    multiButton,
    big("tunnel", live("Tunnels", "Tunnel"), live("Port forwarding for this session", "Chuyển tiếp cổng qua phiên này"), () =>
      active ? void openTunnels(active) : toast(tr("Open a session first.", "Hãy mở một phiên trước.")),
    ),
    h("i", { class: "sep" }),
    big("settings", live("Settings", "Cài đặt"), live("Look, terminal, editor and updates", "Giao diện, terminal, trình soạn thảo, cập nhật"), () => void openSettings()),
    big("help", live("Help", "Trợ giúp"), live("Shortcuts and tips", "Phím tắt và mẹo"), () => void openHelp()),
    drag("span", "grow"),
    windowButtons(),
  );

  // ---- Quick connect and tabs ----
  const quick = h("input", { placeholder: live("Quick connect: user@host:22", "Kết nối nhanh: user@host:22"), spellcheck: false, "aria-label": live("Quick connect", "Kết nối nhanh") });
  quick.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" || !quick.value.trim()) return;
    const saved = store.sessions.find((s) => s.name && s.name === quick.value.trim());
    const target = saved ?? parseTarget(quick.value);
    if (!target) return toast(tr("Unrecognised address. Example: root@192.168.1.10:22", "Không hiểu địa chỉ. Ví dụ: root@192.168.1.10:22"), "error");
    quick.value = "";
    connect(target);
  });
  const strip = h("div", { class: "tabs", role: "tablist" });
  strip.addEventListener("wheel", (e) => (strip.scrollLeft += e.deltaY || e.deltaX), { passive: true });

  // ---- Sidebar ----
  const railButton = (view: typeof sideView, text: Text, name: IconName) =>
    h("button", { onclick: () => ((sideView = view), paint()) }, h("span", {}, text), icon(name, 16));
  const rail = { sessions: railButton("sessions", live("Sessions", "Phiên"), "ssh"), sftp: railButton("sftp", "SFTP", "sftp"), macros: railButton("macros", live("Macros", "Lệnh mẫu"), "macro") };
  const macros = macroList((m) =>
    active instanceof SshTab ? active.run(m.text, m.enter) : toast(tr("Open an SSH session first.", "Hãy mở một phiên SSH trước.")),
  );
  const sideBody = h("div", { class: "side-body" });
  const sidebar = h("aside", {}, h("div", { class: "rail" }, rail.sessions, rail.sftp, rail.macros), sideBody);
  const splitter = h("div", { class: "splitter" });
  splitter.addEventListener("pointerdown", (e) => {
    splitter.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      store.settings.sidebarWidth = Math.max(200, Math.min(innerWidth * 0.6, ev.clientX));
      sidebar.style.width = `${store.settings.sidebarWidth}px`;
    };
    splitter.addEventListener("pointermove", move);
    splitter.addEventListener("lostpointercapture", () => (splitter.removeEventListener("pointermove", move), changed()), { once: true });
  });

  // ---- Home ----
  const recent = h("div", { class: "cards" });
  const home = h(
    "div",
    { class: "page home" },
    h("div", { class: "brand" }, icon("ssh", 64), h("h1", {}, "UnixTerm"), h("p", { class: "muted" }, live("SSH and SFTP for Ubuntu", "SSH và SFTP cho Ubuntu"))),
    h(
      "div",
      { class: "home-actions" },
      h("button", { class: "primary large", onclick: () => tree.create() }, live("New session", "Phiên mới")),
      h("button", { class: "large", onclick: importSessions }, live("Import from ~/.ssh/config", "Nhập từ ~/.ssh/config")),
    ),
    recent,
  );
  const pages = h("main", {}, home);
  const multiCount = h("b", {});
  const includeAll = (on: boolean) => (sshTabs().forEach((t) => t.setIncluded(on)), paint(), active?.focus());
  const multiBar = h(
    "div",
    { class: "multi-bar", hidden: true },
    icon("multi", 18),
    multiCount,
    h("span", { class: "grow" }),
    h("button", { onclick: () => includeAll(true) }, live("Select all", "Chọn tất cả")),
    h("button", { onclick: () => includeAll(false) }, live("Select none", "Bỏ chọn tất cả")),
    h("button", { onclick: toggleMulti }, live("Exit MultiExec", "Thoát MultiExec")),
  );
  document.body.append(
    toolbar,
    h("div", { class: "bar-row" }, quick, strip, drag("div", "tail")),
    h("div", { class: "work" }, sidebar, splitter, h("div", { class: "center" }, updateBar, multiBar, pages, dock)),
  );

  // ---- Redraw ----
  function paintRecent() {
    const list = store.sessions
      .filter((s) => s.lastUsed)
      .sort((a, b) => b.lastUsed! - a.lastUsed!)
      .slice(0, 9);
    recent.replaceChildren(
      ...(list.length ? [h("h2", {}, tr("Recent sessions", "Phiên gần đây"))] : []),
      ...list.map((s) =>
        h(
          "button",
          { class: "card", onclick: () => connect(s) },
          icon(s.kind, 28),
          h("span", {}, h("b", {}, label(s)), h("small", { class: "muted" }, `${s.user ? `${s.user}@` : ""}${s.host}`)),
        ),
      ),
    );
  }

  function paint() {
    const homeTab = h("button", { class: `tab home-tab${active ? "" : " on"}`, title: tr("Home", "Trang chủ"), onclick: () => activate(null) }, icon("home", 17));
    strip.replaceChildren(
      homeTab,
      ...tabs.map((t, i) =>
        h(
          "div",
          {
            class: `tab${t === active ? " on" : ""}`,
            role: "tab",
            title: `${t.session.user}@${t.session.host}:${t.session.port}`,
            onmousedown: (e: MouseEvent) => {
              if (e.button === 0) activate(t);
              if (e.button === 1) (e.preventDefault(), void close(t));
            },
            oncontextmenu: (e: MouseEvent) => tabMenu(e, t),
          },
          icon(t.session.kind, 16),
          h("i", { class: `dot ${t.state}` }),
          h("span", {}, `${i + 1}. ${label(t.session)}`),
          h("button", { class: "flat", title: tr("Close tab", "Đóng tab"), onmousedown: (e: Event) => e.stopPropagation(), onclick: () => close(t) }, icon("close", 12)),
        ),
      ),
      h("button", { class: "tab plus", title: tr("New session", "Phiên mới"), onclick: () => tree.create() }, "+"),
    );
    strip.querySelector(".on")?.scrollIntoView({ block: "nearest", inline: "nearest" });

    const view = sideView === "sftp" && !active?.side ? "sessions" : sideView;
    rail.sessions.classList.toggle("on", view === "sessions");
    rail.sftp.classList.toggle("on", view === "sftp");
    rail.macros.classList.toggle("on", view === "macros");
    rail.sftp.disabled = !active?.side;
    const content = view === "sftp" ? active!.side! : view === "macros" ? macros : tree.el;
    if (sideBody.firstChild !== content) sideBody.replaceChildren(content);
    sidebar.hidden = splitter.hidden = !store.settings.sidebar;
    sidebar.style.width = `${store.settings.sidebarWidth}px`;
    paintMulti();
    document.title = active ? `${label(active.session)} – UnixTerm` : "UnixTerm";
    void getCurrentWindow().setTitle(document.title);
  }

  const sshTabs = () => tabs.filter((t): t is SshTab => t instanceof SshTab);

  function paintMulti() {
    const ssh = sshTabs();
    ssh.forEach((t) => t.paintHead(`${tabs.indexOf(t) + 1}. ${label(t.session)}`, t === active));
    const n = ssh.filter((t) => t.receiving).length;
    multiCount.textContent =
      active instanceof SshTab && !active.receiving
        ? tr("This session is not selected: typing stays here only", "Phiên này không được chọn: chỉ gõ vào riêng nó")
        : tr(`Typing goes to ${n} session(s)`, `Đang gõ vào ${n} phiên cùng lúc`);
    multiButton.classList.toggle("on", multi);
  }

  /** Normally only the chosen tab shows. MultiExec lays out every SSH session in a grid. */
  function layout() {
    const ssh = sshTabs();
    if (!ssh.length) multi = false;
    const grid = multi && active instanceof SshTab;
    home.hidden = !!active;
    tabs.forEach((x) => {
      x.el.hidden = grid ? !(x instanceof SshTab) : x !== active;
      x.el.style.gridColumn = "";
    });
    const cols = Math.ceil(Math.sqrt(ssh.length));
    pages.classList.toggle("multi", grid);
    pages.style.setProperty("--cols", String(cols));
    // When the last row is not full, stretch its last cell to fill it.
    if (grid) ssh[ssh.length - 1].el.style.gridColumn = `span ${cols - ((ssh.length - 1) % cols)}`;
    multiBar.hidden = !grid;
  }

  function toggleMulti() {
    const ssh = sshTabs();
    if (!multi && !ssh.length) return toast(tr("Open the SSH sessions you want to type into first.", "Hãy mở các phiên SSH cần gõ cùng lúc trước."));
    multi = !multi;
    activate(multi && !(active instanceof SshTab) ? ssh[0] : active);
  }

  function activate(t: Tab | null) {
    active = t;
    layout();
    if (t?.side && sideView !== "macros") sideView = "sftp";
    paint();
    // Take the focus only after the mouse button is up, or the click takes it back.
    setTimeout(() => active === t && t?.focus());
  }

  function connect(s: Session) {
    const t = s.kind === "ssh" ? new SshTab({ ...s }) : new SftpTab({ ...s });
    t.onState = paint;
    t.onClose = () => void close(t);
    if (t instanceof SshTab) {
      t.onInclude = paint;
      t.peers = () => (multi && t.receiving ? sshTabs().filter((x) => x !== t && x.receiving) : []);
      t.el.addEventListener("mousedown", () => active !== t && activate(t), true);
    }
    tabs.push(t);
    sideView = "sessions";
    pages.append(t.el);
    activate(t);
    void t.connect();
  }

  async function close(t: Tab) {
    if (t.state === "open" && t instanceof SshTab) {
      if (!(await confirmBox(tr("Close session?", "Đóng phiên?"), tr(`Disconnect "${label(t.session)}"?`, `Ngắt kết nối "${label(t.session)}"?`), tr("Close", "Đóng")))) return;
    }
    const i = tabs.indexOf(t);
    if (i < 0) return;
    tabs.splice(i, 1);
    t.dispose();
    if (active === t) activate(tabs[i] ?? tabs[i - 1] ?? null);
    else (layout(), paint());
  }

  function tabMenu(e: MouseEvent, t: Tab) {
    const saved = store.sessions.some((s) => s.id === t.session.id);
    menu(e, [
      { label: tr("Duplicate tab", "Mở thêm tab giống vậy"), run: () => connect(t.session) },
      { label: tr("Open two-pane SFTP", "Mở SFTP hai khung"), icon: "sftp", run: () => connect({ ...t.session, kind: "sftp" }) },
      { label: tr("Reconnect", "Kết nối lại"), icon: "refresh", disabled: t.state !== "closed", run: () => t.connect() },
      {
        label: tr("Save this session…", "Lưu phiên này…"),
        disabled: saved,
        run: async () => {
          const s = await editSession(newSession(t.session), false);
          if (s) (saveSession(s), (t.session = s), paint());
        },
      },
      "-",
      { label: tr("Close tab", "Đóng tab"), icon: "close", key: "Ctrl+Shift+W", run: () => close(t) },
    ]);
  }

  function toggleSidebar() {
    store.settings.sidebar = !store.settings.sidebar;
    changed();
  }

  onChange(() => {
    applyAppearance();
    tabs.forEach((t) => {
      t.pane.arrange();
      if (t instanceof SshTab || t instanceof SftpTab) t.applySettings();
    });
    paintRecent();
    paint();
  });
  // "Follow system" follows the system while the app is running.
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => store.settings.theme === "auto" && changed());
  paintRecent();
  paint();

  // ---- Shortcuts everywhere (caught before the terminal gets them) ----
  addEventListener(
    "keydown",
    (e) => {
      if (e.key === "F11") {
        e.preventDefault();
        e.stopPropagation();
        return void toggleFullscreen();
      }
      if (!e.ctrlKey || document.querySelector("dialog[open]")) return;
      const step = (n: number) => {
        const all = [null, ...tabs];
        activate(all[(all.indexOf(active) + n + all.length) % all.length]);
      };
      const actions: Record<string, () => void> = {
        "Shift+KeyN": () => void tree.create(),
        "Shift+KeyW": () => active && void close(active),
        "Shift+KeyB": toggleSidebar,
        "Shift+KeyM": toggleMulti,
        Tab: () => step(1),
        "Shift+Tab": () => step(-1),
        PageDown: () => step(1),
        PageUp: () => step(-1),
      };
      const run = actions[`${e.shiftKey ? "Shift+" : ""}${e.code}`];
      if (!run) return;
      e.preventDefault();
      e.stopPropagation();
      run();
    },
    true,
  );
  addEventListener("contextmenu", (e) => {
    if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
  });

  setTimeout(() => void checkUpdates(false), 3000);

  // ---- Files dropped from the file manager ----
  void getCurrentWebview().onDragDropEvent(({ payload }) => {
    const on = payload.type === "enter" || payload.type === "over";
    document.body.classList.toggle("dropping", on && active?.state === "open");
    if (payload.type !== "drop") return;
    if (active?.state === "open") void active.uploadPaths(payload.paths);
    else toast(tr("Open a connected session first, then drop files.", "Hãy mở một phiên đang kết nối rồi thả file vào."), "error");
  });

  void getCurrentWindow().onCloseRequested(async (e) => {
    const n = tabs.filter((t) => t.state === "open").length;
    const files = activeTransfers();
    if (n || files) {
      const text = tr(
        `${n} open session(s)${files ? `, ${files} unfinished transfer(s)` : ""}. Quitting ends them all.`,
        `${n} phiên đang mở${files ? `, ${files} lượt truyền file chưa xong` : ""}. Thoát sẽ ngắt tất cả.`,
      );
      if (!(await confirmBox(tr("Quit UnixTerm?", "Thoát UnixTerm?"), text, tr("Quit", "Thoát")))) return e.preventDefault();
    }
    await flush();
  });
}

/** The window has no title bar of the system, so it draws its own three buttons and moves itself. */
function windowButtons() {
  const win = getCurrentWindow();
  const button = (name: IconName, title: Text, run: () => void) => h("button", { class: `win ${name}`, title, onclick: run }, icon(name, 16));
  const max = button("maximize", live("Maximize / restore", "Phóng to / thu lại"), () => void win.toggleMaximize());
  const sync = async () => {
    const full = (await win.isMaximized()) || (await win.isFullscreen());
    max.replaceChildren(icon(full ? "restore" : "maximize", 16));
    document.body.classList.toggle("floating", !full);
  };
  void win.onResized(() => void sync());
  // Not data-tauri-drag-region: it hands the mouse to the window manager on the first press, so on Linux
  // a second click never arrives here. Start moving only once the mouse has really moved.
  let from: { x: number; y: number } | null = null;
  const onDrag = (e: Event) => (e.target as Element).hasAttribute("data-drag");
  addEventListener("mousedown", (e) => (from = e.button === 0 && onDrag(e) ? { x: e.screenX, y: e.screenY } : null));
  addEventListener("mouseup", () => (from = null));
  addEventListener("mousemove", (e) => {
    if (!from || Math.hypot(e.screenX - from.x, e.screenY - from.y) < 4) return;
    from = null;
    void win.startDragging();
  });
  addEventListener("dblclick", (e) => onDrag(e) && void win.toggleMaximize());
  // Some window managers ignore "maximized" when the window is made.
  void win.isMaximized().then((m) => (m ? undefined : win.maximize())).then(sync);
  return h(
    "div",
    { class: "wins" },
    button("minimize", live("Minimize", "Thu nhỏ"), () => void win.minimize()),
    max,
    button("close", live("Close UnixTerm", "Đóng UnixTerm"), () => void win.close()),
  );
}

async function toggleFullscreen() {
  const win = getCurrentWindow();
  await win.setFullscreen(!(await win.isFullscreen()));
}

async function openSettings() {
  const s = store.settings;
  const lang = h("select", {}, h("option", { value: "en" }, "English"), h("option", { value: "vi" }, "Tiếng Việt"));
  lang.value = s.lang;
  const size = h("input", { type: "number", min: "8", max: "40", value: String(s.fontSize), required: true });
  // Without the lists, Settings still opens with the defaults and the values in use.
  const none: Awaited<ReturnType<typeof api.settingChoices>> = { fonts: [], editors: [], defaultEditor: null };
  const choices = await api.settingChoices().catch(() => none);
  const option = (value: string, text: string) => h("option", { value }, text);

  const fonts = s.fontFamily && !choices.fonts.includes(s.fontFamily) ? [s.fontFamily, ...choices.fonts] : choices.fonts;
  const font = h("select", { onchange: () => preview() }, option("", tr("Default", "Mặc định")), ...fonts.map((f) => option(f, f)));
  font.value = s.fontFamily;
  const sample = h("code", { class: "font-sample" }, FONT_SAMPLE);
  const preview = () => {
    sample.style.fontFamily = fontFamily(font.value);
    sample.style.fontSize = `${Math.min(40, Number(size.value) || s.fontSize)}px`;
  };
  size.addEventListener("input", preview);
  preview();
  const scrollback = h("input", { type: "number", min: "0", max: "200000", value: String(s.scrollback), required: true });
  const systemEditor = choices.defaultEditor ? ` (${choices.defaultEditor})` : "";
  const known = !s.editor || choices.editors.some((x) => `app:${x.id}` === s.editor);
  const editor = h(
    "select",
    { onchange: () => (commandRow.hidden = editor.value !== "command") },
    option("", tr("System default", "Theo hệ thống") + systemEditor),
    ...choices.editors.map((x) => option(`app:${x.id}`, x.name)),
    option("command", tr("Other command…", "Lệnh khác…")),
  );
  editor.value = known ? s.editor : "command";
  const command = h("input", { value: known ? "" : s.editor, placeholder: "code --wait", spellcheck: false });
  const commandRow = field(tr("Command", "Lệnh"), command);
  commandRow.hidden = known;
  const copy = check(tr("Copy on select", "Bôi đen là sao chép"), s.copyOnSelect);
  const paste = check(tr("Right-click to paste (Shift + right-click for the menu)", "Chuột phải để dán (Shift + chuột phải mở menu)"), s.rightClickPaste);
  const watch = check(tr("Show server CPU, RAM, disk and network under the terminal", "Hiện CPU, RAM, ổ đĩa, mạng của server dưới terminal"), s.monitor);
  const auto = check(tr("Check for updates once a day", "Mỗi ngày tự kiểm tra bản mới"), s.autoUpdate);
  const checkNow = h("button", { type: "button", onclick: () => void checkUpdates(true) }, tr("Check now", "Kiểm tra ngay"));
  const appearance = appearanceFields();
  const section = (text: string) => h("h3", {}, text);
  const ok = await modal({
    title: tr("Settings", "Cài đặt"),
    ok: tr("Save", "Lưu"),
    wide: true,
    body: [
      section(tr("Appearance", "Giao diện")),
      field(tr("Language", "Ngôn ngữ"), lang),
      ...appearance.fields,
      section("Terminal"),
      field(tr("Terminal font size", "Cỡ chữ terminal"), size),
      field(tr("Terminal font", "Phông terminal"), font),
      field(tr("Preview", "Xem thử"), sample),
      field(tr("Scrollback lines", "Số dòng cuộn lại"), scrollback),
      copy.el,
      paste.el,
      watch.el,
      section(tr("Files and updates", "File và cập nhật")),
      field(tr("Text editor", "Trình soạn thảo"), editor),
      commandRow,
      h("div", { class: "row-controls" }, auto.el, h("span", { class: "grow" }), checkNow),
    ],
    value: () => true,
  });
  if (!ok) return appearance.restore();
  Object.assign(s, {
    lang: lang.value,
    fontSize: Number(size.value),
    fontFamily: font.value,
    scrollback: Number(scrollback.value),
    editor: editor.value === "command" ? command.value.trim() : editor.value,
    copyOnSelect: copy.input.checked,
    rightClickPaste: paste.input.checked,
    monitor: watch.input.checked,
    autoUpdate: auto.input.checked,
  });
  changed();
}

function openHelp() {
  const rows: [string, string][] = [
    ["Ctrl+Shift+N", tr("New session", "Phiên mới")],
    ["Ctrl+Tab / Ctrl+Shift+Tab", tr("Switch tabs", "Chuyển tab")],
    ["Ctrl+Shift+W", tr("Close tab", "Đóng tab")],
    ["Ctrl+Shift+B", tr("Show/hide sidebar", "Ẩn/hiện thanh bên")],
    ["Ctrl+Shift+M", tr("MultiExec: type into several sessions at once", "MultiExec: gõ một nơi, nhiều phiên cùng nhận")],
    ["F11", tr("Full screen", "Toàn màn hình")],
    ["Ctrl+Shift+C / Ctrl+Shift+V", tr("Copy / paste in the terminal", "Sao chép / dán trong terminal")],
    ["Ctrl+Shift+F", tr("Find in the terminal", "Tìm trong terminal")],
    [tr("Ctrl + mouse wheel", "Ctrl + lăn chuột"), tr("Zoom text in and out", "Phóng to, thu nhỏ chữ")],
    [tr("Select / right-click", "Bôi đen / chuột phải"), tr("Copy / paste", "Sao chép / dán")],
    [tr("Drop files on the window", "Kéo file thả vào cửa sổ"), tr("Upload to the open SFTP folder", "Tải lên thư mục SFTP đang mở")],
    [tr("Double-click a file in SFTP", "Nhấp đúp file trong SFTP"), tr("Edit it; saving uploads it back to the server", "Mở để sửa, lưu là tự tải lên server")],
  ];
  return modal({
    title: `UnixTerm ${store.env.version}`,
    ok: tr("Close", "Đóng"),
    body: [h("table", { class: "keys" }, ...rows.map(([k, v]) => h("tr", {}, h("th", {}, k), h("td", {}, v))))],
    value: () => true,
  });
}

start().catch((e) => {
  document.body.append(h("pre", { class: "fatal" }, tr(`UnixTerm failed to start:\n${e}`, `UnixTerm không khởi động được:\n${e}`)));
});
