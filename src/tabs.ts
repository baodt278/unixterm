import { listen } from "@tauri-apps/api/event";
import { open, save } from "@tauri-apps/plugin-dialog";
import { openUrl } from "@tauri-apps/plugin-opener";
import { FitAddon } from "@xterm/addon-fit";
import { SearchAddon } from "@xterm/addon-search";
import { WebLinksAddon } from "@xterm/addon-web-links";
import { Terminal } from "@xterm/xterm";
import { api, type Session, type Stats } from "./api";
import { formatSize, TERMINAL_REPLY } from "./core";
import { h, icon } from "./dom";
import { FilePane, join } from "./filepane";
import { live, tr, type Text } from "./i18n";
import { label, resolveJump } from "./sessions";
import { changed, store } from "./store";
import { download, upload } from "./transfers";
import { startTunnels } from "./tunnels";
import { askText, attempt, confirmBox, menu, toast, type MenuItem } from "./ui";

type State = "connecting" | "open" | "closed";

const COLORS = {
  foreground: "#d8dee6",
  cursor: "#f5f7fa",
  selectionBackground: "#3d5a80",
  black: "#2a303a",
  red: "#ff6b68",
  green: "#6ee787",
  yellow: "#f2cc60",
  blue: "#6cb6ff",
  magenta: "#dcbdfb",
  cyan: "#5fd7d7",
  white: "#d8dee6",
  brightBlack: "#7d8896",
  brightRed: "#ff938f",
  brightGreen: "#96f0a8",
  brightYellow: "#f8e08e",
  brightBlue: "#96ccff",
  brightMagenta: "#ecd9ff",
  brightCyan: "#8ff0f0",
  brightWhite: "#ffffff",
};
/** The background is transparent because the frame around it draws the colour and the opacity. The colour itself stays right, for inverted text. */
const terminalTheme = () => {
  const background = getComputedStyle(document.documentElement).getPropertyValue("--term-c").trim();
  return { ...COLORS, background: `${background}00`, cursorAccent: background };
};
export const fontFamily = (name = store.settings.fontFamily) =>
  `${name ? `"${name}", ` : ""}"Ubuntu Sans Mono", "Ubuntu Mono", "DejaVu Sans Mono", monospace`;

/** What SSH and SFTP tabs share: the life of a connection. */
export abstract class Tab {
  readonly el = h("div", { class: "page" });
  state: State = "closed";
  /** New for every connection, so that late events of the old one do not touch the new one. */
  conn = "";
  onState = () => {};
  onClose = () => {};
  abstract readonly pane: FilePane;
  /** The file pane in the sidebar (SSH tabs only). */
  readonly side: HTMLElement | null = null;

  constructor(public session: Session) {}

  protected where = () => (this.state === "open" ? this.conn : undefined);
  protected size = () => ({ cols: 80, rows: 24 });
  protected onData(_: Uint8Array, _conn: string) {}
  protected abstract onOpen(): void;
  protected abstract onFail(message: string): void;
  focus() {}

  async connect() {
    if (this.state !== "closed") return;
    if (!this.session.user) {
      const user = await askText(tr("Username", "Tên đăng nhập"), tr(`Log in to ${this.session.host} as`, `Đăng nhập ${this.session.host} bằng`), store.env.user, tr("Connect", "Kết nối"));
      if (!user) return this.onFail(tr("No username given.", "Chưa có tên đăng nhập."));
      this.session = { ...this.session, user };
    }
    const conn = (this.conn = crypto.randomUUID());
    this.set("connecting");
    try {
      await api.connect(conn, this.session, resolveJump(this.session.jump), this.size(), (d) => this.onData(d, conn));
    } catch (e) {
      if (this.conn !== conn) return;
      this.set("closed");
      return this.onFail(String(e));
    }
    if (this.conn !== conn) return void api.disconnect(conn);
    this.set("open");
    const saved = store.sessions.find((s) => s.id === this.session.id);
    if (saved) {
      saved.lastUsed = Date.now();
      changed();
    }
    void startTunnels(conn, this.session.tunnels);
    this.onOpen();
  }

  protected set(state: State) {
    this.state = state;
    this.onState();
  }

  dispose() {
    if (this.conn) void api.disconnect(this.conn);
    this.conn = "";
    this.el.remove();
  }

