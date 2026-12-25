//! Browsing and transferring files over SFTP.

use crate::{
    lang::tr,
    ssh::{Conn, Core},
    trf,
};
use anyhow::{anyhow, bail, Context, Result};
use futures::{stream, StreamExt, TryStreamExt};
use russh_sftp::{
    client::{error::Error as SftpError, fs::File, Config, SftpSession},
    protocol::{FileAttributes, OpenFlags, StatusCode},
};
use serde::Serialize;
use serde_json::json;
use std::{
    collections::HashSet,
    os::unix::fs::{MetadataExt, PermissionsExt},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering::SeqCst},
        Arc, Mutex,
    },
    time::{Duration, Instant, UNIX_EPOCH},
};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};

/// Files transferred at the same time, so that network delay does not slow down folders with many small files.
const PARALLEL_FILES: usize = 4;

pub struct Sftp(SftpSession);

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub dir: bool,
    pub link: bool,
    pub size: u64,
    pub mtime: u64,
    pub mode: u32,
}

pub fn join(dir: &str, name: &str) -> String {
    format!("{}/{name}", dir.trim_end_matches('/'))
}

fn base_name(path: &str) -> &str {
    path.trim_end_matches('/').rsplit('/').next().unwrap_or("")
}

/// File names sent by the server cannot be trusted: "../x" could write outside the target folder.
fn safe_name(name: &str) -> Result<&str> {
    if name.is_empty() || name == "." || name == ".." || name.contains(['/', '\0']) {
        bail!(trf!(
            "Invalid file name from server: {name:?}",
            "Tên file không hợp lệ từ server: {name:?}"
        ));
    }
    Ok(name)
}

fn explain(e: SftpError, path: &str) -> anyhow::Error {
    match &e {
        SftpError::Status(s) => match s.status_code {
            StatusCode::PermissionDenied => anyhow!(trf!(
                "Permission denied: {path}",
                "Không có quyền truy cập: {path}"
            )),
            StatusCode::NoSuchFile => anyhow!(trf!("Not found: {path}", "Không tồn tại: {path}")),
            StatusCode::Failure => anyhow!(trf!(
                "Server error for {path}: {}",
                "Server báo lỗi với {path}: {}",
                s.error_message
            )),
            _ => anyhow!("{path}: {e}"),
        },
        _ => anyhow!("{path}: {e}"),
    }
}

impl Sftp {
    pub async fn start<S>(stream: S) -> Result<Self>
    where
        S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
    {
        let config = Config {
            max_concurrent_reads: 64,
            max_concurrent_writes: 64,
            request_timeout_secs: 30,
            ..Default::default()
        };
        Ok(Self(SftpSession::new_with_config(stream, config).await?))
    }

    pub async fn realpath(&self, path: &str) -> Result<String> {
        let r = self.0.canonicalize(path).await;
        Ok(r.map_err(|e| explain(e, path))?.to_string())
    }

    pub async fn list(&self, path: &str) -> Result<Vec<Entry>> {
        let dir = self.0.read_dir(path).await.map_err(|e| explain(e, path))?;
        let entries = dir.map(|e| (e.file_name().to_string(), e.metadata()));
        let mut out: Vec<Entry> = stream::iter(entries)
            .map(|(name, meta)| async move {
                let link = meta.is_symlink();
                // For a symlink, also ask about its target to know whether it is a folder.
                let meta = match link {
                    true => self.0.metadata(join(path, &name)).await.unwrap_or(meta),
                    false => meta,
                };
                Entry {
                    name,
                    dir: meta.is_dir(),
                    link,
                    size: meta.size.unwrap_or(0),
                    mtime: meta.mtime.unwrap_or(0) as u64,
                    mode: meta.permissions.unwrap_or(0) & 0o7777,
                }
            })
            .buffer_unordered(16)
            .collect()
            .await;
        out.retain(|e| e.name != "." && e.name != "..");
        Ok(out)
    }

    pub async fn mkdir(&self, path: &str) -> Result<()> {
        self.0.create_dir(path).await.map_err(|e| explain(e, path))
    }

    pub async fn touch(&self, path: &str) -> Result<()> {
        let flags = OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE;
        let file = self.0.open_with_flags(path, flags).await;
        let file = file.map_err(|e| explain(e, path))?;
        Ok(file.close().await?)
    }

