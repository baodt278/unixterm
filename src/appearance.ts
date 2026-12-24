import { h } from "./dom";
import { tr } from "./i18n";
import { changed, store } from "./store";
import { field, modal } from "./ui";

export type Look = "classic" | "modern" | "flat" | "claude" | "glass";

const looks: [Look, string, () => string][] = [
  ["classic", "Classic", () => tr("Like MobaXterm", "Giống MobaXterm")],
  ["modern", "Modern", () => tr("Rounded cards, soft shadows", "Bo tròn, đổ bóng nhẹ")],
  ["flat", "Flat", () => tr("Solid colors, no borders", "Màu phẳng, không viền")],
  ["claude", "Claude", () => tr("Warm and quiet", "Tông ấm, tối giản")],
  ["glass", "Glass", () => tr("See-through panels", "Kính trong suốt")],
];
/** Glass chỉ có ý nghĩa khi cửa sổ trong suốt, nên chọn nó là tự hạ độ đục. */
const GLASS_OPACITY = 80;
/** Mỗi lần bấm mũi tên đổi 5%. */
const STEP = 5;
const snap = (n: number) => Math.max(50, Math.min(100, Math.round(n / STEP) * STEP));

const mode = () => {
  const { theme } = store.settings;
  if (theme !== "auto") return theme;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
};

export function applyAppearance() {
  const root = document.documentElement;
  root.dataset.look = store.settings.look;
  root.dataset.mode = mode();
  root.style.setProperty("--alpha", `${store.settings.opacity}%`);
  root.toggleAttribute("data-translucent", store.settings.opacity < 100);
}

/** Bấm là thấy ngay trên cửa sổ thật; Huỷ thì trả lại như cũ. */
export async function openAppearance() {
  const s = store.settings;
  const before = { look: s.look, theme: s.theme, opacity: s.opacity };
  s.opacity = snap(s.opacity);
  const opacity = h("input", { type: "number", min: "50", max: "100", step: String(STEP), required: true });
  const cards = looks.map(([look, name, note]) =>
    h(
      "button",
      { type: "button", class: "look", onclick: () => pick(look) },
      // Mẫu thu nhỏ dùng chính các biến màu của kiểu đó.
      h("div", { class: "swatch", "data-look": look }, h("i", { class: "sw-bar" }), h("i", { class: "sw-side" }), h("i", { class: "sw-term" }, "$ _")),
      h("b", {}, name),
      h("small", {}, note()),
    ),
  );
  const modeButton = (m: typeof s.theme, text: string) =>
    h("button", { type: "button", onclick: () => ((s.theme = m), show()) }, text);
  const modes = [
    modeButton("light", tr("Light", "Sáng")),
    modeButton("dark", tr("Dark", "Tối")),
    modeButton("auto", tr("Follow system", "Theo hệ thống")),
  ];
  const pick = (look: Look) => {
    if (look === "glass" && s.opacity === 100) s.opacity = GLASS_OPACITY;
    if (look !== "glass" && s.look === "glass" && s.opacity === GLASS_OPACITY) s.opacity = 100;
    s.look = look;
    show();
  };
  const paint = () => {
    cards.forEach((c, i) => {
      c.classList.toggle("on", looks[i][0] === s.look);
      (c.firstChild as HTMLElement).dataset.mode = mode();
    });
    modes.forEach((b, i) => b.classList.toggle("on", ["light", "dark", "auto"][i] === s.theme));
    opacity.value = String(s.opacity);
  };
  const show = () => (paint(), changed());
  opacity.addEventListener("input", () => {
    // Đang gõ dở ("8" của "80") thì chưa áp dụng.
    const n = Number(opacity.value);
    if (n < 50 || n > 100) return;
    s.opacity = n;
    applyAppearance();
  });
  // Gõ tay số lẻ hoặc ngoài khoảng thì đưa về mức gần nhất.
  opacity.addEventListener("change", () => {
    s.opacity = snap(Number(opacity.value) || before.opacity);
    show();
  });
  paint();
  const ok = await modal({
    title: tr("Appearance", "Giao diện"),
    ok: tr("Save", "Lưu"),
    wide: true,
    body: [
      h("div", { class: "looks" }, ...cards),
      field(tr("Mode", "Nền"), h("div", { class: "segments" }, ...modes)),
      field(tr("Opacity (%)", "Độ đục (%)"), opacity),
    ],
    value: () => true,
  });
  if (!ok) Object.assign(s, before);
  changed();
}
