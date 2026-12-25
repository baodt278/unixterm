//! SSH connections: checking the host key, logging in, the interactive shell, following the folder.

use crate::{
    config,
    lang::tr,
    monitor,
    sftp::Sftp,
    trf,
    tunnel::{RemoteMap, Tunnels},
};
use anyhow::{anyhow, bail, Context, Result};
use futures::future::BoxFuture;
use russh::{
    client::{
        self, AuthResult, ChannelOpenHandle, Handle, KeyboardInteractiveAuthResponse as Kbd, Msg,
    },
    keys::{
        agent::{client::AgentClient, AgentIdentity},
        known_hosts::{known_host_keys, learn_known_hosts},
        Algorithm, HashAlg, PrivateKey, PrivateKeyWithHashAlg, PublicKey, PublicKeyOrCertificate,
    },
    Channel, ChannelMsg, ChannelOpenFailure, MethodKind, MethodSet,
};
use serde::Deserialize;
use serde_json::{json, Value};
use std::{
    collections::HashMap,
    sync::{
        atomic::{AtomicBool, AtomicI64, AtomicU64, Ordering::SeqCst},
        Arc, Mutex,
    },
    time::{Duration, Instant},
};
use tokio::{
    io::{AsyncRead, AsyncWrite},
    net::TcpStream,
    sync::{mpsc, oneshot, Notify, OnceCell},
};

/// The way events reach the window. A trait, so that tests need no window.
pub trait Ui: Send + Sync {
    fn emit(&self, event: &str, payload: Value);
}

pub type Output = Arc<dyn Fn(Vec<u8>) + Send + Sync>;

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Params {
    pub host: String,
    pub port: u16,
    pub user: String,
    /// "auto" | "password" | "key"
    pub auth: String,
    #[serde(default)]
    pub key_path: String,
    /// false: only SFTP, no shell
    pub shell: bool,
    pub cols: u32,
    pub rows: u32,
    /// The host to go through first (ProxyJump). That host may have a jump host of its own.
    #[serde(default)]
    pub jump: Option<Box<Params>>,
}

impl Params {
    pub fn secret_account(&self) -> String {
        format!("password:{}@{}:{}", self.user, self.host, self.port)
    }
}

#[derive(Deserialize)]
pub struct Reply {
    pub answers: Vec<String>,
    #[serde(default)]
    pub remember: bool,
}

pub enum ShellCmd {
    Data(Vec<u8>),
    Resize(u32, u32),
}

/// The connection to a server, and those to the jump hosts on the way there.
type Opened = (Handle<Client>, Vec<Handle<Client>>);

trait Stream: AsyncRead + AsyncWrite + Unpin + Send {}
impl<T: AsyncRead + AsyncWrite + Unpin + Send> Stream for T {}

/// Bytes sent to the window that xterm has not drawn yet.
#[derive(Default)]
struct Flow {
    pending: AtomicI64,
    wake: Notify,
    closed: AtomicBool,
}
const FLOW_HIGH: i64 = 1 << 20;

pub struct Conn {
    pub handle: Handle<Client>,
    shell: Option<mpsc::UnboundedSender<ShellCmd>>,
    flow: Arc<Flow>,
    sftp: OnceCell<Arc<Sftp>>,
    following: Mutex<bool>,
    pub tunnels: Tunnels,
    pub remote_targets: RemoteMap,
    jumps: Vec<Handle<Client>>,
}

impl Conn {
    pub fn send(&self, cmd: ShellCmd) {
        if let Some(tx) = &self.shell {
            let _ = tx.send(cmd);
        }
    }

    pub fn ack(&self, bytes: i64) {
        self.flow.pending.fetch_sub(bytes, SeqCst);
        self.flow.wake.notify_one();
    }

    pub async fn sftp(&self) -> Result<Arc<Sftp>> {
        self.sftp
            .get_or_try_init(|| async {
                let channel = self.handle.channel_open_session().await?;
                channel.request_subsystem(true, "sftp").await?;
                Ok(Arc::new(Sftp::start(channel.into_stream()).await?))
            })
            .await
            .cloned()
            .map_err(|e: anyhow::Error| {
                e.context(tr(
                    "Could not open SFTP on this server",
                    "Không mở được SFTP trên server này",
                ))
            })
    }
}