  /** Uploads files to the open folder, asking first when a name is taken. */
  async uploadPaths(paths: string[]) {
    const where = this.where();
    if (!where || !paths.length) return;
    if (!this.pane.cwd) return void toast(tr("No server folder is open yet.", "Chưa mở được thư mục trên server."), "error");
    const existing = new Set(this.pane.entries.map((e) => e.name));
    const clash = paths.map((p) => p.split("/").pop()!).filter((n) => existing.has(n));
    if (clash.length) {
      const names = clash.slice(0, 8).map((n) => `• ${n}`).join("\n");
      const more = clash.length > 8 ? tr(`\n… and ${clash.length - 8} more`, `\n… và ${clash.length - 8} mục khác`) : "";
      if (!(await confirmBox(tr("Overwrite on the server?", "Ghi đè trên server?"), tr(`Already in ${this.pane.cwd}:\n${names}${more}`, `Đã có sẵn trong ${this.pane.cwd}:\n${names}${more}`), tr("Overwrite", "Ghi đè"), true))) return;
    }
    const dest = this.pane.cwd;
    await upload(where, paths, dest);
    if (this.pane.cwd === dest) await this.pane.refresh();
  }
}

export class SshTab extends Tab {
  readonly pane: FilePane;
  readonly side: HTMLElement;
  private term: Terminal;
  private fit = new FitAddon();
  private search = new SearchAddon();
  private findBar: HTMLElement;
  private findInput = h("input", { placeholder: live("Find in terminal…", "Tìm trong terminal…"), spellcheck: false });
  private follow = h("input", { type: "checkbox" });
  private outbox = "";
  private sending = false;
  private unacked = 0;
  /** Whether the server has sent anything on this connection. */
  private heard = false;
  /** The sessions that also receive what is typed here (MultiExec). Empty: only this one. */
  peers: () => SshTab[] = () => [];
  onInclude = () => {};
  private include = h("input", { type: "checkbox", checked: true });
  private headText = h("span", {});
  private headDot = h("i", {});
  private statBar = h("div", { class: "stats", hidden: true });