    pub async fn rename(&self, from: &str, to: &str) -> Result<()> {
        // The SFTP v3 rename of OpenSSH refuses to overwrite; other servers may not.
        if self.0.symlink_metadata(to).await.is_ok() {
            bail!(trf!("Already exists: {to}", "Đã tồn tại: {to}"));
        }
        self.0.rename(from, to).await.map_err(|e| explain(e, from))
    }

    pub async fn chmod(&self, path: &str, mode: u32) -> Result<()> {
        let mut attrs = FileAttributes::empty();
        attrs.permissions = Some(mode & 0o7777);
        let r = self.0.set_metadata(path, attrs).await;
        r.map_err(|e| explain(e, path))
    }

    /// Deletes everything inside too. A symlink is only removed, never followed.
    pub async fn delete(&self, path: &str) -> Result<()> {
        let meta = self.0.symlink_metadata(path).await;
        if !meta.map_err(|e| explain(e, path))?.is_dir() {
            return self.0.remove_file(path).await.map_err(|e| explain(e, path));
        }
        let mut dirs = vec![path.to_string()];
        let mut i = 0;
        while i < dirs.len() {
            let dir = dirs[i].clone();
            let entries = self.0.read_dir(&dir).await.map_err(|e| explain(e, &dir))?;
            let mut files = vec![];
            for e in entries {
                let name = e.file_name().to_string();
                let full = join(&dir, safe_name(&name)?);
                if e.metadata().is_dir() {
                    dirs.push(full);
                } else {
                    files.push(full);
                }
            }
            stream::iter(files.into_iter().map(Ok))
                .try_for_each_concurrent(8, |f| async move {
                    self.0.remove_file(&f).await.map_err(|e| explain(e, &f))
                })
                .await?;
            i += 1;
        }
        for dir in dirs.iter().rev() {
            self.0.remove_dir(dir).await.map_err(|e| explain(e, dir))?;
        }
        Ok(())
    }

    async fn open_read(&self, path: &str) -> Result<File> {
        self.0.open(path).await.map_err(|e| explain(e, path))
    }

    /// Opens for writing. Also returns `true` when the file was just created.
    async fn open_write(&self, path: &str, mode: u32) -> Result<(File, bool)> {
        let mut attrs = FileAttributes::empty();
        attrs.permissions = Some(mode & 0o777);
        let new = OpenFlags::CREATE | OpenFlags::EXCLUDE | OpenFlags::WRITE;
        if let Ok(f) = self
            .0
            .open_with_flags_and_attributes(path, new, attrs)
            .await
        {
            return Ok((f, true));
        }
        let old = OpenFlags::CREATE | OpenFlags::TRUNCATE | OpenFlags::WRITE;
        let f = self.0.open_with_flags(path, old).await;
        Ok((f.map_err(|e| explain(e, path))?, false))
    }
}

#[derive(Hash, PartialEq, Eq, Clone)]
enum Partial {
    Local(PathBuf),
    Remote(String),
}

/// One transfer: its progress, the error of each file, and the unfinished files to clean up when cancelled.
struct Job {
    core: Arc<Core>,
    id: String,
    done: AtomicU64,
    total: AtomicU64,
    last: Mutex<Instant>,
    errors: Mutex<Vec<String>>,
    partial: Mutex<HashSet<Partial>>,
}

struct Item {
    remote: String,
    local: PathBuf,
    size: u64,
    mode: u32,
}

impl Job {
    fn report(&self, bytes: u64) {
        let done = self.done.fetch_add(bytes, SeqCst) + bytes;
        let mut last = self.last.lock().unwrap();
        if last.elapsed() >= Duration::from_millis(150) {
            *last = Instant::now();
            let total = self.total.load(SeqCst);
            self.core.ui.emit(
                "transfer",
                json!({ "id": self.id, "state": "running", "done": done, "total": total }),
            );
        }
    }

    fn fail(&self, e: anyhow::Error) {
        self.errors.lock().unwrap().push(format!("{e:#}"));
    }

    async fn copy(
        &self,
        from: &mut (impl AsyncRead + Unpin),
        to: &mut (impl AsyncWrite + Unpin),
    ) -> Result<()> {
        let mut buf = vec![0; 256 * 1024];
        loop {
            let n = from.read(&mut buf).await?;
            if n == 0 {
                break;
            }
            to.write_all(&buf[..n]).await?;
            self.report(n as u64);
        }
        to.flush().await?;
        to.shutdown().await?;
        Ok(())
    }