pub struct Core {
    pub ui: Box<dyn Ui>,
    pub tmp: Mutex<Option<tempfile::TempDir>>,
    pub transfers: Mutex<HashMap<String, Arc<Notify>>>,
    conns: Mutex<HashMap<String, Arc<Conn>>>,
    connecting: Mutex<HashMap<String, oneshot::Sender<()>>>,
    prompts: Mutex<HashMap<u64, oneshot::Sender<Option<Reply>>>>,
    next_prompt: AtomicU64,
}

/// When a connection is cancelled halfway, the dialog that is asking has to close too.
struct PromptGuard<'a>(&'a Core, u64);
impl Drop for PromptGuard<'_> {
    fn drop(&mut self) {
        if self.0.prompts.lock().unwrap().remove(&self.1).is_some() {
            self.0.ui.emit("prompt-cancel", json!({ "id": self.1 }));
        }
    }
}

impl Core {
    pub fn new(ui: Box<dyn Ui>) -> Arc<Self> {
        Arc::new(Self {
            ui,
            tmp: Default::default(),
            transfers: Default::default(),
            conns: Default::default(),
            connecting: Default::default(),
            prompts: Default::default(),
            next_prompt: AtomicU64::new(1),
        })
    }

    pub fn conn(&self, id: &str) -> Result<Arc<Conn>> {
        self.conns
            .lock()
            .unwrap()
            .get(id)
            .cloned()
            .ok_or_else(|| anyhow!(tr("Session is not connected", "Phiên chưa kết nối")))
    }

    pub async fn sftp(&self, id: &str) -> Result<Arc<Sftp>> {
        self.conn(id)?.sftp().await
    }

    async fn ask(&self, conn: &str, mut body: Value) -> Option<Reply> {
        let id = self.next_prompt.fetch_add(1, SeqCst);
        let (tx, rx) = oneshot::channel();
        self.prompts.lock().unwrap().insert(id, tx);
        let _guard = PromptGuard(self, id);
        body["id"] = json!(id);
        body["conn"] = json!(conn);
        self.ui.emit("prompt", body);
        rx.await.ok().flatten()
    }

    pub fn reply(&self, id: u64, reply: Option<Reply>) {
        if let Some(tx) = self.prompts.lock().unwrap().remove(&id) {
            let _ = tx.send(reply);
        }
    }

    pub fn disconnect(&self, id: &str) {
        // Dropping the sender is enough to cancel a connection in progress.
        self.connecting.lock().unwrap().remove(id);
        if let Some(conn) = self.conns.lock().unwrap().remove(id) {
            conn.flow.closed.store(true, SeqCst);
            conn.flow.wake.notify_one();
            conn.tunnels.stop_all();
            tokio::spawn(async move {
                // From the inside out: jump hosts close last.
                for h in std::iter::once(&conn.handle).chain(conn.jumps.iter().rev()) {
                    let _ = h.disconnect(russh::Disconnect::ByApplication, "", "").await;
                }
            });
        }
    }

    pub async fn connect(self: &Arc<Self>, id: &str, p: Params, out: Output) -> Result<()> {
        self.disconnect(id);
        let (tx, cancelled) = oneshot::channel::<()>();
        self.connecting.lock().unwrap().insert(id.into(), tx);
        let conn = tokio::select! {
            r = self.establish(id, &p, out) => {
                // Remove only our own entry. If it was cancelled, the branch below handles that.
                if self.connecting.lock().unwrap().remove(id).is_none() {
                    bail!(tr("Connection cancelled", "Đã huỷ kết nối"));
                }
                r?
            }
            _ = cancelled => bail!(tr("Connection cancelled", "Đã huỷ kết nối")),
        };
        self.conns.lock().unwrap().insert(id.into(), Arc::new(conn));
        Ok(())
    }