  constructor(session: Session) {
    super(session);
    this.pane = new FilePane({
      where: this.where,
      buttons: [
        { icon: "download", title: live("Download", "Tải về máy"), run: () => this.downloadSelected() },
        { icon: "upload", title: live("Upload", "Tải lên server"), run: () => this.pickUpload() },
      ],
      menu: (selected) => [
        ...(selected.length
          ? [{ label: tr("Download…", "Tải về máy…"), icon: "download" as const, run: () => this.downloadSelected() }]
          : []),
        { label: tr("Upload here…", "Tải lên đây…"), icon: "upload", run: () => this.pickUpload() },
      ],
    });
    this.follow.checked = store.settings.followCwd;
    this.follow.addEventListener("change", () => {
      store.settings.followCwd = this.follow.checked;
      changed();
      this.startFollow();
    });
    this.side = h("div", { class: "side-sftp" }, this.pane.el, h("label", { class: "check follow" }, this.follow, live("Follow terminal folder", "Theo thư mục của terminal")));

    const s = store.settings;
    this.term = new Terminal({
      theme: terminalTheme(),
      allowTransparency: true,
      fontFamily: fontFamily(),
      fontSize: s.fontSize,
      scrollback: s.scrollback,
      cursorBlink: true,
      allowProposedApi: true,
    });
    this.term.loadAddon(this.fit);
    this.term.loadAddon(this.search);
    this.term.loadAddon(new WebLinksAddon((e, url) => {
      if (e.ctrlKey) void openUrl(url);
      else toast(tr("Hold Ctrl and click to open the link.", "Giữ Ctrl và nhấp để mở liên kết."));
    }));

    const find = (back: boolean) =>
      back ? this.search.findPrevious(this.findInput.value) : this.search.findNext(this.findInput.value);
    this.findInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") find(!e.shiftKey);
      if (e.key === "Escape") this.toggleFind(false);
    });
    this.findBar = h(
      "div",
      { class: "find", hidden: true },
      this.findInput,
      h("button", { class: "flat", title: live("Previous (Enter)", "Lên (Enter)"), onclick: () => find(true) }, "↑"),
      h("button", { class: "flat", title: live("Next (Shift+Enter)", "Xuống (Shift+Enter)"), onclick: () => find(false) }, "↓"),
      h("button", { class: "flat", title: live("Close (Esc)", "Đóng (Esc)"), onclick: () => this.toggleFind(false) }, icon("close", 14)),
    );
    const screen = h("div", { class: "term-host" });
    this.include.addEventListener("change", () => this.onInclude());
    this.el.append(
      h(
        "label",
        { class: "multi-head", title: live("Tick to receive typing from the other sessions", "Đánh dấu để cùng nhận chữ gõ từ các phiên khác") },
        this.include,
        this.headDot,
        this.headText,
      ),
      screen,
      this.findBar,
      this.statBar,
    );
    this.term.open(screen);
    new ResizeObserver(() => this.refit()).observe(screen);

    this.term.onData((d) => this.input(d));
    this.term.onBinary((d) => this.state === "open" && void api.termWrite(this.conn, d, true));
    this.term.onResize(({ cols, rows }) => this.state === "open" && void api.termResize(this.conn, cols, rows));
    this.term.attachCustomKeyEventHandler((e) => this.shortcut(e));
    screen.addEventListener("mouseup", () => {
      const text = this.term.getSelection();
      if (text) void api.clipboardWrite(text, !store.settings.copyOnSelect);
    });
    // Caught before xterm, so that a right click pastes, as in MobaXterm. Shift + right click opens the menu.
    screen.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (store.settings.rightClickPaste && !e.shiftKey) void this.paste();
      else this.openMenu(e);
    }, true);
    screen.addEventListener("wheel", (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      e.stopPropagation();
      this.zoom(e.deltaY < 0 ? 1 : -1);
    }, { capture: true, passive: false });
  }

  get receiving() {
    return this.include.checked && this.state === "open";
  }

  setIncluded(on: boolean) {
    this.include.checked = on;
  }

  /** Redraws the title of this cell in the MultiExec grid. */
  paintHead(text: string, active: boolean) {
    this.headText.textContent = text;
    this.headDot.className = `dot ${this.state}`;
    this.el.classList.toggle("receiving", this.receiving);
    this.el.classList.toggle("current", active);
  }

  private refit() {
    if (this.el.offsetParent) this.fit.fit();
  }

  applySettings() {
    const s = store.settings;
    Object.assign(this.term.options, { theme: terminalTheme(), fontFamily: fontFamily(), fontSize: s.fontSize, scrollback: s.scrollback });
    this.follow.checked = s.followCwd;
    if (!s.monitor) this.showStats(null);
    this.refit();
  }

  private zoom(step: number) {
    store.settings.fontSize = Math.max(8, Math.min(40, store.settings.fontSize + step));
    changed();
  }

  focus() {
    this.refit();
    this.term.focus();
  }

  protected size = () => (this.refit(), { cols: this.term.cols, rows: this.term.rows });

  protected onData(d: Uint8Array, conn: string) {
    this.heard = true;
    this.term.write(d, () => {
      // Report what has been drawn, so that the Rust side knows when to read on from the server.
      this.unacked += d.length;
      if (this.unacked < 32768 || conn !== this.conn) return;
      void api.termAck(conn, this.unacked);
      this.unacked = 0;
    });
  }

  private info(text: string, color = 36) {
    this.term.write(`\x1b[${color}m${text.replace(/\n/g, "\r\n")}\x1b[0m\r\n`);
  }

  async connect() {
    if (this.state !== "closed") return;
    this.unacked = 0;
    this.heard = false;
    const { user, host, port } = this.session;
    this.info(`${tr("Connecting to", "Đang kết nối tới")} ${user ? `${user}@` : ""}${host}:${port}…`);
    await super.connect();
  }

  protected onOpen() {
    // The shell prompt may have come first. Printing now would land in the middle of its line.
    if (!this.heard) this.info(tr("Connected.\n", "Đã kết nối.\n"), 32);
    void api.termResize(this.conn, this.term.cols, this.term.rows);
    void this.pane.go(".", true).then(() => this.startFollow());
    if (store.settings.monitor) api.monitor(this.conn).catch(() => {});
  }

  /** The bar with the server's numbers below the terminal. null hides it. */
  showStats(s: Stats | null) {
    const on = !!s && store.settings.monitor;
    this.statBar.hidden = !on;
    this.el.classList.toggle("has-stats", on);
    if (!s || !on) return;
    const percent = (used: number, total: number) => (total ? (used / total) * 100 : 0);
    const meter = (name: string, value: number, text: string) =>
      h("span", { class: "stat" }, name, h("i", { class: `meter${value >= 90 ? " hot" : ""}` }, h("i", { style: `width:${Math.min(100, value)}%` })), h("b", {}, text));
    const days = Math.floor(s.uptime / 86400);
    const hours = Math.floor((s.uptime % 86400) / 3600);
    const up = days ? tr(`${days}d ${hours}h`, `${days} ngày ${hours} giờ`) : tr(`${hours}h ${Math.floor((s.uptime % 3600) / 60)}m`, `${hours} giờ ${Math.floor((s.uptime % 3600) / 60)} phút`);
    this.statBar.replaceChildren(
      meter("CPU", s.cpu ?? 0, s.cpu === null ? "…" : `${Math.round(s.cpu)}%`),
      meter("RAM", percent(s.memUsed, s.memTotal), `${formatSize(s.memUsed)} / ${formatSize(s.memTotal)}`),
      meter(tr("Disk /", "Ổ đĩa /"), percent(s.diskUsed, s.diskTotal), `${formatSize(s.diskUsed)} / ${formatSize(s.diskTotal)}`),
      h("span", { class: "stat" }, "↓", h("b", {}, `${formatSize(Math.round(s.rx ?? 0))}/s`), "↑", h("b", {}, `${formatSize(Math.round(s.tx ?? 0))}/s`)),
      h("span", { class: "stat" }, "Load", h("b", {}, s.load)),
      h("span", { class: "stat" }, tr("Up", "Đã chạy"), h("b", {}, up)),
    );
  }

  /** Types a macro into this session (and those receiving through MultiExec). */
  run(text: string, enter: boolean) {
    if (this.state !== "open") return toast(tr("This session is not connected.", "Phiên này chưa kết nối."), "error");
    this.input(text.replace(/\r?\n/g, "\r").replace(/\r+$/, "") + (enter ? "\r" : ""));
    this.term.focus();
  }

  protected onFail(message: string) {
    this.info(message, 31);
    this.hint();
  }

  private hint() {
    this.info(tr("\nSession stopped.\n  • Press R to reconnect\n  • Press S to save the terminal output to a file\n  • Press Enter to close the tab", "\nPhiên đã dừng.\n  • Nhấn R để kết nối lại\n  • Nhấn S để lưu nội dung terminal ra file\n  • Nhấn Enter để đóng tab"), 33);
  }

  /** The shell has ended or the network is gone. */
  onClosed(exit: number | null) {
    if (this.state !== "open") return;
    this.set("closed");
    // Only after the remaining data is drawn can we tell whether the shell died inside vim or less.
    this.term.write("", () => {
      const leaveAlternate = this.term.buffer.active.type === "alternate" ? "\x1b[?1049l" : "";
      this.term.write(`${leaveAlternate}\x1b[?25h\x1b[?1000l\x1b[?1002l\x1b[?1003l\x1b[?2004l\r\n`);
      if (exit === null) this.info(tr("Lost connection to the server.", "Mất kết nối tới server."), 31);
      this.hint();
    });
    this.pane.clear();
    this.showStats(null);
    void api.disconnect(this.conn);
  }

  private startFollow() {
    const where = this.where();
    // The server may not be Linux or may forbid exec. No need to bother the user with that.
    if (where && this.follow.checked) api.follow(where).catch(() => {});
  }

  onCwd(path: string) {
    if (this.follow.checked && path !== this.pane.cwd) void this.pane.go(path);
  }

  /** Data from another session. A shell without bracketed paste would show the wrapping codes as garbage, so they are removed. */
  private receive(data: string) {
    this.outbox += this.term.modes.bracketedPasteMode ? data : data.replace(/\x1b\[20[01]~/g, "");
    void this.pump();
  }

  private input(data: string) {
    if (this.state === "open") {
      this.outbox += data;
      void this.pump();
      if (!TERMINAL_REPLY.test(data)) this.peers().forEach((t) => t !== this && t.receive(data));
    } else if (this.state === "closed") {
      const key = data.toLowerCase();
      if (key === "r") void this.connect();
      else if (key === "s") void this.saveOutput();
      else if (key === "\r") this.onClose();
    }
  }

  /** Sends one piece after another: two calls at once may arrive in the wrong order and mix up the letters. */
  private async pump() {
    if (this.sending) return;
    this.sending = true;
    while (this.outbox) {
      const data = this.outbox;
      this.outbox = "";
      await api.termWrite(this.conn, data, false).catch(() => {});
    }
    this.sending = false;
  }

  private copy = () => {
    const text = this.term.getSelection();
    if (text) void api.clipboardWrite(text);
  };

  private async paste() {
    const text = await api.clipboardRead();
    if (!text || this.state !== "open") return;
    const lines = text.trimEnd().split("\n").length;
    // A shell with bracketed paste does not run the text by itself. In any other, each line runs at once.
    const targets = [this, ...this.peers()];
    if (lines > 1 && targets.some((t) => !t.term.modes.bracketedPasteMode)) {
      const preview = text.length > 600 ? `${text.slice(0, 600)}…` : text;
      if (!(await confirmBox(tr(`Paste ${lines} lines?`, `Dán ${lines} dòng?`), tr(`Each line may run immediately:\n\n${preview}`, `Từng dòng có thể được chạy ngay:\n\n${preview}`), tr("Paste", "Dán")))) return;
    }
    this.term.paste(text);
    this.term.focus();
  }

  toggleFind(show = this.findBar.hidden) {
    this.findBar.hidden = !show;
    if (show) this.findInput.select();
    else (this.search.clearDecorations(), this.term.focus());
  }

  private async saveOutput() {
    const path = await save({
      title: tr("Save terminal output", "Lưu nội dung terminal"),
      defaultPath: `${store.env.downloads}/${label(this.session).replace(/[^\w.@-]+/g, "_")}.log`,
    });
    if (!path) return;
    const buffer = this.term.buffer.normal;
    const lines: string[] = [];
    for (let i = 0; i < buffer.length; i++) {
      const line = buffer.getLine(i)!;
      const text = line.translateToString(!buffer.getLine(i + 1)?.isWrapped);
      if (line.isWrapped && lines.length) lines[lines.length - 1] += text;
      else lines.push(text);
    }
    if (await attempt(() => api.saveText(path, `${lines.join("\n").trimEnd()}\n`))) toast(tr(`Saved ${path}`, `Đã lưu ${path}`));
  }

  private shortcut(e: KeyboardEvent): boolean {
    if (e.type !== "keydown") return true;
    const actions: Record<string, () => void> = {
      "Ctrl+Shift+KeyC": this.copy,
      "Ctrl+Shift+KeyV": () => void this.paste(),
      "Shift+Insert": () => void this.paste(),
      "Ctrl+Insert": this.copy,
      "Ctrl+Shift+KeyF": () => this.toggleFind(true),
      "Ctrl+Equal": () => this.zoom(1),
      "Ctrl+Shift+Equal": () => this.zoom(1),
      "Ctrl+Minus": () => this.zoom(-1),
    };
    const combo = `${e.ctrlKey ? "Ctrl+" : ""}${e.shiftKey ? "Shift+" : ""}${e.code}`;
    const run = actions[combo];
    if (!run) return true;
    e.preventDefault();
    run();
    return false;
  }

  private openMenu(e: MouseEvent) {
    menu(e, [
      { label: tr("Copy", "Sao chép"), key: "Ctrl+Shift+C", disabled: !this.term.hasSelection(), run: this.copy },
      { label: tr("Paste", "Dán"), key: "Ctrl+Shift+V", run: () => this.paste() },
      { label: tr("Select all", "Chọn tất cả"), run: () => this.term.selectAll() },
      "-",
      { label: tr("Find…", "Tìm…"), icon: "search", key: "Ctrl+Shift+F", run: () => this.toggleFind(true) },
      { label: tr("Save output to file…", "Lưu nội dung ra file…"), run: () => this.saveOutput() },
      { label: tr("Clear screen", "Xoá màn hình"), run: () => this.term.clear() },
    ]);
  }

  private async pickUpload() {
    if (!this.where()) return;
    const paths = await open({ title: tr("Choose files to upload", "Chọn file để tải lên"), multiple: true, defaultPath: store.env.home });
    if (paths) await this.uploadPaths(paths);
  }

  private async downloadSelected() {
    const where = this.where();
    const files = this.pane.selection;
    if (!where) return;
    if (!files.length) return toast(tr("Select the files or folders to download.", "Hãy chọn file hoặc thư mục cần tải về."));
    const dest = await open({
      title: tr("Download to folder", "Tải về thư mục"),
      directory: true,
      defaultPath: store.settings.downloadDir || store.env.downloads,
    });
    if (!dest) return;
    store.settings.downloadDir = dest;
    changed();
    if (await download(where, files, dest)) toast(tr(`Downloaded to ${dest}`, `Đã tải về ${dest}`));
  }

  dispose() {
    super.dispose();
    this.side.remove();
    this.term.dispose();
  }
}

