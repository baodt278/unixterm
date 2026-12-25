//! Port forwarding over the SSH connection: local (-L), remote (-R) and SOCKS5 (-D).

use crate::{
    ssh::{Conn, Core},
    trf,
};
use anyhow::{anyhow, bail, Result};
use serde::Deserialize;
use std::{
    collections::HashMap,
    net::Ipv6Addr,
    sync::{Arc, Mutex, Weak},
};
use tokio::{
    io::{copy_bidirectional, AsyncReadExt, AsyncWriteExt},
    net::{TcpListener, TcpStream},
    task::AbortHandle,
};

#[derive(Deserialize, Clone, Copy, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Kind {
    Local,
    Remote,
    Socks,
}

#[derive(Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Tunnel {
    pub id: String,
    pub kind: Kind,
    pub listen_host: String,
    pub listen_port: u16,
    #[serde(default)]
    pub target_host: String,
    #[serde(default)]
    pub target_port: u16,
}

/// Port the server opened for us -> address on this side. The handler looks here when the server reports a visitor.
pub type RemoteMap = Arc<Mutex<HashMap<u32, (String, u16)>>>;

enum Running {
    Listener(AbortHandle),
    Remote { host: String, port: u32 },
}

#[derive(Default)]
pub struct Tunnels(Mutex<HashMap<String, Running>>);

impl Tunnels {
    pub fn ids(&self) -> Vec<String> {
        self.0.lock().unwrap().keys().cloned().collect()
    }

    /// Closes the ports listening on this computer. Those on the server close with the connection.
    pub fn stop_all(&self) {
        for (_, t) in self.0.lock().unwrap().drain() {
            if let Running::Listener(task) = t {
                task.abort();
            }
        }
    }
}

impl Core {
    pub async fn tunnel_start(self: &Arc<Self>, conn_id: &str, t: Tunnel) -> Result<()> {
        let conn = self.conn(conn_id)?;
        if conn.tunnels.0.lock().unwrap().contains_key(&t.id) {
            return Ok(());
        }
        let running = if t.kind == Kind::Remote {
            let port = conn
                .handle
                .tcpip_forward(&t.listen_host, t.listen_port as u32)
                .await
                .map_err(|_| {
                    anyhow!(trf!(
                        "The server refused to open port {}",
                        "Server không cho mở cổng {}",
                        t.listen_port
                    ))
                })?;
            // The server answers 0 when it opened exactly the port we asked for.
            let port = if port == 0 {
                t.listen_port as u32
            } else {
                port
            };
            let target = (t.target_host.clone(), t.target_port);
            conn.remote_targets.lock().unwrap().insert(port, target);
            Running::Remote {
                host: t.listen_host.clone(),
                port,
            }
        } else {
            let listener = TcpListener::bind((t.listen_host.as_str(), t.listen_port))
                .await
                .map_err(|e| {
                    anyhow!(trf!(
                        "Could not listen on {}:{}: {e}",
                        "Không mở được cổng {}:{}: {e}",
                        t.listen_host,
                        t.listen_port
                    ))
                })?;
            let task = tokio::spawn(accept_loop(listener, Arc::downgrade(&conn), t.clone()));
            Running::Listener(task.abort_handle())
        };
        conn.tunnels.0.lock().unwrap().insert(t.id, running);
        Ok(())
    }

    pub async fn tunnel_stop(&self, conn_id: &str, id: &str) -> Result<()> {
        let conn = self.conn(conn_id)?;
        let running = conn.tunnels.0.lock().unwrap().remove(id);
        match running {
            Some(Running::Listener(task)) => task.abort(),
            Some(Running::Remote { host, port }) => {
                conn.remote_targets.lock().unwrap().remove(&port);
                conn.handle.cancel_tcpip_forward(host, port).await?;
            }
            None => {}
        }
        Ok(())
    }
}

async fn accept_loop(listener: TcpListener, conn: Weak<Conn>, t: Tunnel) {
    while let Ok((mut client, from)) = listener.accept().await {
        let Some(conn) = conn.upgrade() else { return };
        let t = t.clone();
        tokio::spawn(async move {
            let _ = client.set_nodelay(true);
            let (host, port) = match t.kind {
                Kind::Socks => socks_request(&mut client).await?,
                _ => (t.target_host, t.target_port),
            };
            let opened = conn
                .handle
                .channel_open_direct_tcpip(
                    host,
                    port as u32,
                    from.ip().to_string(),
                    from.port() as u32,
                )
                .await;
            // Do not hold Conn while copying: ending the session then closes the channel by itself.
            drop(conn);
            if t.kind == Kind::Socks {
                let code = if opened.is_ok() { 0 } else { 5 };
                client.write_all(&[5, code, 0, 1, 0, 0, 0, 0, 0, 0]).await?;
            }
            copy_bidirectional(&mut client, &mut opened?.into_stream()).await?;
            anyhow::Ok(())
        });
    }
}

/// The smallest SOCKS5 handshake: no password, only CONNECT. Host names are left for the server to look up.
async fn socks_request(s: &mut TcpStream) -> Result<(String, u16)> {
    let mut head = [0; 2];
    s.read_exact(&mut head).await?;
    if head[0] != 5 {
        bail!("not SOCKS5");
    }
    let mut methods = vec![0; head[1] as usize];
    s.read_exact(&mut methods).await?;
    if !methods.contains(&0) {
        s.write_all(&[5, 0xff]).await?;
        bail!("SOCKS5 client requires authentication");
    }
    s.write_all(&[5, 0]).await?;

    let mut request = [0; 4];
    s.read_exact(&mut request).await?;
    let host = match request[3] {
        1 => {
            let mut ip = [0; 4];
            s.read_exact(&mut ip).await?;
            std::net::Ipv4Addr::from(ip).to_string()
        }
        3 => {
            let mut name = vec![0; s.read_u8().await? as usize];
            s.read_exact(&mut name).await?;
            String::from_utf8(name)?
        }
        4 => {
            let mut ip = [0; 16];
            s.read_exact(&mut ip).await?;
            Ipv6Addr::from(ip).to_string()
        }
        _ => bail!("bad SOCKS5 address"),
    };
    let port = s.read_u16().await?;
    if request[1] != 1 {
        s.write_all(&[5, 7, 0, 1, 0, 0, 0, 0, 0, 0]).await?;
        bail!("unsupported SOCKS5 command");
    }
    Ok((host, port))
}