    async fn establish(self: &Arc<Self>, id: &str, p: &Params, out: Output) -> Result<Conn> {
        let flow = Arc::new(Flow::default());
        let remote_targets = RemoteMap::default();
        let shown = p.shell.then(|| (out.clone(), flow.clone()));
        let (handle, jumps) = self
            .open_client(id, p, shown, remote_targets.clone())
            .await?;

        let shell = match p.shell {
            true => Some(self.open_shell(id, &handle, p, out, flow.clone()).await?),
            false => None,
        };
        Ok(Conn {
            handle,
            shell,
            flow,
            sftp: OnceCell::new(),
            following: Mutex::new(false),
            tunnels: Tunnels::default(),
            remote_targets,
            jumps,
        })
    }

    /// Connects and logs in, through the jump hosts if there are any. Also returns the connections to those hosts:
    /// they must stay alive for as long as the main connection is used.
    fn open_client<'a>(
        self: &'a Arc<Self>,
        id: &'a str,
        p: &'a Params,
        out: Option<(Output, Arc<Flow>)>,
        remote_targets: RemoteMap,
    ) -> BoxFuture<'a, Result<Opened>> {
        Box::pin(async move {
            let (stream, jumps) = self.open_stream(id, p).await?;
            let rejected = Arc::new(Mutex::new(None));
            let handler = Client {
                core: self.clone(),
                id: id.into(),
                host: p.host.clone(),
                port: p.port,
                rejected: rejected.clone(),
                out,
                remote_targets,
            };
            let mut handle = client::connect_stream(Arc::new(ssh_config(p)), stream, handler)
                .await
                .map_err(|e| match rejected.lock().unwrap().take() {
                    Some(reason) => anyhow!("{reason}"),
                    None => anyhow!(trf!(
                        "SSH handshake failed: {e}",
                        "Bắt tay SSH thất bại: {e}"
                    )),
                })?;
            self.authenticate(id, &mut handle, p).await?;
            Ok((handle, jumps))
        })
    }

    async fn open_stream(
        self: &Arc<Self>,
        id: &str,
        p: &Params,
    ) -> Result<(Box<dyn Stream>, Vec<Handle<Client>>)> {
        let limit = Duration::from_secs(15);
        let timed_out = || {
            anyhow!(trf!(
                "Timed out connecting to {}:{}",
                "Hết thời gian chờ khi kết nối tới {}:{}",
                p.host,
                p.port
            ))
        };
        let Some(jump) = &p.jump else {
            let connecting = TcpStream::connect((p.host.as_str(), p.port));
            let stream = tokio::time::timeout(limit, connecting)
                .await
                .map_err(|_| timed_out())?
                .map_err(|e| anyhow!("{} ({}:{})", explain_io(&e), p.host, p.port))?;
            let _ = stream.set_nodelay(true);
            return Ok((Box::new(stream), vec![]));
        };
        let (via, mut jumps) = self
            .open_client(id, jump, None, RemoteMap::default())
            .await
            .map_err(|e| {
                anyhow!(trf!(
                    "Jump host {}: {e:#}",
                    "Máy trung gian {}: {e:#}",
                    jump.host
                ))
            })?;
        let opening = via.channel_open_direct_tcpip(&p.host, p.port as u32, "127.0.0.1", 0);
        let channel = tokio::time::timeout(limit, opening)
            .await
            .map_err(|_| timed_out())?
            .map_err(|e| {
                anyhow!(trf!(
                    "Jump host {} could not reach {}:{}: {e}",
                    "Máy trung gian {} không nối được tới {}:{}: {e}",
                    jump.host,
                    p.host,
                    p.port
                ))
            })?;
        jumps.push(via);
        Ok((Box::new(channel.into_stream()), jumps))
    }

    async fn open_shell(
        self: &Arc<Self>,
        id: &str,
        handle: &Handle<Client>,
        p: &Params,
        out: Output,
        flow: Arc<Flow>,
    ) -> Result<mpsc::UnboundedSender<ShellCmd>> {
        let channel = handle.channel_open_session().await?;
        if let Ok(lang) = std::env::var("LANG") {
            channel.set_env(false, "LANG", lang).await?;
        }
        channel
            .request_pty(false, "xterm-256color", p.cols, p.rows, 0, 0, &[])
            .await?;
        channel.request_shell(false).await?;
        let (mut reader, writer) = channel.split();
        let (tx, mut rx) = mpsc::unbounded_channel();

        tokio::spawn(async move {
            while let Some(cmd) = rx.recv().await {
                let r = match cmd {
                    ShellCmd::Data(d) => writer.data_bytes(d).await,
                    ShellCmd::Resize(c, r) => writer.window_change(c, r, 0, 0).await,
                };
                if r.is_err() {
                    break;
                }
            }
        });

        let (core, id) = (Arc::downgrade(self), id.to_string());
        tokio::spawn(async move {
            let mut exit = None;
            while let Some(msg) = reader.wait().await {
                match msg {
                    ChannelMsg::Data { data } | ChannelMsg::ExtendedData { data, .. } => {
                        flow.pending.fetch_add(data.len() as i64, SeqCst);
                        out(data.to_vec());
                        // The server sends faster than the window draws: stop reading, or memory keeps growing.
                        while flow.pending.load(SeqCst) > FLOW_HIGH {
                            flow.wake.notified().await;
                            if flow.closed.load(SeqCst) {
                                return;
                            }
                        }
                    }
                    ChannelMsg::ExitStatus { exit_status } => exit = Some(exit_status),
                    ChannelMsg::Close => break,
                    _ => {}
                }
            }
            if let Some(core) = core.upgrade() {
                core.ui.emit("closed", json!({ "conn": id, "exit": exit }));
            }
        });
        Ok(tx)
    }

    async fn authenticate(&self, id: &str, h: &mut Handle<Client>, p: &Params) -> Result<()> {
        let mut methods = match h.authenticate_none(&p.user).await? {
            AuthResult::Success => return Ok(()),
            AuthResult::Failure {
                remaining_methods, ..
            } => remaining_methods,
        };

        if p.auth != "password" && methods.contains(&MethodKind::PublicKey) {
            match self.try_keys(id, h, p).await? {
                None => return Ok(()),
                Some(remaining) => methods = remaining,
            }
        }

        let account = p.secret_account();
        let mut saved = config::secret_get(&account).await;
        let mut error: Option<&str> = None;
        let mut password_accepted = false;
        for _ in 0..4 {
            let from_saved = saved.is_some();
            let mut remember = None;
            let result = if methods.contains(&MethodKind::Password) && !password_accepted {
                let password = match saved.take() {
                    Some(s) => s,
                    None => {
                        let body = json!({ "kind": "password", "user": p.user, "host": p.host, "error": error });
                        let mut r = self.ask(id, body).await.ok_or_else(cancelled)?;
                        let password = r.answers.pop().unwrap_or_default();
                        remember = r.remember.then(|| password.clone());
                        password
                    }
                };
                h.authenticate_password(&p.user, password).await
            } else if methods.contains(&MethodKind::KeyboardInteractive) {
                self.keyboard_interactive(id, h, p, &mut saved, &mut remember, error)
                    .await?
            } else {
                bail!(trf!("The server refused the login. {}", "Server từ chối đăng nhập. {}", describe_methods(&methods)));
            }
            .context(tr("The server closed the connection during login (possibly too many failed attempts)", "Server đã đóng kết nối khi đăng nhập (có thể do sai quá nhiều lần)"))?;

            // Save as soon as the password is accepted, even when the server still wants a second step.
            let accepted = matches!(
                result,
                AuthResult::Success
                    | AuthResult::Failure {
                        partial_success: true,
                        ..
                    }
            );
            if let (true, Some(secret)) = (accepted, remember) {
                if let Err(e) = config::secret_set(&account, &secret).await {
                    self.ui.emit(
                        "notice",
                        json!({ "text": trf!("Could not save the password to the keyring: {e}", "Không lưu được mật khẩu vào Keyring: {e}") }),
                    );
                }
            }
            match result {
                AuthResult::Success => return Ok(()),
                AuthResult::Failure {
                    remaining_methods,
                    partial_success,
                } => {
                    methods = remaining_methods;
                    password_accepted |= partial_success;
                    error = match (partial_success, from_saved) {
                        (true, _) => None,
                        (_, true) => Some(tr(
                            "The saved password no longer works.",
                            "Mật khẩu đã lưu không còn đúng.",
                        )),
                        _ => Some(tr(
                            "Wrong password, please try again.",
                            "Sai mật khẩu, vui lòng thử lại.",
                        )),
                    };
                }
            }
        }
        bail!(tr(
            "Login failed: too many wrong passwords",
            "Đăng nhập thất bại: sai mật khẩu quá nhiều lần"
        ))
    }

    /// None when logged in, Some(methods) when another way is needed.
    async fn try_keys(
        &self,
        id: &str,
        h: &mut Handle<Client>,
        p: &Params,
    ) -> Result<Option<MethodSet>> {
        let hash = h.best_supported_rsa_hash().await?.flatten();
        let mut remaining = MethodSet::empty();
        // OpenSSH hangs up after 6 tries by default. Leave some of them for the password.
        let mut budget = 4;

        if p.auth == "key" {
            let key = self.load_key(id, &p.key_path).await?;
            let r = h
                .authenticate_publickey(&p.user, PrivateKeyWithHashAlg::new(Arc::new(key), hash))
                .await?;
            return Ok(match r {
                AuthResult::Success => None,
                AuthResult::Failure {
                    remaining_methods, ..
                } => Some(remaining_methods),
            });
        }

        let mut seen: Vec<PublicKey> = vec![];
        if let Ok(mut agent) = AgentClient::connect_env().await {
            for identity in agent.request_identities().await.unwrap_or_default() {
                let AgentIdentity::PublicKey { key, .. } = identity else {
                    continue;
                };
                if budget == 0 {
                    break;
                }
                budget -= 1;
                let hash = hash.filter(|_| is_rsa(&key.algorithm()));
                match h
                    .authenticate_publickey_with(&p.user, key.clone(), hash, &mut agent)
                    .await
                {
                    Ok(AuthResult::Success) => return Ok(None),
                    Ok(AuthResult::Failure {
                        remaining_methods,
                        partial_success,
                    }) => {
                        remaining = remaining_methods;
                        if partial_success {
                            return Ok(Some(remaining));
                        }
                    }
                    Err(_) if h.is_closed() => bail!(tr(
                        "The server closed the connection during login",
                        "Server đã đóng kết nối khi đăng nhập"
                    )),
                    Err(_) => {}
                }
                seen.push(key);
            }
        }
        for name in ["id_ed25519", "id_ecdsa", "id_rsa"] {
            let path = config::expand_home(&format!("~/.ssh/{name}"));
            // The automatic mode skips keys that need a passphrase, so as not to ask one question after another.
            let Ok(key) = russh::keys::load_secret_key(&path, None) else {
                continue;
            };
            if budget == 0
                || seen
                    .iter()
                    .any(|k| k.key_data() == key.public_key().key_data())
            {
                continue;
            }
            budget -= 1;
            match h
                .authenticate_publickey(&p.user, PrivateKeyWithHashAlg::new(Arc::new(key), hash))
                .await?
            {
                AuthResult::Success => return Ok(None),
                AuthResult::Failure {
                    remaining_methods,
                    partial_success,
                } => {
                    remaining = remaining_methods;
                    if partial_success {
                        break;
                    }
                }
            }
        }
        if remaining.is_empty() {
            // There was no key to try: ask the server again which ways are left.
            if let AuthResult::Failure {
                remaining_methods, ..
            } = h.authenticate_none(&p.user).await?
            {
                remaining = remaining_methods;
            }
        }
        Ok(Some(remaining))
    }

    async fn load_key(&self, id: &str, path: &str) -> Result<PrivateKey> {
        if path.is_empty() {
            bail!(tr(
                "No key file is set for this session",
                "Phiên này chưa chọn file khoá"
            ));
        }
        let file = config::expand_home(path);
        let text = std::fs::read_to_string(&file).map_err(|e| {
            anyhow!(trf!(
                "Could not read key {path}: {e}",
                "Không đọc được khoá {path}: {e}"
            ))
        })?;
        let first = match russh::keys::decode_secret_key(&text, None) {
            Ok(k) => return Ok(k),
            Err(e) => e,
        };
        if !looks_encrypted(&first, &text) {
            bail!(trf!(
                "Invalid key file {path}: {first}",
                "File khoá {path} không hợp lệ: {first}"
            ));
        }
        let account = format!("passphrase:{}", file.display());
        if let Some(s) = config::secret_get(&account).await {
            if let Ok(k) = russh::keys::decode_secret_key(&text, Some(&s)) {
                return Ok(k);
            }
        }
        let mut error: Option<&str> = None;
        for _ in 0..3 {
            let body = json!({ "kind": "passphrase", "path": path, "error": error });
            let mut r = self.ask(id, body).await.ok_or_else(cancelled)?;
            let pass = r.answers.pop().unwrap_or_default();
            if let Ok(k) = russh::keys::decode_secret_key(&text, Some(&pass)) {
                if r.remember {
                    let _ = config::secret_set(&account, &pass).await;
                }
                return Ok(k);
            }
            error = Some(tr(
                "Wrong passphrase, please try again.",
                "Sai passphrase, vui lòng thử lại.",
            ));
        }
        bail!(trf!(
            "Could not unlock key {path}: wrong passphrase",
            "Không mở được khoá {path}: sai passphrase"
        ))
    }

    async fn keyboard_interactive(
        &self,
        id: &str,
        h: &mut Handle<Client>,
        p: &Params,
        saved: &mut Option<String>,
        remember: &mut Option<String>,
        error: Option<&str>,
    ) -> Result<Result<AuthResult, russh::Error>> {
        let mut step = h
            .authenticate_keyboard_interactive_start(&p.user, None)
            .await;
        loop {
            let (name, instructions, prompts) = match step {
                Err(e) => return Ok(Err(e)),
                Ok(Kbd::Success) => return Ok(Ok(AuthResult::Success)),
                Ok(Kbd::Failure {
                    remaining_methods,
                    partial_success,
                }) => {
                    return Ok(Ok(AuthResult::Failure {
                        remaining_methods,
                        partial_success,
                    }))
                }
                Ok(Kbd::InfoRequest {
                    name,
                    instructions,
                    prompts,
                }) => (name, instructions, prompts),
            };
            let is_password = prompts.len() == 1
                && !prompts[0].echo
                && prompts[0].prompt.to_lowercase().contains("password");
            let answers = if prompts.is_empty() {
                vec![]
            } else if let (true, Some(s)) = (is_password, saved.take()) {
                vec![s]
            } else {
                let body = json!({
                    "kind": "interactive", "user": p.user, "host": p.host, "error": error,
                    "title": name, "text": instructions, "canRemember": is_password,
                    "prompts": prompts.iter().map(|q| json!({ "label": q.prompt, "echo": q.echo })).collect::<Vec<_>>(),
                });
                let r = self.ask(id, body).await.ok_or_else(cancelled)?;
                if is_password && r.remember {
                    *remember = r.answers.first().cloned();
                }
                r.answers
            };
            step = h.authenticate_keyboard_interactive_respond(answers).await;
        }
    }

    /// Tells the window the current folder of the shell each time the user runs `cd`.
    ///
    /// Nothing is put into the shell itself: a separate exec channel looks for the sibling process (same sshd
    /// parent, with a tty) and reads /proc/<pid>/cwd. A server that is not Linux is quietly left alone.
    pub async fn follow(self: &Arc<Self>, id: &str) -> Result<()> {
        const SCRIPT: &str = "exec sh -c '\
            for f in /proc/[0-9]*/stat; do \
              { read -r l <\"$f\"; } 2>/dev/null || continue; \
              set -- ${l##*) }; \
              if [ \"$2\" = \"$PPID\" ] && [ \"$5\" != 0 ]; then d=${f%/stat}; break; fi; \
            done; \
            [ -n \"$d\" ] || exit 0; \
            while p=$(readlink \"$d/cwd\"); do \
              [ \"$p\" = \"$o\" ] || printf \"%s\\n\" \"$p\"; o=$p; sleep 1; \
            done'";
        let conn = self.conn(id)?;
        if conn.shell.is_none() || std::mem::replace(&mut *conn.following.lock().unwrap(), true) {
            return Ok(());
        }
        let id2 = id.to_string();
        self.watch(&conn, SCRIPT, move |core, path| {
            core.ui.emit("cwd", json!({ "conn": id2, "path": path }));
        })
        .await
    }

    /// Sends the CPU, RAM, disk and network numbers of the server to the window every few seconds.
    pub async fn monitor(self: &Arc<Self>, id: &str) -> Result<()> {
        let conn = self.conn(id)?;
        let (id, mut parser) = (id.to_string(), monitor::Parser::default());
        self.watch(&conn, monitor::SCRIPT, move |core, line| {
            if let Some(stats) = parser.line(line, Instant::now()) {
                core.ui.emit("stats", json!({ "conn": id, "stats": stats }));
            }
        })
        .await
    }

    /// Runs a long-lived script on its own channel and handles every line it prints.
    async fn watch(
        self: &Arc<Self>,
        conn: &Conn,
        script: &str,
        mut on_line: impl FnMut(&Core, &str) + Send + 'static,
    ) -> Result<()> {
        let mut channel = conn.handle.channel_open_session().await?;
        channel.exec(false, script).await?;
        let core = Arc::downgrade(self);
        tokio::spawn(async move {
            let mut buf = vec![];
            while let Some(msg) = channel.wait().await {
                let ChannelMsg::Data { data } = msg else {
                    continue;
                };
                buf.extend_from_slice(&data);
                while let Some(end) = buf.iter().position(|b| *b == b'\n') {
                    let line: Vec<u8> = buf.drain(..=end).collect();
                    let Some(core) = core.upgrade() else { return };
                    on_line(&core, &String::from_utf8_lossy(&line[..end]));
                }
            }
        });
        Ok(())
    }
}