    async fn download(&self, sftp: &Sftp, item: &Item) -> Result<()> {
        let mut remote = sftp.open_read(&item.remote).await?;
        let mut part = item.local.clone().into_os_string();
        part.push(".part");
        let part = PathBuf::from(part);
        let mut local = tokio::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .mode(item.mode & 0o777 | 0o600)
            .open(&part)
            .await
            .with_context(|| trf!("Could not create {}", "Không tạo được {}", part.display()))?;
        let key = Partial::Local(part.clone());
        self.partial.lock().unwrap().insert(key.clone());
        self.copy(&mut remote, &mut local)
            .await
            .with_context(|| item.remote.clone())?;
        tokio::fs::rename(&part, &item.local).await?;
        self.partial.lock().unwrap().remove(&key);
        Ok(())
    }

    async fn upload(&self, sftp: &Sftp, item: &Item) -> Result<()> {
        let mut local = tokio::fs::File::open(&item.local).await.with_context(|| {
            trf!(
                "Could not read {}",
                "Không đọc được {}",
                item.local.display()
            )
        })?;
        let (mut remote, created) = sftp.open_write(&item.remote, item.mode).await?;
        let key = Partial::Remote(item.remote.clone());
        if created {
            self.partial.lock().unwrap().insert(key.clone());
        }
        self.copy(&mut local, &mut remote)
            .await
            .with_context(|| item.remote.clone())?;
        self.partial.lock().unwrap().remove(&key);
        Ok(())
    }

    async fn download_all(&self, sftp: &Sftp, remotes: &[String], dest: &Path) -> Result<()> {
        let mut items = vec![];
        for remote in remotes {
            let meta = sftp.0.metadata(remote).await;
            let meta = meta.map_err(|e| explain(e, remote))?;
            let local = unique(dest.join(safe_name(base_name(remote))?));
            let mut queue = vec![(remote.clone(), local, meta, true)];
            while let Some((remote, local, meta, top)) = queue.pop() {
                if !meta.is_dir() {
                    if meta.is_regular() || top {
                        let (size, mode) = (meta.size.unwrap_or(0), meta.permissions);
                        self.total.fetch_add(size, SeqCst);
                        let mode = mode.unwrap_or(0o644);
                        items.push(Item {
                            remote,
                            local,
                            size,
                            mode,
                        });
                    }
                    continue;
                }
                tokio::fs::create_dir(&local).await?;
                let entries = match sftp.0.read_dir(&remote).await {
                    Ok(e) => e,
                    Err(e) => {
                        self.fail(explain(e, &remote));
                        continue;
                    }
                };
                for e in entries {
                    let name = e.file_name().to_string();
                    let name = safe_name(&name)?;
                    let full = join(&remote, name);
                    let mut meta = e.metadata();
                    if meta.is_symlink() {
                        // Follow symlinks to files, skip symlinks to folders: they could form a loop.
                        match sftp.0.metadata(&full).await {
                            Ok(m) if !m.is_dir() => meta = m,
                            _ => continue,
                        }
                    }
                    queue.push((full, local.join(name), meta, false));
                }
            }
        }
        self.run(items, |i| async move { self.download(sftp, &i).await })
            .await;
        Ok(())
    }

    async fn upload_all(&self, sftp: &Sftp, locals: &[PathBuf], dest: &str) -> Result<()> {
        let mut items = vec![];
        for local in locals {
            let name = local
                .file_name()
                .context(tr("Invalid path", "Đường dẫn không hợp lệ"))?;
            let remote = join(dest, &name.to_string_lossy());
            let mut queue = vec![(local.clone(), remote, true)];
            while let Some((local, remote, top)) = queue.pop() {
                let link = tokio::fs::symlink_metadata(&local).await?.is_symlink();
                let Ok(meta) = tokio::fs::metadata(&local).await else {
                    continue; // broken symlink
                };
                if meta.is_file() {
                    self.total.fetch_add(meta.len(), SeqCst);
                    let (size, mode) = (meta.len(), meta.mode());
                    items.push(Item {
                        remote,
                        local,
                        size,
                        mode,
                    });
                } else if meta.is_dir() && (top || !link) {
                    if let Err(e) = sftp.0.create_dir(&remote).await {
                        let exists = sftp.0.metadata(&remote).await.is_ok_and(|m| m.is_dir());
                        if !exists {
                            return Err(explain(e, &remote));
                        }
                    }
                    let mut dir = tokio::fs::read_dir(&local).await?;
                    while let Some(e) = dir.next_entry().await? {
                        let remote = join(&remote, &e.file_name().to_string_lossy());
                        queue.push((e.path(), remote, false));
                    }
                }
            }
        }
        self.run(items, |i| async move { self.upload(sftp, &i).await })
            .await;
        Ok(())
    }

