import assert from "node:assert/strict";
import { test } from "node:test";
import { formatSize, formatTime, isUpdateCheckDue, parseAddress, readTarget, TERMINAL_REPLY } from "../src/core.ts";

test("sizes are short and keep one decimal only when small", () => {
  assert.equal(formatSize(0), "0 B");
  assert.equal(formatSize(1023), "1023 B");
  assert.equal(formatSize(1536), "1.5 KB");
  assert.equal(formatSize(20 * 1024 * 1024), "20 MB");
  assert.equal(formatSize(5000 * 1024 ** 4), "5000 TB");
});

test("a file without a date shows none", () => {
  assert.equal(formatTime(0), "");
  assert.match(formatTime(1_700_000_000), /^2023-11-1[45] \d\d:\d\d$/);
});

test("updates are looked for once a day", () => {
  const day = 24 * 3600 * 1000;
  assert.equal(isUpdateCheckDue(0, 5 * day), true);
  assert.equal(isUpdateCheckDue(day, 2 * day - 1), false);
  assert.equal(isUpdateCheckDue(day, 2 * day), true);
});

test("quick connect understands the usual ways to write an address", () => {
  const ssh = (user: string, host: string, port = 22) => ({ kind: "ssh", host, port, user });
  assert.deepEqual(readTarget("root@10.0.0.1"), ssh("root", "10.0.0.1"));
  assert.deepEqual(readTarget(" db.local:2222 "), ssh("", "db.local", 2222));
  assert.deepEqual(readTarget("ssh -p 2222 me@web"), ssh("me", "web", 2222));
  assert.deepEqual(readTarget("ssh -p2222 -l me web"), ssh("me", "web", 2222));
  assert.deepEqual(readTarget("ssh://me@web:2022/"), ssh("me", "web", 2022));
  assert.deepEqual(readTarget("root@[::1]:2200"), ssh("root", "::1", 2200));
  assert.deepEqual(readTarget("sftp me@web"), { kind: "sftp", host: "web", port: 22, user: "me" });
});

test("quick connect refuses what is not an address", () => {
  for (const bad of ["", "root@", "web:0", "web:99999", "web db", "ssh -X web"]) assert.equal(readTarget(bad), null, bad);
});

test("tunnel addresses may leave out the host", () => {
  assert.deepEqual(parseAddress("8080", "127.0.0.1"), ["127.0.0.1", 8080]);
  assert.deepEqual(parseAddress("0.0.0.0:80", "127.0.0.1"), ["0.0.0.0", 80]);
  assert.deepEqual(parseAddress("[::1]:80", "127.0.0.1"), ["::1", 80]);
  for (const bad of ["", "db", "0", "db:70000", "::1:80"]) assert.equal(parseAddress(bad, "x"), null, bad);
});

test("MultiExec passes on keys but not what the terminal answers by itself", () => {
  // Cursor position, kind of terminal, focus, mouse, colour
  for (const reply of ["\x1b[12;40R", "\x1b[?1;2c", "\x1b[>0;276;0c", "\x1b[I", "\x1b[<0;10;5M", "\x1b]11;rgb:0000/0000/0000\x07"])
    assert.match(reply, TERMINAL_REPLY);
  // Letters, Enter, an arrow, Home, F5, Ctrl+Right, pasted text
  for (const key of ["a", "\r", "\x1b", "\x1b[A", "\x1b[H", "\x1b[15~", "\x1b[1;5C", "\x1b[200~ls\x1b[201~"])
    assert.doesNotMatch(key, TERMINAL_REPLY);
});

test("sftp:// opens SFTP, ssh:// opens SSH", () => {
  assert.equal(readTarget("sftp://an@host")?.kind, "sftp");
  assert.equal(readTarget("ssh://an@host:2200")?.kind, "ssh");
  assert.equal(readTarget("sftp an@host")?.kind, "sftp");
});

test("a clock that was set back does not stop the search for updates", () => {
  const day = 24 * 3600 * 1000;
  assert.equal(isUpdateCheckDue(5 * day, day), true);
});