fn cancelled() -> anyhow::Error {
    anyhow!(tr("Login cancelled", "Đã huỷ đăng nhập"))
}

fn looks_encrypted(e: &russh::keys::Error, text: &str) -> bool {
    matches!(e, russh::keys::Error::KeyIsEncrypted)
        || text.contains("ENCRYPTED")
        || (text.starts_with("PuTTY-User-Key-File") && !text.contains("Encryption: none"))
}

fn is_rsa(a: &Algorithm) -> bool {
    matches!(a, Algorithm::Rsa { .. })
}

fn same_kind(a: &Algorithm, b: &Algorithm) -> bool {
    a == b || (is_rsa(a) && is_rsa(b))
}

fn ssh_config(p: &Params) -> client::Config {
    let mut config = client::Config::default();
    config.nodelay = true;
    config.keepalive_interval = Some(Duration::from_secs(30));
    // Prefer the kinds of key already in known_hosts, like OpenSSH, so as not to ask again for no reason.
    let known = known_host_keys(&p.host, p.port).unwrap_or_default();
    let mut order = config.preferred.key.to_vec();
    order.sort_by_key(|a| !known.iter().any(|(_, k)| same_kind(&k.algorithm(), a)));
    config.preferred.key = order.into();
    config
}

fn describe_methods(m: &MethodSet) -> String {
    if m.contains(&MethodKind::PublicKey) {
        tr("It only accepts SSH keys and none of yours matched; choose a key file in the session settings.", "Server chỉ nhận khoá SSH và không khoá nào phù hợp; hãy chọn file khoá trong cài đặt phiên.")
            .into()
    } else {
        trf!(
            "Accepted methods: {:?}",
            "Các cách được chấp nhận: {:?}",
            &m[..]
        )
    }
}

