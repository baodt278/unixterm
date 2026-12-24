import { bind, Live } from "./i18n";

type Child = Node | string | Live | null | undefined | false;

/** Tạo phần tử. Chuỗi luôn vào dạng text node nên tên file từ server không thể chèn HTML. */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...kids: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === false) continue;
    if (k === "class") el.className = v as string;
    else if (k === "style") el.style.cssText = v as string;
    else if (k.startsWith("on")) el.addEventListener(k.slice(2), v as EventListener);
    else if (v instanceof Live) bind(el, (e) => (k in e ? ((e as Record<string, unknown>)[k] = String(v)) : e.setAttribute(k, String(v))));
    else if (k in el) (el as Record<string, unknown>)[k] = v;
    else el.setAttribute(k, String(v));
  }
  for (const c of kids) {
    if (c instanceof Live) {
      const text = document.createTextNode("");
      bind(text, (t) => (t.data = String(c)));
      el.append(text);
    } else if (c) el.append(c);
  }
  return el;
}

const stroke = (d: string) =>
  `<path d="${d}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`;

const ICONS = {
  ssh: `<rect x="2" y="4" width="20" height="16" rx="2.5" fill="#1f2937"/><path d="M6 9l3.5 3L6 15" fill="none" stroke="#6ee787" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/><path d="M12 15.5h5" stroke="#fff" stroke-width="2" stroke-linecap="round"/>`,
  sftp: `<path d="M2 6.5A1.5 1.5 0 013.500 5H9l2 2.500h9.500A1.500 1.500 0 0122 9v9.500a1.500 1.500 0 01-1.500 1.500h-17A1.500 1.500 0 012 18.500z" fill="#f59e0b"/><path d="M9 17.500v-6m0 0l-2.300 2.300M9 11.500l2.300 2.300M15 11.500v6m0 0l-2.300-2.300m2.300 2.300l2.300-2.300" fill="none" stroke="#fff" stroke-width="1.700" stroke-linecap="round" stroke-linejoin="round"/>`,
  add: `<rect x="2" y="3" width="17" height="14" rx="2" fill="#2563eb"/><rect x="4" y="5" width="13" height="10" rx="1" fill="#bfdbfe"/><path d="M7 20.500h7" stroke="#64748b" stroke-width="2" stroke-linecap="round"/><circle cx="18" cy="17" r="5" fill="#16a34a"/><path d="M18 14.500v5M15.500 17h5" stroke="#fff" stroke-width="1.800" stroke-linecap="round"/>`,
  import: `<path d="M5 2h9l5 5v14a1 1 0 01-1 1H5a1 1 0 01-1-1V3a1 1 0 011-1z" fill="#e2e8f0" stroke="#64748b"/><path d="M11.500 8v8m0 0l-3-3m3 3l3-3" fill="none" stroke="#2563eb" stroke-width="2.200" stroke-linecap="round" stroke-linejoin="round"/>`,
  sidebar: `<rect x="2" y="4" width="20" height="16" rx="2" fill="#e2e8f0" stroke="#64748b"/><rect x="3" y="5" width="6.500" height="14" fill="#38bdf8"/>`,
  transfer: `<circle cx="12" cy="12" r="10" fill="#0d9488"/><path d="M9 17V7m0 0L6 10m3-3l3 3M15 7v10m0 0l-3-3m3 3l3-3" fill="none" stroke="#fff" stroke-width="1.800" stroke-linecap="round" stroke-linejoin="round"/>`,
  multi: `<rect x="2" y="3" width="9" height="8" rx="1.500" fill="#1f2937"/><rect x="13" y="3" width="9" height="8" rx="1.500" fill="#1f2937"/><rect x="2" y="13" width="9" height="8" rx="1.500" fill="#1f2937"/><rect x="13" y="13" width="9" height="8" rx="1.500" fill="#1f2937"/><path d="M4 5.500l2 1.500-2 1.500M15 5.500l2 1.500-2 1.500M4 15.500l2 1.500-2 1.500M15 15.500l2 1.500-2 1.500" fill="none" stroke="#6ee787" stroke-width="1.400" stroke-linecap="round" stroke-linejoin="round"/>`,
  look: `<path d="M12 2.500a9.500 9.500 0 100 19c1.500 0 2.200-1 2.200-2.100 0-1.400-1-1.700-1-2.900 0-1 .8-1.700 1.900-1.700h2.400a4 4 0 004-4c0-4.700-4.300-8.300-9.500-8.300z" fill="#f1f5f9" stroke="#64748b"/><circle cx="7" cy="12" r="1.700" fill="#e95420"/><circle cx="9.500" cy="7.500" r="1.700" fill="#f59e0b"/><circle cx="14.500" cy="7" r="1.700" fill="#16a34a"/><circle cx="17.700" cy="10.700" r="1.700" fill="#2563eb"/>`,
  tunnel: `<path d="M2 18a10 10 0 0120 0z" fill="#94a3b8"/><path d="M6 18a6 6 0 0112 0z" fill="#1f2937"/><path d="M1.500 18.500h21" stroke="#475569" stroke-width="2" stroke-linecap="round"/><path d="M8.500 15.500h6m0 0l-2-2m2 2l-2 2" fill="none" stroke="#6ee787" stroke-width="1.500" stroke-linecap="round" stroke-linejoin="round"/>`,
  macro: `<path d="M13 2L4 14h6l-1 8 9-12h-6z" fill="#f59e0b"/>`,
  play: `<path d="M7 4.500v15l12-7.500z" fill="#16a34a"/>`,
  settings: `<circle cx="12" cy="12" r="6" fill="none" stroke="#64748b" stroke-width="4.500"/><path d="M12 1.500v4M12 18.500v4M1.500 12h4M18.500 12h4M4.600 4.600l2.800 2.800M16.600 16.600l2.800 2.800M4.600 19.400l2.800-2.800M16.600 7.400l2.800-2.800" stroke="#64748b" stroke-width="3"/>`,
  help: `<circle cx="12" cy="12" r="10" fill="#2563eb"/><path d="M9.200 9.300a2.900 2.900 0 115 2c-1 .9-2.100 1.400-2.100 2.900" fill="none" stroke="#fff" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="17.500" r="1.300" fill="#fff"/>`,
  exit: `<circle cx="12" cy="12" r="10" fill="#dc2626"/><path d="M12 6v6M8 8.500a5.500 5.500 0 108 0" fill="none" stroke="#fff" stroke-width="2.200" stroke-linecap="round"/>`,
  home: `<path d="M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z" fill="#e95420"/>`,
  folder: `<path d="M2 6.500A1.500 1.500 0 013.500 5H9l2 2.500h9.500A1.500 1.500 0 0122 9v9.500a1.500 1.500 0 01-1.500 1.500h-17A1.500 1.500 0 012 18.500z" fill="#fbbf24"/><path d="M2 10h20v8.500a1.500 1.500 0 01-1.500 1.500h-17A1.500 1.500 0 012 18.500z" fill="#fcd34d"/>`,
  file: `<path d="M5 2h9l5 5v14a1 1 0 01-1 1H5a1 1 0 01-1-1V3a1 1 0 011-1z" fill="#fff" stroke="#94a3b8" stroke-width="1.300"/><path d="M14 2v5h5M7.500 12h8M7.500 15h8M7.500 18h5" fill="none" stroke="#94a3b8" stroke-width="1.300"/>`,
  up: stroke("M12 20V5m0 0l-6 6m6-6l6 6"),
  refresh: stroke("M20 11a8 8 0 10-2 6m2-12v6h-6"),
  upload: stroke("M12 16V4m0 0L7 9m5-5l5 5M4 20h16"),
  download: stroke("M12 4v12m0 0l-5-5m5 5l5-5M4 20h16"),
  newFolder: stroke("M3 7a1 1 0 011-1h5l2 2h8a1 1 0 011 1v9a1 1 0 01-1 1H4a1 1 0 01-1-1zM12 10.500v5M9.500 13h5"),
  newFile: stroke("M6 3h8l4 4v13a1 1 0 01-1 1H6a1 1 0 01-1-1V4a1 1 0 011-1zM12 10v6M9 13h6"),
  trash: stroke("M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"),
  eye: stroke("M2 12s4-7 10-7 10 7 10 7-4 7-10 7-10-7-10-7zM12 9a3 3 0 100 6 3 3 0 000-6z"),
  minimize: stroke("M7 12h10"),
  maximize: stroke("M7 7h10v10H7z"),
  restore: stroke("M6 9.500h8.500V18H6zM9.500 9.500V6H18v8.500h-3.500"),
  close: stroke("M6 6l12 12M18 6L6 18"),
  chevron: stroke("M9 6l6 6-6 6"),
  search: stroke("M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l5 5"),
};
export type IconName = keyof typeof ICONS;

export function icon(name: IconName, size = 16): HTMLElement {
  const el = h("span", { class: "icon", style: `width:${size}px;height:${size}px` });
  el.innerHTML = `<svg viewBox="0 0 24 24" width="${size}" height="${size}">${ICONS[name]}</svg>`;
  return el;
}

export function formatSize(n: number): string {
  if (n < 1024) return `${n} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let i = -1;
  do {
    n /= 1024;
    i++;
  } while (n >= 1024 && i < units.length - 1);
  return `${n.toFixed(n < 10 ? 1 : 0)} ${units[i]}`;
}

export function formatTime(seconds: number): string {
  if (!seconds) return "";
  const d = new Date(seconds * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}