    /// An error in one file does not stop the others.
    async fn run<F>(&self, items: Vec<Item>, f: impl Fn(Item) -> F)
    where
        F: std::future::Future<Output = Result<()>>,
    {
        stream::iter(items)
            .for_each_concurrent(PARALLEL_FILES, |item| {
                let size = item.size;
                let before = f(item);
                async move {
                    if let Err(e) = before.await {
                        self.fail(e);
                    } else if size == 0 {
                        self.report(0);
                    }
                }
            })
            .await;
    }

    async fn cleanup(&self, sftp: &Sftp) {
        let partial: Vec<_> = self.partial.lock().unwrap().drain().collect();
        for p in partial {
            let _ = match p {
                Partial::Local(p) => tokio::fs::remove_file(p).await.map_err(|_| ()),
                Partial::Remote(p) => sftp.0.remove_file(p).await.map_err(|_| ()),
            };
        }
    }
}

/// "a.txt" becomes "a (1).txt" when taken, so that a download never overwrites a file of the user.
fn unique(path: PathBuf) -> PathBuf {
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let ext = path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()));
    let ext = ext.unwrap_or_default();
    let taken = |p: &Path| {
        let mut part = p.as_os_str().to_owned();
        part.push(".part");
        p.symlink_metadata().is_ok() || Path::new(&part).symlink_metadata().is_ok()
    };
    let mut candidate = path.clone();
    let mut n = 1;
    while taken(&candidate) {
        candidate = path.with_file_name(format!("{stem} ({n}){ext}"));
        n += 1;
    }
    candidate
}

pub enum Direction {
    Upload { locals: Vec<PathBuf>, dest: String },
    Download { remotes: Vec<String>, dest: PathBuf },
}

/// Transfers files and tells the progress through the "transfer" event. An error means some file failed.
pub async fn transfer(core: &Arc<Core>, conn: &str, id: String, dir: Direction) -> Result<()> {
    let cancel = Arc::new(tokio::sync::Notify::new());
    core.transfers
        .lock()
        .unwrap()
        .insert(id.clone(), cancel.clone());
    let job = Job {
        core: core.clone(),
        id: id.clone(),
        done: AtomicU64::new(0),
        total: AtomicU64::new(0),
        last: Mutex::new(Instant::now()),
        errors: Default::default(),
        partial: Default::default(),
    };
    let result = async {
        let sftp = core.sftp(conn).await?;
        let work = async {
            match &dir {
                Direction::Upload { locals, dest } => job.upload_all(&sftp, locals, dest).await,
                Direction::Download { remotes, dest } => {
                    job.download_all(&sftp, remotes, dest).await
                }
            }
        };
        let result = tokio::select! {
            r = work => r,
            _ = cancel.notified() => Err(anyhow!(tr("Cancelled", "Đã huỷ"))),
        };
        job.cleanup(&sftp).await;
        result
    }
    .await;
    core.transfers.lock().unwrap().remove(&id);
    result?;
    let errors = job.errors.into_inner().unwrap();
    match errors.len() {
        0 => Ok(()),
        1 => bail!("{}", errors[0]),
        n => bail!(trf!(
            "{n} files failed, first: {}",
            "{n} file lỗi, đầu tiên: {}",
            errors[0]
        )),
    }
}

fn stamp(path: &Path) -> Option<(u64, i64, i64)> {
    let m = path.metadata().ok()?;
    Some((m.len(), m.mtime(), m.mtime_nsec()))
}

