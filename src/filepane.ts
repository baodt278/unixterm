import { api, type Entry, type Where } from "./api";
import { formatSize, formatTime } from "./core";
import { h, icon, type IconName } from "./dom";
import { live, tr, type Text } from "./i18n";
import { changed, store } from "./store";
import { askText, attempt, confirmBox, field, menu, modal, toast, type MenuItem } from "./ui";

const ROW = 24;
/** These kinds of file open in their default application, all others in the text editor. */
const MEDIA =
  /\.(png|jpe?g|gif|webp|svg|bmp|ico|pdf|docx?|xlsx?|pptx?|od[tsp]|mp[34]|mkv|avi|mov|webm|wav|flac|ogg|zip|tar|t?gz|bz2|xz|zst|7z|rar|deb|rpm|iso|jar)$/i;

export const join = (dir: string, name: string) => `${dir.replace(/\/+$/, "")}/${name}`;
export const parent = (path: string) => path.replace(/\/[^/]*\/*$/, "") || "/";
const byName = new Intl.Collator("vi", { numeric: true, sensitivity: "base" }).compare;

/** A tooltip only for names that are cut off, so that it does not cover the right-click menu. */
function showFullName(e: Event) {
  const name = (e.currentTarget as Element).querySelector<HTMLElement>(".col-name > span:last-child")!;
  name.title = name.scrollWidth > name.clientWidth ? name.textContent! : "";
}

export interface PaneOptions {
  /** The current connection; undefined while not connected. */
  where: () => Where | undefined;
  buttons?: { icon: IconName; title: Text; run: () => void }[];
  /** Double click on a file. By default it opens for editing. */
  activate?: (e: Entry) => void;
  menu?: (selected: string[]) => MenuItem[];
}

export class FilePane {
  cwd = "";
  entries: Entry[] = [];
  readonly el: HTMLElement;
  private view: Entry[] = [];
  private selected = new Set<string>();
  private anchor = 0;
  private cursor = 0;
  private sort: { key: "name" | "size" | "mtime"; desc: boolean } = { key: "name", desc: false };
  private ticket = 0;
  private typed = "";
  private typedAt = 0;
  private path = h("input", { class: "path", spellcheck: false, "aria-label": live("Path", "Đường dẫn") });
  private body = h("div", { class: "rows", tabIndex: 0 });
  private space = h("div", { class: "rows-space" });
  private status = h("div", { class: "pane-status" });
  private heads: Record<string, HTMLElement> = {};

  constructor(private o: PaneOptions) {
    const tool = (name: IconName, title: Text, run: () => void) =>
      h("button", { class: "flat", title, onclick: run }, icon(name, 17));
    const head = (key: "name" | "size" | "mtime", label: Text) =>
      (this.heads[key] = h("button", { class: `col-${key}`, onclick: () => this.sortBy(key) }, label));
    this.el = h(
      "div",
      { class: "pane" },
      h(
        "div",
        { class: "pane-tools" },
        tool("up", live("Parent folder (Backspace)", "Thư mục cha (Backspace)"), () => this.up()),
        tool("refresh", live("Refresh (F5)", "Làm mới (F5)"), () => this.refresh()),
        ...(o.buttons ?? []).map((b) => tool(b.icon, b.title, b.run)),
        tool("newFolder", live("New folder", "Tạo thư mục"), () => this.create(true)),
        tool("newFile", live("New file", "Tạo file"), () => this.create(false)),
        tool("trash", live("Delete (Del)", "Xoá (Delete)"), () => this.remove()),
        tool("eye", live("Show/hide hidden files", "Hiện/ẩn file ẩn"), () => {
          store.settings.showHidden = !store.settings.showHidden;
          changed();
        }),
      ),
      this.path,
      h("div", { class: "row head" }, head("name", live("Name", "Tên")), head("size", live("Size", "Cỡ")), head("mtime", live("Modified", "Sửa đổi"))),
      this.body,
      this.status,
    );
    this.body.append(this.space);
    this.path.addEventListener("keydown", (e) => {
      if (e.key === "Enter") void this.go(this.path.value.trim() || "/", true);
      if (e.key === "Escape") this.path.value = this.cwd;
    });
    this.body.addEventListener("scroll", () => this.draw());
    new ResizeObserver(() => this.draw()).observe(this.body);
    this.body.addEventListener("mousedown", (e) => this.onMouse(e));
    this.body.addEventListener("dblclick", (e) => {
      const i = this.indexAt(e);
      if (i >= 0) this.activate(this.view[i]);
    });
    this.body.addEventListener("contextmenu", (e) => this.onMenu(e));
    this.body.addEventListener("keydown", (e) => this.onKey(e));
  }

  get selection(): string[] {
    return this.view.filter((e) => this.selected.has(e.name)).map((e) => join(this.cwd, e.name));
  }

  /** Opens a folder. After several quick clicks only the last answer counts. */
  async go(path: string, resolve = false, select?: string) {
    const where = this.o.where();
    if (where === undefined) return;
    const ticket = ++this.ticket;
    this.el.classList.add("loading");
    try {
      if (resolve) path = await api.realpath(where, path);
      const entries = await api.list(where, path);
      if (ticket !== this.ticket) return;
      const same = path === this.cwd;
      this.cwd = path;
      this.entries = entries;
      if (!same) {
        this.selected.clear();
        this.cursor = this.anchor = 0;
        this.body.scrollTop = 0;
      }
      this.path.value = path;
      this.arrange();
      if (select) this.reveal(select);
    } catch (e) {
      if (ticket !== this.ticket) return;
      this.path.value = this.cwd;
      toast(String(e), "error");
    } finally {
      if (ticket === this.ticket) this.el.classList.remove("loading");
    }
  }

  refresh = (select?: string) => this.go(this.cwd || ".", !this.cwd, select);
  up = () => this.cwd && this.cwd !== "/" && this.go(parent(this.cwd), false, this.cwd.split("/").pop());

  clear() {
    this.ticket++;
    this.entries = [];
    this.cwd = this.path.value = "";
    this.arrange();
  }

  arrange() {
    const { key, desc } = this.sort;
    const sign = desc ? -1 : 1;
    this.view = this.entries
      .filter((e) => store.settings.showHidden || !e.name.startsWith("."))
      .sort(
        (a, b) =>
          Number(b.dir) - Number(a.dir) ||
          sign * (key === "name" ? 0 : a[key] - b[key]) ||
          (key === "name" ? sign : 1) * byName(a.name, b.name),
      );
    const names = new Set(this.view.map((e) => e.name));
    for (const n of this.selected) if (!names.has(n)) this.selected.delete(n);
    this.cursor = Math.min(this.cursor, Math.max(0, this.view.length - 1));
    for (const [k, el] of Object.entries(this.heads))
      el.dataset.sort = k === key ? (desc ? "▼" : "▲") : "";
    this.draw();
  }

  /** Builds only the rows in view, so that a folder with tens of thousands of files stays smooth. */
  private draw() {
    const first = Math.max(0, Math.floor(this.body.scrollTop / ROW) - 4);
    const last = Math.min(this.view.length, first + Math.ceil(this.body.clientHeight / ROW) + 8);
    this.space.style.height = `${this.view.length * ROW}px`;
    this.space.replaceChildren(
      ...this.view.slice(first, last).map((e, k) => {
        const i = first + k;
        return h(
          "div",
          { class: "row", style: `top:${i * ROW}px`, "data-i": i, onmouseenter: showFullName },
          h("span", { class: `col-name${e.link ? " link" : ""}` }, icon(e.dir ? "folder" : "file"), h("span", {}, e.name)),
          h("span", { class: "col-size" }, e.dir ? "" : formatSize(e.size)),
          h("span", { class: "col-mtime" }, formatTime(e.mtime)),
        );
      }),
    );
    this.mark();
  }

  /**
   * Marks the selected rows on the elements already there. A click calls only this and rebuilds nothing,
   * because replacing an element between two clicks loses the double click.
   */
  private mark() {
    for (const row of this.space.children as HTMLCollectionOf<HTMLElement>) {
      const i = Number(row.dataset.i);
      row.classList.toggle("selected", this.selected.has(this.view[i].name));
      row.classList.toggle("cursor", i === this.cursor);
    }
    const n = this.selected.size;
    const size = this.view.reduce((s, e) => s + (this.selected.has(e.name) && !e.dir ? e.size : 0), 0);
    this.status.textContent = !this.cwd
      ? tr("Not connected", "Chưa kết nối")
      : n
      ? `${tr(`${n} selected`, `Đã chọn ${n} mục`)}${size ? ` · ${formatSize(size)}` : ""}`
      : tr(`${this.view.length} items`, `${this.view.length} mục`);
  }

  private sortBy(key: "name" | "size" | "mtime") {
    this.sort = { key, desc: this.sort.key === key ? !this.sort.desc : key !== "name" };
    this.arrange();
  }

  private reveal(name: string) {
    const i = this.view.findIndex((e) => e.name === name);
    if (i >= 0) this.move(i, false);
  }

  private move(i: number, extend: boolean) {
    if (!this.view.length) return;
    this.cursor = Math.max(0, Math.min(i, this.view.length - 1));
    if (!extend) this.anchor = this.cursor;
    this.selectRange();
    const top = this.cursor * ROW;
    if (top < this.body.scrollTop) this.body.scrollTop = top;
    else if (top + ROW > this.body.scrollTop + this.body.clientHeight)
      this.body.scrollTop = top + ROW - this.body.clientHeight;
    this.draw();
  }

  private selectRange() {
    const [a, b] = [Math.min(this.anchor, this.cursor), Math.max(this.anchor, this.cursor)];
    this.selected = new Set(this.view.slice(a, b + 1).map((e) => e.name));
  }

  private indexAt(e: Event) {
    const row = (e.target as Element).closest<HTMLElement>("[data-i]");
    return row ? Number(row.dataset.i) : -1;
  }

  private onMouse(e: MouseEvent) {
    const i = this.indexAt(e);
    const name = this.view[i]?.name;
    if (i < 0) {
      this.selected.clear();
    } else if (e.button === 2) {
      if (!this.selected.has(name)) this.selected = new Set([name]);
      this.cursor = this.anchor = i;
    } else if (e.shiftKey) {
      this.cursor = i;
      this.selectRange();
    } else {
      this.cursor = this.anchor = i;
      if (!e.ctrlKey) this.selected = new Set([name]);
      else if (!this.selected.delete(name)) this.selected.add(name);
    }
    this.mark();
  }

  private onKey(e: KeyboardEvent) {
    const page = Math.max(1, Math.floor(this.body.clientHeight / ROW) - 1);
    const steps: Record<string, number> = {
      ArrowDown: this.cursor + 1,
      ArrowUp: this.cursor - 1,
      PageDown: this.cursor + page,
      PageUp: this.cursor - page,
      Home: 0,
      End: this.view.length - 1,
    };
    const actions: Record<string, () => void> = {
      Enter: () => this.view[this.cursor] && this.activate(this.view[this.cursor]),
      Backspace: () => void this.up(),
      Delete: () => void this.remove(),
      F2: () => void this.rename(),
      F5: () => void this.refresh(),
    };
    if (e.key in steps) this.move(steps[e.key], e.shiftKey);
    else if (e.key in actions) actions[e.key]();
    else if (e.ctrlKey && e.key === "a") {
      this.selected = new Set(this.view.map((x) => x.name));
      this.draw();
    } else if (e.key.length === 1 && !e.ctrlKey && !e.altKey) {
      // Type letters to jump to a file.
      this.typed = (e.timeStamp - this.typedAt < 800 ? this.typed : "") + e.key.toLowerCase();
      this.typedAt = e.timeStamp;
      const i = this.view.findIndex((x) => x.name.toLowerCase().startsWith(this.typed));
      if (i >= 0) this.move(i, false);
    } else return;
    e.preventDefault();
  }

  private onMenu(e: MouseEvent) {
    const paths = this.selection;
    const one = paths.length === 1 ? this.view.find((x) => this.selected.has(x.name)) : undefined;
    const file = one && !one.dir;
    menu(e, [
      ...(one?.dir ? [{ label: tr("Open", "Mở"), icon: "folder" as const, run: () => this.activate(one) }] : []),
      ...(file
        ? [
            { label: tr("Edit in text editor", "Sửa bằng trình soạn thảo"), icon: "file" as const, run: () => this.edit(one, false) },
            { label: tr("Open with default app", "Mở bằng ứng dụng mặc định"), run: () => this.edit(one, true) },
          ]
        : []),
      ...(this.o.menu?.(paths) ?? []),
      "-",
      { label: tr("New folder", "Tạo thư mục"), icon: "newFolder", run: () => this.create(true) },
      { label: tr("New file", "Tạo file"), icon: "newFile", run: () => this.create(false) },
      { label: tr("Refresh", "Làm mới"), icon: "refresh", key: "F5", run: () => this.refresh() },
      ...(paths.length
        ? ([
            "-",
            { label: tr("Copy path", "Sao chép đường dẫn"), run: () => void api.clipboardWrite(paths.join("\n")) },
            { label: tr("Rename", "Đổi tên"), key: "F2", disabled: !one, run: () => this.rename() },
            { label: tr("Permissions…", "Quyền truy cập…"), disabled: !one, run: () => this.permissions(one!) },
            { label: tr("Delete", "Xoá"), icon: "trash", key: "Del", danger: true, run: () => this.remove() },
          ] as MenuItem[])
        : []),
    ]);
  }

  private activate(e: Entry) {
    if (e.dir) void this.go(join(this.cwd, e.name));
    else if (this.o.activate) this.o.activate(e);
    else void this.edit(e, MEDIA.test(e.name));
  }

  private async edit(e: Entry, system: boolean) {
    const where = this.o.where();
    if (where === undefined) return;
    const big = e.size > 20 * 1024 * 1024;
    if (where && big && !(await confirmBox(tr("Large file", "File lớn"), tr(`${e.name} is ${formatSize(e.size)}. Download and open it anyway?`, `${e.name} nặng ${formatSize(e.size)}. Vẫn tải về để mở?`)))) return;
    if (where) toast(tr(`Opening ${e.name}… Saving it uploads it back to the server.`, `Đang mở ${e.name}… Lưu file là tự tải lên server.`));
    await attempt(() => api.openFile(where, join(this.cwd, e.name), system, store.settings.editor));
  }

  private async create(dir: boolean) {
    const where = this.o.where();
    if (where === undefined) return;
    const name = await askText(dir ? tr("New folder", "Tạo thư mục") : tr("New file", "Tạo file"), tr("Name", "Tên"));
    if (!name) return;
    const path = join(this.cwd, name);
    if (await attempt(() => (dir ? api.mkdir(where, path) : api.touch(where, path)))) await this.refresh(name);
  }

  private async rename() {
    const where = this.o.where();
    const [path] = this.selection;
    if (where === undefined || !path || this.selected.size !== 1) return;
    const old = path.split("/").pop()!;
    const name = await askText(tr("Rename", "Đổi tên"), tr("New name", "Tên mới"), old);
    if (!name || name === old) return;
    if (await attempt(() => api.rename(where, path, join(this.cwd, name)))) await this.refresh(name);
  }

  private async remove() {
    const where = this.o.where();
    const paths = this.selection;
    if (where === undefined || !paths.length) return;
    const names = paths.slice(0, 8).map((p) => `• ${p.split("/").pop()}`);
    if (paths.length > 8) names.push(tr(`… and ${paths.length - 8} more`, `… và ${paths.length - 8} mục khác`));
    const note = where ? tr("Deleting on the server is permanent and cannot be undone.", "Xoá trên server là vĩnh viễn, không khôi phục được.") : tr("The items will be moved to the trash.", "Các mục sẽ vào thùng rác.");
    if (!(await confirmBox(tr(`Delete ${paths.length} item(s)?`, `Xoá ${paths.length} mục?`), `${names.join("\n")}\n\n${note}`, tr("Delete", "Xoá"), true))) return;
    await attempt(() => api.remove(where, paths));
    await this.refresh();
  }

  private async permissions(e: Entry) {
    const where = this.o.where();
    if (where === undefined) return;
    const octal = h("input", { value: e.mode.toString(8).padStart(3, "0"), maxLength: 4, pattern: "[0-7]{3,4}", style: "width:80px" });
    const boxes: HTMLInputElement[] = [];
    const sync = () => {
      const mode = parseInt(octal.value, 8) || 0;
      boxes.forEach((b) => (b.checked = !!(mode & Number(b.value))));
    };
    const fromBoxes = () => {
      const special = (parseInt(octal.value, 8) || 0) & 0o7000;
      const mode = boxes.reduce((m, b) => m | (b.checked ? Number(b.value) : 0), special);
      octal.value = mode.toString(8).padStart(3, "0");
    };
    const box = (value: number) => {
      const b = h("input", { type: "checkbox", value: String(value), onchange: fromBoxes });
      boxes.push(b);
      return h("td", {}, b);
    };
    const row = (label: string, shift: number) =>
      h("tr", {}, h("th", {}, label), box(4 << shift), box(2 << shift), box(1 << shift));
    const table = h(
      "table",
      { class: "perms" },
      h("tr", {}, h("th"), h("th", {}, tr("Read", "Đọc")), h("th", {}, tr("Write", "Ghi")), h("th", {}, tr("Execute", "Chạy"))),
      row(tr("Owner", "Chủ sở hữu"), 6),
      row(tr("Group", "Nhóm"), 3),
      row(tr("Others", "Người khác"), 0),
    );
    octal.addEventListener("input", sync);
    sync();
    const mode = await modal({
      title: tr(`Permissions: ${e.name}`, `Quyền truy cập: ${e.name}`),
      body: [table, field(tr("Octal", "Dạng số"), octal)],
      value: () => parseInt(octal.value, 8),
    });
    if (mode === null) return;
    await attempt(() => api.chmod(where, join(this.cwd, e.name), mode));
    await this.refresh();
  }
}
