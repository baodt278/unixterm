//! Sessions and settings go to ~/.config/unixterm, passwords to GNOME Keyring.

use crate::lang::tr;
use anyhow::{anyhow, Context, Result};
use serde::Serialize;
use serde_json::{json, Value};
use std::{fs, io::Write, path::PathBuf};

fn path() -> Result<PathBuf> {
    let dir = dirs::config_dir()
        .ok_or_else(|| {
            anyhow!(tr(
                "Config directory not found",
                "Không tìm thấy thư mục cấu hình"
            ))
        })?
        .join("unixterm");
    fs::create_dir_all(&dir)?;
    Ok(dir.join("config.json"))
}

pub fn load() -> Result<Value> {
    let path = path()?;
    let text = match fs::read_to_string(&path) {
        Ok(t) => t,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(json!({})),
        Err(e) => return Err(e.into()),
    };
    match serde_json::from_str(&text) {
        Ok(v) => Ok(v),
        Err(_) => {
            // Keep the broken file, so that the user can still rescue it, instead of writing over it.
            fs::rename(&path, path.with_extension("json.broken"))?;
            Ok(json!({ "broken": true }))
        }
    }
}

pub fn save(config: &Value) -> Result<()> {
    let path = path()?;
    let mut tmp = tempfile::NamedTempFile::new_in(path.parent().unwrap())?;
    tmp.write_all(serde_json::to_string_pretty(config)?.as_bytes())?;
    tmp.persist(&path).context(tr(
        "Could not write the config file",
        "Không ghi được file cấu hình",
    ))?;
    Ok(())
}

/// Every call to the keyring blocks its thread (it may show a dialog to unlock), so it gets one of its own.
async fn keyring<T: Send + 'static>(
    account: String,
    f: impl FnOnce(keyring::Entry) -> keyring::Result<T> + Send + 'static,
) -> Result<T> {
    tokio::task::spawn_blocking(move || Ok(f(keyring::Entry::new("unixterm", &account)?)?)).await?
}

pub async fn secret_get(account: &str) -> Option<String> {
    keyring(account.into(), |e| e.get_password()).await.ok()
}

pub async fn secret_set(account: &str, secret: &str) -> Result<()> {
    let secret = secret.to_string();
    keyring(account.into(), move |e| e.set_password(&secret)).await
}

pub async fn secret_delete(account: &str) -> Result<()> {
    keyring(account.into(), |e| match e.delete_credential() {
        Err(keyring::Error::NoEntry) => Ok(()),
        r => r,
    })
    .await
}

#[derive(Serialize, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Imported {
    pub name: String,
    pub host: String,
    pub port: u16,
    pub user: String,
    pub key_path: String,
    pub folder: String,
    pub jump: String,
    pub sftp: bool,
}

pub fn import_ssh_config() -> Result<Vec<Imported>> {
    let home = dirs::home_dir().ok_or_else(|| {
        anyhow!(tr(
            "Home directory not found",
            "Không tìm thấy thư mục home"
        ))
    })?;
    let text = fs::read_to_string(home.join(".ssh/config")).context(tr(
        "Could not read ~/.ssh/config",
        "Không đọc được ~/.ssh/config",
    ))?;
    Ok(parse_ssh_config(&text))
}

/// Reads the `Host` blocks that name a host. Patterns with wildcards and `Match` blocks are skipped.
fn parse_ssh_config(text: &str) -> Vec<Imported> {
    let mut out: Vec<Imported> = vec![];
    let mut current = 0..0;
    for line in text.lines() {
        let line = line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let Some((key, value)) = line.split_once(|c: char| c.is_whitespace() || c == '=') else {
            continue;
        };
        let value = value.trim_start_matches(|c: char| c.is_whitespace() || c == '=');
        let unquoted = value.trim().trim_matches('"');
        match key.to_ascii_lowercase().as_str() {
            "host" => {
                let start = out.len();
                for alias in value.split_whitespace().map(|a| a.trim_matches('"')) {
                    if !alias.contains(['*', '?', '!']) {
                        out.push(Imported {
                            name: alias.into(),
                            host: alias.into(),
                            port: 22,
                            ..Default::default()
                        });
                    }
                }
                current = start..out.len();
            }
            "match" => current = 0..0,
            "hostname" => out[current.clone()]
                .iter_mut()
                .for_each(|s| s.host = unquoted.replace("%h", &s.name)),
            "port" => out[current.clone()]
                .iter_mut()
                .for_each(|s| s.port = unquoted.parse().unwrap_or(22)),
            "user" => out[current.clone()]
                .iter_mut()
                .for_each(|s| s.user = unquoted.into()),
            "identityfile" => out[current.clone()]
                .iter_mut()
                .filter(|s| s.key_path.is_empty())
                .for_each(|s| s.key_path = unquoted.into()),
            "proxyjump" if unquoted != "none" => out[current.clone()]
                .iter_mut()
                .for_each(|s| s.jump = unquoted.into()),
            _ => {}
        }
    }
    out
}