/// Downloads the file to a temporary folder and returns its path. Each save there is uploaded back.
pub async fn edit(core: &Arc<Core>, conn_id: &str, remote: String) -> Result<PathBuf> {
    let conn = core.conn(conn_id)?;
    let sftp = conn.sftp().await?;
    let name = safe_name(base_name(&remote))?.to_string();
    let dir = {
        let mut root = core.tmp.lock().unwrap();
        if root.is_none() {
            *root = Some(tempfile::Builder::new().prefix("unixterm-").tempdir()?);
        }
        let root = root.as_ref().unwrap().path();
        tempfile::Builder::new().tempdir_in(root)?
    };
    let local = dir.path().join(&name);
    let mut from = sftp.open_read(&remote).await?;
    let mut to = tokio::fs::File::create(&local).await?;
    tokio::io::copy(&mut from, &mut to).await?;
    to.flush().await?;
    drop(to);
    std::fs::set_permissions(&local, std::fs::Permissions::from_mode(0o600))?;

    let watched: std::sync::Weak<Conn> = Arc::downgrade(&conn);
    let (core, conn_id, path) = (core.clone(), conn_id.to_string(), local.clone());
    tokio::spawn(async move {
        let dir = dir;
        let mut uploaded = stamp(&path);
        let mut previous = uploaded;
        loop {
            tokio::time::sleep(Duration::from_millis(700)).await;
            let now = stamp(&path);
            // Upload only after the file stayed the same for one round, so as not to catch it half written.
            let stable = now.is_some() && now == previous;
            previous = now;
            let changed = now != uploaded;
            if watched.strong_count() == 0 {
                if changed {
                    // The connection is gone with an edit not uploaded yet: keep the file for the user.
                    keep_unsaved(&core, &path, &name);
                }
                drop(dir);
                return;
            }
            if !stable || !changed {
                continue;
            }
            uploaded = now;
            let result = async {
                let data = tokio::fs::read(&path).await?;
                let sftp = core.sftp(&conn_id).await?;
                let (mut f, _) = sftp.open_write(&remote, 0o644).await?;
                f.write_all(&data).await?;
                f.shutdown().await?;
                anyhow::Ok(())
            }
            .await;
            let error = result.err().map(|e| format!("{e:#}"));
            if error.is_some() {
                keep_unsaved(&core, &path, &name);
            }
            core.ui.emit(
                "edited",
                json!({ "conn": conn_id, "path": remote, "error": error }),
            );
        }
    });
    Ok(local)
}

fn keep_unsaved(core: &Core, path: &Path, name: &str) {
    let base = dirs::download_dir()
        .or_else(dirs::home_dir)
        .unwrap_or_else(|| "/tmp".into());
    let target = unique(base.join(name));
    if std::fs::copy(path, &target).is_ok() {
        let text = trf!(
            "Your edit was not uploaded; a copy was saved to {}",
            "Chưa tải được bản sửa lên server, đã lưu tại {}",
            target.display()
        );
        core.ui.emit("notice", json!({ "text": text }));
    }
}

/// Lists a folder of this computer for the left pane of an SFTP tab.
pub fn list_local(path: &Path) -> Result<Vec<Entry>> {
    let mut out = vec![];
    let dir = std::fs::read_dir(path).map_err(|e| {
        anyhow!(trf!(
            "Could not open {}: {e}",
            "Không mở được {}: {e}",
            path.display()
        ))
    })?;
    for e in dir.flatten() {
        let Ok(own) = e.metadata() else { continue };
        let link = own.is_symlink();
        let meta = std::fs::metadata(e.path()).unwrap_or(own);
        let mtime = meta.modified().ok();
        let mtime = mtime.and_then(|t| t.duration_since(UNIX_EPOCH).ok());
        out.push(Entry {
            name: e.file_name().to_string_lossy().into_owned(),
            dir: meta.is_dir(),
            link,
            size: meta.len(),
            mtime: mtime.map_or(0, |d| d.as_secs()),
            mode: meta.mode() & 0o7777,
        });
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_unsafe_names() {
        for bad in ["", ".", "..", "../x", "a/b", "/etc/passwd"] {
            assert!(safe_name(bad).is_err(), "{bad}");
        }
        assert!(safe_name("..hidden").is_ok());
    }

    #[test]
    fn joins_and_uniques() {
        assert_eq!(join("/", "a"), "/a");
        assert_eq!(join("/x/", "a"), "/x/a");
        let d = tempfile::tempdir().unwrap();
        let p = d.path().join("a.txt");
        assert_eq!(unique(p.clone()), p);
        std::fs::write(&p, "").unwrap();
        assert_eq!(unique(p), d.path().join("a (1).txt"));
    }
}
