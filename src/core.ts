import type { Session } from "./api";

/** Plain calculations: no window, no page, no network, so tests can run them directly. */

const DAY_MS = 24 * 3600 * 1000;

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

/** Once a day. A clock that was set back must not stop the checks for good. */
export const isUpdateCheckDue = (lastMs: number, nowMs: number) => nowMs < lastMs || nowMs - lastMs >= DAY_MS;

/** Understands "user@host", "host:2222", "ssh -p 2222 user@host" and "[::1]:22". */
export function readTarget(text: string): Pick<Session, "kind" | "host" | "port" | "user"> | null {
  // sftp://host says the same as sftp host
  const words = text.trim().replace(/^(ssh|sftp):\/\//, "$1 ").split(/\s+/);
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
  return { kind, host, port, user };
}

/** "8080", "0.0.0.0:8080" or "[::1]:8080". */
export function parseAddress(text: string, fallbackHost: string): [string, number] | null {
  const m = /^(?:(?:\[(.+)\]|([^:\s]+)):)?(\d{1,5})$/.exec(text.trim());
  const port = Number(m?.[3]);
  return m && port > 0 && port < 65536 ? [m[1] ?? m[2] ?? fallbackHost, port] : null;
}

/**
 * What xterm itself answers the server (cursor position, kind of terminal, colours, focus), and mouse positions.
 * They go through onData as well, but mean something only to the session that asked, so never pass them to others.
 */
export const TERMINAL_REPLY = /^\x1b(?:\[[?>]?[\d;]*(?:[cnRt]|\$y)|\[[IO]$|\[<|\[M|\]|P)/;
