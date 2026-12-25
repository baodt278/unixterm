import { Channel, invoke } from "@tauri-apps/api/core";

export interface Session {
  id: string;
  name: string;
  folder: string;
  kind: "ssh" | "sftp";
  host: string;
  port: number;
  user: string;
  auth: "auto" | "password" | "key";
  keyPath: string;
  lastUsed?: number;
  /** Jump host: "user@host:port", the name of a saved session, or several of them separated by commas. */
  jump?: string;
  tunnels?: Tunnel[];
}

export interface Tunnel {
  id: string;
  kind: "local" | "remote" | "socks";
  listenHost: string;
  listenPort: number;
  targetHost: string;
  targetPort: number;
  /** Starts by itself when the session connects. */
  enabled: boolean;
}

export interface Macro {
  id: string;
  name: string;
  text: string;
  enter: boolean;
}

/** One hop of a connection, as sent to Rust; `jump` is the hop to go through before it. */
export interface Hop extends Pick<Session, "host" | "port" | "user" | "auth" | "keyPath"> {
  shell: boolean;
  cols: number;
  rows: number;
  jump: Hop | null;
}

export interface Stats {
  cpu: number | null;
  memUsed: number;
  memTotal: number;
  diskUsed: number;
  diskTotal: number;
  rx: number | null;
  tx: number | null;
  load: string;
  uptime: number;
}

export type Imported = Pick<Session, "name" | "host" | "port" | "user" | "keyPath" | "folder"> & { jump: string; sftp: boolean };

export interface Entry {
  name: string;
  dir: boolean;
  link: boolean;
  size: number;
  mtime: number;
  mode: number;
}

/** null: this computer; a string: the id of an SSH connection. */
export type Where = string | null;

export interface PromptEvent {
  id: number;
  conn: string;
  kind: "password" | "passphrase" | "interactive" | "hostkey";
  user?: string;
  host?: string;
  port?: number;
  path?: string;
  error?: string | null;
  title?: string;
  text?: string;
  canRemember?: boolean;
  prompts?: { label: string; echo: boolean }[];
  algorithm?: string;
  fingerprint?: string;
  otherKnown?: boolean;
  unreadable?: boolean;
}

export interface Update {
  version: string;
  page: string;
  size: number;
}

/** Every call to the Rust side, and nowhere else. tools/check_app.py compares this list with main.rs. */
export const api = {
  loadConfig: () => invoke<Record<string, unknown>>("load_config"),
  saveConfig: (config: unknown) => invoke<void>("save_config", { config }),
  setLanguage: (lang: string) => invoke<void>("set_language", { lang }),
  settingChoices: () =>
    invoke<{ fonts: string[]; editors: { id: string; name: string }[]; defaultEditor: string | null }>("setting_choices"),
  importSshConfig: () => invoke<Imported[]>("import_ssh_config"),
  importMobaxterm: (path: string) => invoke<Imported[]>("import_mobaxterm", { path }),
  readText: (path: string) => invoke<string>("read_text", { path }),
  updateCheck: () => invoke<Update | null>("update_check"),
  updateApply: () => invoke<void>("update_apply"),
  relaunch: () => invoke<void>("relaunch"),
  environment: () => invoke<{ version: string; user: string; home: string; downloads: string }>("environment"),
  forgetPassword: (s: Session) =>
    invoke<void>("forget_password", { user: s.user, host: s.host, port: s.port }),

  connect(
    id: string,
    s: Session,
    jump: Hop | null,
    size: { cols: number; rows: number },
    onData: (d: Uint8Array) => void,
  ) {
    const output = new Channel<ArrayBuffer | number[]>();
    output.onmessage = (m) => onData(new Uint8Array(m));
    const { host, port, user, auth, keyPath, kind } = s;
    const params = { host, port, user, auth, keyPath, shell: kind === "ssh", ...size, jump };
    return invoke<void>("connect", { id, params, output });
  },
  disconnect: (id: string) => invoke<void>("disconnect", { id }),
  promptReply: (id: number, reply: { answers: string[]; remember: boolean } | null) =>
    invoke<void>("prompt_reply", { id, reply }),
  termWrite: (id: string, data: string, binary: boolean) =>
    invoke<void>("term_write", { id, data, binary }),
  termResize: (id: string, cols: number, rows: number) =>
    invoke<void>("term_resize", { id, cols, rows }),
  termAck: (id: string, bytes: number) => invoke<void>("term_ack", { id, bytes }),
  monitor: (id: string) => invoke<void>("monitor", { id }),
  tunnelStart: (conn: string, tunnel: Tunnel) => invoke<void>("tunnel_start", { conn, tunnel }),
  tunnelStop: (conn: string, id: string) => invoke<void>("tunnel_stop", { conn, id }),
  tunnelList: (conn: string) => invoke<string[]>("tunnel_list", { conn }),
  follow: (id: string) => invoke<void>("follow", { id }),

  realpath: (conn: Where, path: string) => invoke<string>("fs_realpath", { conn, path }),
  list: (conn: Where, path: string) => invoke<Entry[]>("fs_list", { conn, path }),
  mkdir: (conn: Where, path: string) => invoke<void>("fs_mkdir", { conn, path }),
  touch: (conn: Where, path: string) => invoke<void>("fs_touch", { conn, path }),
  rename: (conn: Where, from: string, to: string) => invoke<void>("fs_rename", { conn, from, to }),
  chmod: (conn: Where, path: string, mode: number) =>
    invoke<void>("fs_chmod", { conn, path, mode }),
  remove: (conn: Where, paths: string[]) => invoke<void>("fs_delete", { conn, paths }),
  openFile: (conn: Where, path: string, system: boolean, editor: string) =>
    invoke<void>("open_file", { conn, path, system, editor }),
  upload: (conn: string, id: string, locals: string[], dest: string) =>
    invoke<void>("upload", { conn, id, locals, dest }),
  download: (conn: string, id: string, remotes: string[], dest: string) =>
    invoke<void>("download", { conn, id, remotes, dest }),
  cancelTransfer: (id: string) => invoke<void>("cancel_transfer", { id }),

  saveText: (path: string, text: string) => invoke<void>("save_text", { path, text }),
  clipboardWrite: (text: string, primaryOnly = false) =>
    invoke<void>("clipboard_write", { text, primaryOnly }),
  clipboardRead: () => invoke<string>("clipboard_read"),
};
