import type { Macro } from "./api";
import { h, icon } from "./dom";
import { live, tr } from "./i18n";
import { changed, onChange, store } from "./store";
import { check, confirmBox, field, menu, modal } from "./ui";

async function editMacro(m: Macro, isNew: boolean): Promise<Macro | null> {
  const name = h("input", { value: m.name, required: true, placeholder: tr("Restart nginx", "Khởi động lại nginx") });
  const text = h("textarea", { value: m.text, required: true, rows: 5, spellcheck: false, placeholder: "sudo systemctl restart nginx" });
  const enter = check(tr("Press Enter at the end (run immediately)", "Tự nhấn Enter ở cuối (chạy ngay)"), m.enter);
  return modal<Macro>({
    title: isNew ? tr("New macro", "Lệnh mẫu mới") : tr("Edit macro", "Sửa lệnh mẫu"),
    ok: tr("Save", "Lưu"),
    body: [field(tr("Name", "Tên"), name), field(tr("Commands", "Lệnh"), text), enter.el],
    value: () => ({ ...m, name: name.value.trim(), text: text.value, enter: enter.input.checked }),
  });
}

/** The macros in the sidebar. A double click types one into the open session (and those in MultiExec). */
export function macroList(run: (m: Macro) => void) {
  const list = h("div", { class: "tree", tabIndex: 0 });

  const edit = async (m: Macro, isNew: boolean) => {
    const edited = await editMacro(m, isNew);
    if (!edited) return;
    store.macros = isNew ? [...store.macros, edited] : store.macros.map((x) => (x.id === m.id ? edited : x));
    changed();
  };
  const create = () => edit({ id: crypto.randomUUID(), name: "", text: "", enter: true }, true);

  const draw = () =>
    list.replaceChildren(
      ...store.macros.map((m) =>
        h(
          "div",
          {
            class: "node macro",
            title: m.text,
            ondblclick: () => run(m),
            oncontextmenu: (e: MouseEvent) => {
              e.stopPropagation();
              menu(e, [
                { label: tr("Run", "Chạy"), icon: "play", run: () => run(m) },
                { label: tr("Edit…", "Sửa…"), run: () => edit(m, false) },
                "-",
                {
                  label: tr("Delete", "Xoá"),
                  icon: "trash",
                  danger: true,
                  run: async () => {
                    if (!(await confirmBox(tr("Delete macro?", "Xoá lệnh mẫu?"), m.name, tr("Delete", "Xoá"), true))) return;
                    store.macros = store.macros.filter((x) => x.id !== m.id);
                    changed();
                  },
                },
              ]);
            },
          },
          h("button", { class: "flat", title: tr("Run", "Chạy"), onclick: () => run(m), ondblclick: (e: Event) => e.stopPropagation() }, icon("play", 16)),
          h("span", {}, m.name, h("small", { class: "muted" }, m.text.split("\n")[0])),
        ),
      ),
      ...(store.macros.length
        ? []
        : [h("p", { class: "empty" }, tr("Save commands you use often, then double-click to run them in the open session.", "Lưu các lệnh hay dùng, rồi nhấp đúp để chạy trong phiên đang mở."))]),
    );
  onChange(draw);
  draw();

  return h(
    "div",
    { class: "sessions" },
    h("div", { class: "pane-tools" }, h("button", { onclick: create }, live("New macro", "Thêm lệnh mẫu"))),
    list,
  );
}
