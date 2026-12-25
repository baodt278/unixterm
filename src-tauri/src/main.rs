#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod app;
mod choices;
mod config;
mod lang;
mod monitor;
mod sftp;
mod ssh;
#[cfg(test)]
mod tests;
mod tunnel;
mod update;

use serde_json::{json, Value};
use sftp::{Direction, Entry};
use ssh::{Core, Params, Reply, ShellCmd, Ui};
use std::{path::PathBuf, process::Command, sync::Arc};
use tauri::{
    ipc::{Channel, InvokeResponseBody},
    AppHandle, Emitter, Manager, RunEvent, State,
};

type Res<T> = Result<T, String>;
type App<'a> = State<'a, Arc<Core>>;

fn err(e: impl Into<anyhow::Error>) -> String {
    format!("{:#}", e.into())
}

struct Window(AppHandle);
impl Ui for Window {
    fn emit(&self, event: &str, payload: Value) {
        let _ = self.0.emit(event, payload);
    }
}

// ---- Settings ----

#[tauri::command]
fn load_config() -> Res<Value> {
    config::load().map_err(err)
}

#[tauri::command]
fn set_language(lang: String) {
    lang::set(&lang);
}

#[tauri::command]
fn save_config(config: Value) -> Res<()> {
    config::save(&config).map_err(err)
}

#[tauri::command]
fn import_ssh_config() -> Res<Vec<config::Imported>> {
    config::import_ssh_config().map_err(err)
}

#[tauri::command]
fn environment() -> Value {
    json!({
        "version": env!("CARGO_PKG_VERSION"),
        "user": std::env::var("USER").unwrap_or_default(),
        "home": dirs::home_dir().unwrap_or_else(|| "/".into()),
        "downloads": dirs::download_dir().or_else(dirs::home_dir),
    })
}

/// Not async on purpose: a plain command runs on the main thread, where GTK has to be called.
#[tauri::command]
fn setting_choices() -> choices::Choices {
    choices::list()
}

#[tauri::command]
async fn forget_password(user: String, host: String, port: u16) -> Res<()> {
    config::secret_delete(&format!("password:{user}@{host}:{port}"))
        .await
        .map_err(err)
}

#[tauri::command]
fn import_mobaxterm(path: PathBuf) -> Res<Vec<config::Imported>> {
    config::import_mobaxterm(&path).map_err(err)
}

#[tauri::command]
async fn read_text(path: PathBuf) -> Res<String> {
    std::fs::read_to_string(path).map_err(err)
}

// ---- Updates ----

#[tauri::command]
async fn update_check() -> Res<Option<update::UpdateInfo>> {
    tokio::task::spawn_blocking(update::check)
        .await
        .map_err(err)?
        .map_err(err)
}

#[tauri::command]
async fn update_apply() -> Res<()> {
    tokio::task::spawn_blocking(update::apply)
        .await
        .map_err(err)?
        .map_err(err)
}

#[tauri::command]
fn relaunch(app: AppHandle) {
    app.request_restart();
}

// ---- SSH sessions ----

#[tauri::command]
async fn connect(
    core: App<'_>,
    id: String,
    params: Params,
    output: Channel<InvokeResponseBody>,
) -> Res<()> {
    let out = Arc::new(move |bytes| {
        let _ = output.send(InvokeResponseBody::Raw(bytes));
    });
    core.connect(&id, params, out).await.map_err(err)
}

#[tauri::command]
async fn disconnect(core: App<'_>, id: String) -> Res<()> {
    core.disconnect(&id);
    Ok(())
}

#[tauri::command]
fn prompt_reply(core: App<'_>, id: u64, reply: Option<Reply>) {
    core.reply(id, reply);
}

#[tauri::command]
fn term_write(core: App<'_>, id: String, data: String, binary: bool) -> Res<()> {
    let bytes = match binary {
        true => data.chars().map(|c| c as u8).collect(),
        false => data.into_bytes(),
    };
    core.conn(&id).map_err(err)?.send(ShellCmd::Data(bytes));
    Ok(())
}

#[tauri::command]
fn term_resize(core: App<'_>, id: String, cols: u32, rows: u32) {
    if let Ok(c) = core.conn(&id) {
        c.send(ShellCmd::Resize(cols, rows));
    }
}

#[tauri::command]
fn term_ack(core: App<'_>, id: String, bytes: i64) {
    if let Ok(c) = core.conn(&id) {
        c.ack(bytes);
    }
}

