import { listen } from "@tauri-apps/api/event";
import { api, type PromptEvent } from "./api";
import { h } from "./dom";
import { tr } from "./i18n";
import { check, field, modal } from "./ui";

/** Answers what the Rust side asks while logging in: host key, password, passphrase, one-time code. */
export function answerPrompts() {
  const open = new Map<number, () => void>();
  void listen<{ id: number }>("prompt-cancel", ({ payload }) => open.get(payload.id)?.());
  void listen<PromptEvent>("prompt", async ({ payload: p }) => {
    const reply = await (p.kind === "hostkey" ? askHostKey : askSecrets)(p, (close) => open.set(p.id, close));
    open.delete(p.id);
    await api.promptReply(p.id, reply);
  });
}

type Bind = (close: () => void) => void;

function askHostKey(p: PromptEvent, bind: Bind) {
  const notes = [
    p.otherKnown && tr("Note: ~/.ssh/known_hosts lists a different type of key for this server.", "Lưu ý: server này từng dùng một loại khoá khác trong ~/.ssh/known_hosts."),
    p.unreadable && tr("Note: ~/.ssh/known_hosts could not be read, so earlier keys cannot be compared.", "Lưu ý: không đọc được ~/.ssh/known_hosts nên không thể đối chiếu khoá cũ."),
  ].filter(Boolean) as string[];
  return modal({
    title: tr("First connection to this server", "Lần đầu kết nối tới server này"),
    ok: tr("Trust and connect", "Tin tưởng và kết nối"),
    bind,
    body: [
      h("p", {}, tr("The host ", "Máy chủ "), h("b", {}, `${p.host}:${p.port}`), tr(" is not in your trusted list yet. Key fingerprint:", " chưa có trong danh sách đã tin tưởng. Vân tay khoá:")),
      h("code", { class: "fingerprint" }, `${p.algorithm}\n${p.fingerprint}`),
      ...notes.map((n) => h("p", { class: "error-text" }, n)),
      h("p", { class: "muted" }, tr("If this is your server, the key is saved to ~/.ssh/known_hosts and you will not be asked again.", "Nếu đúng server của bạn, khoá sẽ được lưu vào ~/.ssh/known_hosts và lần sau không hỏi lại.")),
    ],
    value: () => ({ answers: [], remember: false }),
  });
}

function askSecrets(p: PromptEvent, bind: Bind) {
  const texts = {
    password: { title: tr(`Password for ${p.user}@${p.host}`, `Mật khẩu cho ${p.user}@${p.host}`), label: tr("Password", "Mật khẩu"), save: tr("Remember password (stored in the keyring)", "Nhớ mật khẩu (lưu trong Keyring)") },
    passphrase: { title: tr("Unlock private key", "Mở khoá riêng"), label: "Passphrase", save: tr("Remember passphrase (stored in the keyring)", "Nhớ passphrase (lưu trong Keyring)") },
    interactive: { title: p.title || tr(`Authenticate ${p.user}@${p.host}`, `Xác thực ${p.user}@${p.host}`), label: "", save: tr("Remember password (stored in the keyring)", "Nhớ mật khẩu (lưu trong Keyring)") },
    hostkey: { title: "", label: "", save: "" },
  }[p.kind];
  const asks = p.prompts ?? [{ label: texts.label, echo: false }];
  const inputs = asks.map((a) => h("input", { type: a.echo ? "text" : "password", autocomplete: "off" }));
  const remember = check(texts.save, false);
  return modal({
    title: texts.title,
    ok: tr("Log in", "Đăng nhập"),
    bind,
    body: [
      p.error ? h("p", { class: "error-text" }, p.error) : "",
      p.kind === "passphrase" ? h("p", { class: "muted" }, p.path ?? "") : "",
      p.text ? h("p", { class: "pre" }, p.text) : "",
      ...asks.map((a, i) => field(a.label.replace(/:\s*$/, ""), inputs[i])),
      p.canRemember !== false ? remember.el : "",
    ].filter(Boolean) as Node[],
    value: () => ({ answers: inputs.map((i) => i.value), remember: remember.input.checked }),
  });
}