/// Reads the sessions exported from MobaXterm (.mxtsessions), or MobaXterm.ini itself.
pub fn import_mobaxterm(path: &std::path::Path) -> Result<Vec<Imported>> {
    let bytes = fs::read(path)?;
    // MobaXterm writes in the Windows code page. The ASCII part is the same, so it can still be read.
    let text = String::from_utf8(bytes)
        .unwrap_or_else(|e| e.into_bytes().iter().map(|b| *b as char).collect());
    Ok(parse_mobaxterm(&text))
}

/// Each `[Bookmarks_n]` is a folder (SubRep); each session is `name=#icon#kind%host%port%user%…`.
fn parse_mobaxterm(text: &str) -> Vec<Imported> {
    let clean = |s: &str| {
        s.replace("__PTVIRG__", ";")
            .replace("__DIEZE__", "#")
            .replace("__PERCENT__", "%")
    };
    let mut out = vec![];
    let mut folder: Option<String> = None;
    for line in text.lines().map(str::trim) {
        if line.starts_with('[') {
            folder = line.starts_with("[Bookmarks").then(String::new);
            continue;
        }
        let (Some(dir), Some((name, value))) = (&mut folder, line.split_once('=')) else {
            continue;
        };
        if name == "SubRep" {
            *dir = value.trim().replace('\\', " / ");
            continue;
        }
        let Some(fields) = value.trim().splitn(3, '#').nth(2) else {
            continue;
        };
        let fields: Vec<&str> = fields.split('%').collect();
        // 0 is SSH, 7 is SFTP. Other kinds (RDP, VNC…) are of no use here.
        let (true, Some(host)) = (matches!(fields[0], "0" | "7"), fields.get(1)) else {
            continue;
        };
        if host.is_empty() {
            continue;
        }
        let user = fields.get(3).copied().unwrap_or("");
        out.push(Imported {
            name: clean(name.trim()),
            host: clean(host),
            port: fields.get(2).and_then(|p| p.parse().ok()).unwrap_or(22),
            // "[name]" and "<default>" point to details stored only inside MobaXterm.
            user: match user.starts_with(['[', '<']) {
                true => String::new(),
                false => clean(user),
            },
            folder: dir.clone(),
            sftp: fields[0] == "7",
            ..Default::default()
        });
    }
    out
}

pub fn expand_home(path: &str) -> PathBuf {
    match (path.strip_prefix("~/"), dirs::home_dir()) {
        (Some(rest), Some(home)) => home.join(rest),
        _ => path.into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_ssh_config() {
        let got = parse_ssh_config(
            "Host *\n  User nobody\nHost web db\n\tHostName = 10.0.0.1\n Port 2222\n User root\n IdentityFile \"~/.ssh/a b\"\n# x\nHost plain\nMatch all\n Port 9\n",
        );
        assert_eq!(got.len(), 3);
        assert_eq!(
            got[1],
            Imported {
                name: "db".into(),
                host: "10.0.0.1".into(),
                port: 2222,
                user: "root".into(),
                key_path: "~/.ssh/a b".into(),
                ..Default::default()
            }
        );
        assert_eq!((got[2].host.as_str(), got[2].port), ("plain", 22));
    }

    #[test]
    fn parses_proxy_jump() {
        let got = parse_ssh_config("Host a\nProxyJump me@gw:22,b\nHost c\nProxyJump none\n");
        assert_eq!(
            (got[0].jump.as_str(), got[1].jump.as_str()),
            ("me@gw:22,b", "")
        );
    }

    #[test]
    fn parses_mobaxterm() {
        let text = "[Bookmarks]\r\nSubRep=\r\nImgNum=42\r\nweb=#109#0%10.0.0.1%2222%root%%-1%-1%%%%%0%0%0%%%-1\r\nwin=#91#4%10.0.0.9%3389%admin%0\r\n[Bookmarks_1]\r\nSubRep=Prod\\DB\r\nImgNum=41\r\ndb 1= #109#0%db.local%22%[cred]%%-1\r\nfiles=#140#7%10.0.0.2%22%up__PERCENT__%\r\n[Other]\r\nx=#109#0%no%22%a%\r\n";
        let got = parse_mobaxterm(text);
        let brief: Vec<_> = got
            .iter()
            .map(|s| {
                (
                    s.name.as_str(),
                    s.host.as_str(),
                    s.port,
                    s.user.as_str(),
                    s.folder.as_str(),
                    s.sftp,
                )
            })
            .collect();
        assert_eq!(
            brief,
            [
                ("web", "10.0.0.1", 2222, "root", "", false),
                ("db 1", "db.local", 22, "", "Prod / DB", false),
                ("files", "10.0.0.2", 22, "up%", "Prod / DB", true),
            ]
        );
    }
}