#[tauri::command]
async fn follow(core: App<'_>, id: String) -> Res<()> {
    core.follow(&id).await.map_err(err)
}

#[tauri::command]
async fn monitor(core: App<'_>, id: String) -> Res<()> {
    core.monitor(&id).await.map_err(err)
}

#[tauri::command]
async fn tunnel_start(core: App<'_>, conn: String, tunnel: tunnel::Tunnel) -> Res<()> {
    core.tunnel_start(&conn, tunnel).await.map_err(err)
}

#[tauri::command]
async fn tunnel_stop(core: App<'_>, conn: String, id: String) -> Res<()> {
    core.tunnel_stop(&conn, &id).await.map_err(err)
}

#[tauri::command]
fn tunnel_list(core: App<'_>, conn: String) -> Vec<String> {
    core.conn(&conn)
        .map(|c| c.tunnels.ids())
        .unwrap_or_default()
}

// ---- Files: conn = None means this computer ----

#[tauri::command]
async fn fs_realpath(core: App<'_>, conn: Option<String>, path: String) -> Res<String> {
    match conn {
        Some(c) => core.sftp(&c).await.map_err(err)?.realpath(&path).await,
        None => config::expand_home(&path)
            .canonicalize()
            .map(|p| p.to_string_lossy().into_owned())
            .map_err(|e| anyhow::anyhow!("{path}: {e}")),
    }
    .map_err(err)
}

#[tauri::command]
async fn fs_list(core: App<'_>, conn: Option<String>, path: String) -> Res<Vec<Entry>> {
    match conn {
        Some(c) => core.sftp(&c).await.map_err(err)?.list(&path).await,
        None => sftp::list_local(path.as_ref()),
    }
    .map_err(err)
}

#[tauri::command]
async fn fs_mkdir(core: App<'_>, conn: Option<String>, path: String) -> Res<()> {
    match conn {
        Some(c) => core.sftp(&c).await.map_err(err)?.mkdir(&path).await,
        None => std::fs::create_dir(path).map_err(Into::into),
    }
    .map_err(err)
}

#[tauri::command]
async fn fs_touch(core: App<'_>, conn: Option<String>, path: String) -> Res<()> {
    match conn {
        Some(c) => core.sftp(&c).await.map_err(err)?.touch(&path).await,
        None => std::fs::File::create_new(path)
            .map(drop)
            .map_err(Into::into),
    }
    .map_err(err)
}

#[tauri::command]
async fn fs_rename(core: App<'_>, conn: Option<String>, from: String, to: String) -> Res<()> {
    match conn {
        Some(c) => core.sftp(&c).await.map_err(err)?.rename(&from, &to).await,
        None if std::fs::symlink_metadata(&to).is_ok() => Err(anyhow::anyhow!(trf!(
            "Already exists: {to}",
            "Đã tồn tại: {to}"
        ))),
        None => std::fs::rename(from, to).map_err(Into::into),
    }
    .map_err(err)
}

#[tauri::command]
async fn fs_chmod(core: App<'_>, conn: Option<String>, path: String, mode: u32) -> Res<()> {
    use std::os::unix::fs::PermissionsExt;
    match conn {
        Some(c) => core.sftp(&c).await.map_err(err)?.chmod(&path, mode).await,
        None => std::fs::set_permissions(path, std::fs::Permissions::from_mode(mode))
            .map_err(Into::into),
    }
    .map_err(err)
}

/// On a server this deletes for good; on this computer it moves to the trash.
#[tauri::command]
async fn fs_delete(core: App<'_>, conn: Option<String>, paths: Vec<String>) -> Res<()> {
    let Some(c) = conn else {
        let out = tokio::process::Command::new("gio")
            .args(["trash", "--"])
            .args(&paths)
            .output()
            .await
            .map_err(err)?;
        return match out.status.success() {
            true => Ok(()),
            false => Err(String::from_utf8_lossy(&out.stderr).trim().to_string()),
        };
    };
    let sftp = core.sftp(&c).await.map_err(err)?;
    for path in paths {
        sftp.delete(&path).await.map_err(err)?;
    }
    Ok(())
}

#[tauri::command]
async fn upload(
    core: App<'_>,
    conn: String,
    id: String,
    locals: Vec<PathBuf>,
    dest: String,
) -> Res<()> {
    let dir = Direction::Upload { locals, dest };
    sftp::transfer(&core, &conn, id, dir).await.map_err(err)
}