export class SftpTab extends Tab {
  readonly pane: FilePane;
  private local: FilePane;
  private notice = h("div", { class: "sftp-notice" });

  constructor(session: Session) {
    super(session);
    const send = (icon: "upload" | "download", text: Text, run: () => void) => (selected: string[]): MenuItem[] =>
      selected.length ? [{ label: String(text), icon, run }] : [];
    this.local = new FilePane({
      where: () => null,
      activate: (e) => void this.uploadPaths([join(this.local.cwd, e.name)]),
      menu: send("upload", live("Upload to server", "Tải lên server"), () => this.up()),
    });
    this.pane = new FilePane({
      where: this.where,
      activate: (e) => void this.fetch([join(this.pane.cwd, e.name)]),
      menu: send("download", live("Download", "Tải về máy"), () => this.down()),
    });
    const host = `${session.user ? `${session.user}@` : ""}${session.host}`;
    this.el.append(
      h(
        "div",
        { class: "dual" },
        h("section", {}, h("h3", {}, live("This computer", "Máy này")), this.local.el),
        h(
          "div",
          { class: "dual-buttons" },
          h("button", { title: live("Upload the selected items", "Tải mục đã chọn lên server"), onclick: () => this.up() }, live("Upload →", "Tải lên →")),
          h("button", { title: live("Download the selected items", "Tải mục đã chọn về máy"), onclick: () => this.down() }, live("← Download", "← Tải về")),
        ),
        h("section", {}, h("h3", {}, host), this.pane.el, this.notice),
      ),
    );
    void this.local.go(store.env.home);
  }

