import { api, type Macro, type Session } from "./api";
import type { Look } from "./appearance";
import { setLang, tr, type Lang } from "./i18n";
import { toast } from "./ui";

const defaults = {
  lang: "en" as Lang,
  look: "classic" as Look,
  theme: "light" as "auto" | "light" | "dark",
  /** Percent. Below 100 the desktop shows through. */
  opacity: 100,
  fontSize: 15,
  fontFamily: "",
  scrollback: 10000,
  copyOnSelect: true,
  rightClickPaste: true,
  followCwd: true,
  showHidden: true,
  sidebar: true,
  sidebarWidth: 380,
  /** The session folders that are closed. */
  collapsed: [] as string[],
  editor: "",
  downloadDir: "",
  monitor: true,
  autoUpdate: true,
  lastUpdateCheck: 0,
};
export type Settings = typeof defaults;

export const store = {
  sessions: [] as Session[],
  folders: [] as string[],
  macros: [] as Macro[],
  settings: { ...defaults },
  env: { version: "", user: "", home: "/", downloads: "/" },
};

const listeners = new Set<() => void>();
export const onChange = (f: () => void) => listeners.add(f);

export async function loadStore() {
  store.env = await api.environment();
  const c = await api.loadConfig();
  if (Array.isArray(c.sessions)) store.sessions = c.sessions as Session[];
  if (Array.isArray(c.folders)) store.folders = c.folders as string[];
  if (Array.isArray(c.macros)) store.macros = c.macros as Macro[];
  Object.assign(store.settings, c.settings);
  applyLang();
  if (c.broken)
    toast(tr("The config file was corrupt; it was renamed to config.json.broken and a new one was started.", "File cấu hình bị hỏng, đã đổi tên thành config.json.broken và tạo mới."), "error");
}

function applyLang() {
  if (setLang(store.settings.lang)) void api.setLanguage(store.settings.lang);
}

let timer = 0;
let pending = false;
/** Redraws at once; writing to disk waits so that quick changes are saved together. */
export function changed() {
  applyLang();
  listeners.forEach((f) => f());
  pending = true;
  clearTimeout(timer);
  timer = window.setTimeout(flush, 300);
}

export async function flush() {
  if (!pending) return;
  pending = false;
  const { sessions, folders, macros, settings } = store;
  try {
    await api.saveConfig({ sessions, folders, macros, settings });
  } catch (e) {
    toast(tr(`Could not save settings: ${e}`, `Không lưu được cấu hình: ${e}`), "error");
  }
}