#[tauri::command]
async fn download(
    core: App<'_>,
    conn: String,
    id: String,
    remotes: Vec<String>,
    dest: PathBuf,
) -> Res<()> {
    let dir = Direction::Download { remotes, dest };
    sftp::transfer(&core, &conn, id, dir).await.map_err(err)
}

#[tauri::command]
fn cancel_transfer(core: App<'_>, id: String) {
    if let Some(n) = core.transfers.lock().unwrap().get(&id) {
        n.notify_one();
    }
}

/// Opens a file. `editor`: empty is the default text editor, "app:…" an application, anything else a command.
/// `system`: use the default application for that kind of file.
#[tauri::command]
async fn open_file(
    core: App<'_>,
    conn: Option<String>,
    path: String,
    system: bool,
    editor: String,
) -> Res<()> {
    let local = match conn {
        Some(c) => sftp::edit(&core, &c, path).await.map_err(err)?,
        None => path.into(),
    };
    launch(local, system, &editor).map_err(err)
}

fn launch(path: PathBuf, system: bool, editor: &str) -> anyhow::Result<()> {
    let mut words = editor.split_whitespace();
    let mut cmd = match words.next() {
        // Picked from the list in Settings: "app:<name of the .desktop file>".
        Some(program) if !system && program.starts_with("app:") => {
            let mut c = Command::new("gtk-launch");
            c.arg(&program[4..]);
            c
        }
        Some(program) if !system => {
            let mut c = Command::new(program);
            c.args(words);
            c
        }
        _ => {
            let query = Command::new("xdg-mime")
                .args(["query", "default", "text/plain"])
                .output();
            let desktop = query
                .map(|o| String::from_utf8_lossy(&o.stdout).trim().to_string())
                .unwrap_or_default();
            if system || desktop.is_empty() {
                Command::new("xdg-open")
            } else {
                let mut c = Command::new("gtk-launch");
                c.arg(desktop);
                c
            }
        }
    };
    let program = cmd.get_program().to_string_lossy().into_owned();
    let mut child = cmd.arg(path).spawn().map_err(|e| {
        anyhow::anyhow!(trf!(
            "Could not run {program}: {e}",
            "Không chạy được {program}: {e}"
        ))
    })?;
    // Wait in a thread of its own, so that no zombie process is left behind.
    std::thread::spawn(move || child.wait());
    Ok(())
}

#[tauri::command]
async fn save_text(path: PathBuf, text: String) -> Res<()> {
    std::fs::write(path, text).map_err(err)
}

// ---- Clipboard: straight from GTK, because WebKitGTK blocks navigator.clipboard.readText ----

#[tauri::command]
fn clipboard_write(text: String, primary_only: bool) {
    gtk::Clipboard::get(&gtk::gdk::SELECTION_PRIMARY).set_text(&text);
    if !primary_only {
        gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD).set_text(&text);
    }
}

#[tauri::command]
async fn clipboard_read(app: AppHandle) -> Res<String> {
    let (tx, rx) = tokio::sync::oneshot::channel();
    app.run_on_main_thread(move || {
        gtk::Clipboard::get(&gtk::gdk::SELECTION_CLIPBOARD).request_text(move |_, text| {
            let _ = tx.send(text.unwrap_or_default().to_string());
        });
    })
    .map_err(err)?;
    rx.await.map_err(err)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let core = Core::new(Box::new(Window(app.handle().clone())));
            app.manage(core);
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_config,
            set_language,
            save_config,
            import_ssh_config,
            environment,
            setting_choices,
            forget_password,
            connect,
            disconnect,
            prompt_reply,
            term_write,
            term_resize,
            term_ack,
            follow,
            monitor,
            tunnel_start,
            tunnel_stop,
            tunnel_list,
            import_mobaxterm,
            read_text,
            update_check,
            update_apply,
            relaunch,
            fs_realpath,
            fs_list,
            fs_mkdir,
            fs_touch,
            fs_rename,
            fs_chmod,
            fs_delete,
            upload,
            download,
            cancel_transfer,
            open_file,
            save_text,
            clipboard_write,
            clipboard_read,
        ])
        .build(tauri::generate_context!())
        .expect("UnixTerm failed to start")
        .run(|app, event| {
            if let RunEvent::Exit = event {
                // Delete the temporary copies of files from servers.
                app.state::<Arc<Core>>().tmp.lock().unwrap().take();
            }
        });
}