  private up = () =>
    this.local.selection.length
      ? void this.uploadPaths(this.local.selection)
      : toast(tr("Select files in the left pane.", "Hãy chọn file ở khung bên trái."));
  private down = () =>
    this.pane.selection.length ? void this.fetch(this.pane.selection) : toast(tr("Select files in the right pane.", "Hãy chọn file ở khung bên phải."));

  private async fetch(paths: string[]) {
    const where = this.where();
    if (!where) return;
    await download(where, paths, this.local.cwd);
    await this.local.refresh();
  }

  private say(text: string, retry: boolean) {
    this.notice.hidden = !text;
    this.notice.replaceChildren(
      h("p", { class: "pre" }, text),
      retry ? h("button", { class: "primary", onclick: () => this.connect() }, tr("Reconnect", "Kết nối lại")) : "",
    );
  }

  async connect() {
    this.say(tr("Connecting…", "Đang kết nối…"), false);
    await super.connect();
  }

  protected onOpen() {
    this.say("", false);
    void this.pane.go(".", true);
  }

  protected onFail(message: string) {
    this.say(message, true);
  }

  applySettings() {
    this.local.arrange();
  }
}

/** Brings each event from the Rust side to the right tab. */
export function routeEvents(tabs: () => Tab[]) {
  const find = (conn: string) => tabs().find((t) => t.conn === conn);
  void listen<{ conn: string; exit: number | null }>("closed", ({ payload: p }) => {
    const t = find(p.conn);
    if (t instanceof SshTab) t.onClosed(p.exit);
  });
  void listen<{ conn: string; stats: Stats }>("stats", ({ payload: p }) => {
    const t = find(p.conn);
    if (t instanceof SshTab && t.state === "open") t.showStats(p.stats);
  });
  void listen<{ conn: string; path: string }>("cwd", ({ payload: p }) => {
    const t = find(p.conn);
    if (t instanceof SshTab) t.onCwd(p.path);
  });
  void listen<{ conn: string; path: string; error: string | null }>("edited", ({ payload: p }) => {
    const name = p.path.split("/").pop();
    if (p.error) toast(tr(`Could not save ${name} to the server: ${p.error}`, `Không lưu được ${name} lên server: ${p.error}`), "error");
    else {
      toast(tr(`Saved ${name} to the server.`, `Đã lưu ${name} lên server.`));
      void find(p.conn)?.pane.refresh();
    }
  });
  void listen<{ text: string }>("notice", ({ payload }) => toast(payload.text, "error"));
}