fn explain_io(e: &std::io::Error) -> String {
    use std::io::ErrorKind::*;
    match e.kind() {
        ConnectionRefused => tr(
            "Connection refused, check the port and the SSH service",
            "Server từ chối kết nối, kiểm tra lại cổng và dịch vụ SSH",
        )
        .into(),
        HostUnreachable | NetworkUnreachable => tr(
            "Server unreachable, check your network/VPN",
            "Không tới được server, kiểm tra mạng/VPN",
        )
        .into(),
        TimedOut => tr("Timed out", "Hết thời gian chờ").into(),
        _ if e.to_string().contains("lookup") => tr(
            "Could not resolve the host name",
            "Không phân giải được tên máy",
        )
        .into(),
        _ => e.to_string(),
    }
}

pub struct Client {
    core: Arc<Core>,
    id: String,
    host: String,
    port: u16,
    rejected: Arc<Mutex<Option<String>>>,
    out: Option<(Output, Arc<Flow>)>,
    remote_targets: RemoteMap,
}

impl client::Handler for Client {
    type Error = russh::Error;

    /// Someone came to a port the server opened for us (tunnel -R): connect them to the address on this side.
    async fn server_channel_open_forwarded_tcpip(
        &mut self,
        channel: Channel<Msg>,
        _: &str,
        port: u32,
        _: &str,
        _: u32,
        reply: ChannelOpenHandle,
        _: &mut client::Session,
    ) -> Result<(), Self::Error> {
        let target = self.remote_targets.lock().unwrap().get(&port).cloned();
        // Not in the table: drop `reply`, which refuses the visitor.
        if let Some((host, port)) = target {
            tokio::spawn(async move {
                match TcpStream::connect((host.as_str(), port)).await {
                    Ok(mut local) => {
                        reply.accept().await;
                        let mut remote = channel.into_stream();
                        let _ = tokio::io::copy_bidirectional(&mut remote, &mut local).await;
                    }
                    Err(_) => reply.reject(ChannelOpenFailure::ConnectFailed).await,
                }
            });
        }
        Ok(())
    }

    async fn auth_banner(
        &mut self,
        banner: &str,
        _: &mut client::Session,
    ) -> Result<(), Self::Error> {
        if let Some((out, flow)) = &self.out {
            let text = banner
                .replace("\r\n", "\n")
                .replace('\n', "\r\n")
                .into_bytes();
            flow.pending.fetch_add(text.len() as i64, SeqCst);
            out(text);
        }
        Ok(())
    }

    async fn check_server_key(
        &mut self,
        key: &PublicKeyOrCertificate,
    ) -> Result<bool, Self::Error> {
        let key = match key {
            PublicKeyOrCertificate::PublicKey { key, .. } => key.clone(),
            PublicKeyOrCertificate::Certificate(c) => PublicKey::from(c.public_key().clone()),
        };
        let known = known_host_keys(&self.host, self.port);
        let unreadable = known.is_err();
        let known = known.unwrap_or_default();
        if known.iter().any(|(_, k)| k.key_data() == key.key_data()) {
            return Ok(true);
        }
        let fingerprint = key.fingerprint(HashAlg::Sha256).to_string();
        if known
            .iter()
            .any(|(_, k)| same_kind(&k.algorithm(), &key.algorithm()))
        {
            let target = match self.port {
                22 => self.host.clone(),
                port => format!("[{}]:{port}", self.host),
            };
            *self.rejected.lock().unwrap() = Some(trf!(
                "WARNING: the server key has changed, someone may be intercepting the connection!\n\
                 New key: {fingerprint}\n\
                 If you are sure the server was reinstalled, remove the old key with:\n\
                 ssh-keygen -R '{target}'",
                "CẢNH BÁO: khoá của server đã thay đổi, có thể có kẻ đứng giữa!\n\
                 Khoá mới: {fingerprint}\n\
                 Nếu chắc chắn server vừa cài lại, xoá khoá cũ bằng lệnh:\n\
                 ssh-keygen -R '{target}'"
            ));
            return Ok(false);
        }
        let body = json!({
            "kind": "hostkey", "host": self.host, "port": self.port,
            "algorithm": key.algorithm().to_string(), "fingerprint": fingerprint,
            "otherKnown": !known.is_empty(), "unreadable": unreadable,
        });
        if self.core.ask(&self.id, body).await.is_none() {
            *self.rejected.lock().unwrap() = Some(
                tr(
                    "You did not accept the server key",
                    "Bạn đã không chấp nhận khoá của server",
                )
                .into(),
            );
            return Ok(false);
        }
        if let Err(e) = learn_known_hosts(&self.host, self.port, &key) {
            let text = trf!(
                "Could not write ~/.ssh/known_hosts: {e}",
                "Không ghi được ~/.ssh/known_hosts: {e}"
            );
            self.core.ui.emit("notice", json!({ "text": text }));
        }
        Ok(true)
    }
}
