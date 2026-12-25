//! Tests against a real SSH server. Skipped by default; `./check.sh --ssh` starts that server and runs them.
//! They need UNIXTERM_TEST_PORT to name an sshd on 127.0.0.1 with the account demo/demo123.

use crate::{
    sftp::{self, Direction},
    ssh::{Core, Params, Reply, ShellCmd, Ui},
    tunnel::{Kind, Tunnel},
};
use serde_json::Value;
use std::{
    sync::{Arc, Mutex, OnceLock, Weak},
    time::Duration,
};

/// A stand-in for the window: answers every question by itself and writes down the events.
#[derive(Default)]
struct Shared {
    core: OnceLock<Weak<Core>>,
    events: Mutex<Vec<(String, Value)>>,
    passwords: Mutex<Vec<&'static str>>,
}
struct Fake(Arc<Shared>);
impl Ui for Fake {
    fn emit(&self, event: &str, p: Value) {
        self.0
            .events
            .lock()
            .unwrap()
            .push((event.into(), p.clone()));
        if event == "prompt" {
            let answers = match p["kind"].as_str() {
                Some("hostkey") => vec![],
                _ => vec![self.0.passwords.lock().unwrap().remove(0).to_string()],
            };
            let core = self.0.core.get().unwrap().upgrade().unwrap();
            let id = p["id"].as_u64().unwrap();
            core.reply(
                id,
                Some(Reply {
                    answers,
                    remember: false,
                }),
            );
        }
    }
}

type Screen = Arc<Mutex<Vec<u8>>>;

async fn open(
    passwords: Vec<&'static str>,
) -> (Arc<Core>, Arc<Shared>, Screen, anyhow::Result<()>) {
    open_via(passwords, None).await
}

async fn open_via(
    passwords: Vec<&'static str>,
    jump: Option<Box<Params>>,
) -> (Arc<Core>, Arc<Shared>, Screen, anyhow::Result<()>) {
    // A known_hosts of its own: never touch the ~/.ssh of whoever runs this.
    static HOME: OnceLock<tempfile::TempDir> = OnceLock::new();
    HOME.get_or_init(|| {
        let d = tempfile::tempdir().unwrap();
        std::env::set_var("HOME", d.path());
        std::env::remove_var("SSH_AUTH_SOCK");
        std::env::set_var("DBUS_SESSION_BUS_ADDRESS", "unix:path=/nonexistent");
        d
    });
    let shared = Arc::new(Shared::default());
    *shared.passwords.lock().unwrap() = passwords;
    let core = Core::new(Box::new(Fake(shared.clone())));
    let _ = shared.core.set(Arc::downgrade(&core));
    let screen = Screen::default();
    let s = screen.clone();
    let params = Params {
        host: "127.0.0.1".into(),
        port: std::env::var("UNIXTERM_TEST_PORT")
            .unwrap()
            .parse()
            .unwrap(),
        user: "demo".into(),
        auth: "auto".into(),
        key_path: String::new(),
        shell: true,
        cols: 80,
        rows: 24,
        jump,
    };
    // Through a jump host the address is seen from inside the container, where sshd is on port 22.
    let port = if params.jump.is_some() {
        22
    } else {
        params.port
    };
    let params = Params { port, ..params };
    let out = Arc::new(move |b: Vec<u8>| s.lock().unwrap().extend(b));
    let r = core.connect("c", params, out).await;
    (core, shared, screen, r)
}

async fn until(what: &str, f: impl Fn() -> bool) {
    for _ in 0..80 {
        if f() {
            return;
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
    }
    panic!("waited too long for: {what}");
}

fn type_in(core: &Core, text: &str) {
    core.conn("c").unwrap().send(ShellCmd::Data(text.into()));
}

fn shows(screen: &Screen, text: &str) -> bool {
    String::from_utf8_lossy(&screen.lock().unwrap()).contains(text)
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn shell_follow_and_exit() {
    let (core, shared, screen, r) = open(vec!["wrong", "demo123"]).await;
    r.unwrap();
    type_in(&core, "echo sum-$((40+2))\r");
    until("echo", || shows(&screen, "sum-42")).await;
    core.conn("c").unwrap().send(ShellCmd::Resize(132, 40));
    type_in(&core, "stty size\r");
    until("resize", || shows(&screen, "40 132")).await;

    core.follow("c").await.unwrap();
    let cwd = |p: &str| {
        let events = shared.events.lock().unwrap();
        events.iter().any(|(e, v)| e == "cwd" && v["path"] == p)
    };
    until("the first cwd", || cwd("/home/demo")).await;
    type_in(&core, "cd project/src\r");
    until("cwd after cd", || cwd("/home/demo/project/src")).await;

    type_in(&core, "exit 3\r");
    let closed = || {
        let events = shared.events.lock().unwrap();
        events.iter().any(|(e, v)| e == "closed" && v["exit"] == 3)
    };
    until("closed", closed).await;
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn wrong_password_gives_up() {
    let (_, _, _, r) = open(vec!["a", "b", "c", "d"]).await;
    let e = format!("{:#}", r.unwrap_err());
    assert!(e.contains("wrong"), "{e}");
}

/// The server sends more than the window can draw: reading must stop at the limit and go on after an ack.
#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn slow_terminal_applies_backpressure() {
    let (core, _, screen, r) = open(vec!["demo123"]).await;
    r.unwrap();
    type_in(
        &core,
        "head -c 6000000 /dev/zero | tr '\\0' x; echo; echo done-$((1+1))\r",
    );
    tokio::time::sleep(Duration::from_secs(2)).await;
    let stuck = screen.lock().unwrap().len();
    assert!((1 << 20..2 << 20).contains(&stuck), "received {stuck}");
    let mut acked = 0;
    for _ in 0..400 {
        let n = screen.lock().unwrap().len();
        core.conn("c").unwrap().ack((n - acked) as i64);
        acked = n;
        if shows(&screen, "done-2") {
            return;
        }
        tokio::time::sleep(Duration::from_millis(20)).await;
    }
    panic!("did not go on after the ack");
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn sftp_round_trip() {
    let (core, shared, _, r) = open(vec!["demo123"]).await;
    r.unwrap();
    let s = core.sftp("c").await.unwrap();
    assert_eq!(s.realpath(".").await.unwrap(), "/home/demo");
    let _ = s.delete("/home/demo/t").await;
    s.mkdir("/home/demo/t").await.unwrap();

    let dir = tempfile::tempdir().unwrap();
    let src = dir.path().join("cây thư mục");
    std::fs::create_dir_all(src.join("sub/rỗng")).unwrap();
    let big: Vec<u8> = (0..20_000_003u32).map(|i| (i * 31 % 251) as u8).collect();
    std::fs::write(src.join("big.bin"), &big).unwrap();
    std::fs::write(src.join("sub/empty"), "").unwrap();
    for i in 0..50 {
        std::fs::write(src.join(format!("sub/{i}.txt")), i.to_string()).unwrap();
    }
    std::os::unix::fs::symlink("..", src.join("sub/loop")).unwrap();

    let up = Direction::Upload {
        locals: vec![src.clone()],
        dest: "/home/demo/t".into(),
    };
    sftp::transfer(&core, "c", "u".into(), up).await.unwrap();
    let remote = "/home/demo/t/cây thư mục";
    assert_eq!(s.list(&format!("{remote}/sub")).await.unwrap().len(), 52);

    let dest = dir.path().join("về");
    std::fs::create_dir(&dest).unwrap();
    for _ in 0..2 {
        let down = Direction::Download {
            remotes: vec![remote.into()],
            dest: dest.clone(),
        };
        sftp::transfer(&core, "c", "d".into(), down).await.unwrap();
    }
    assert_eq!(
        std::fs::read(dest.join("cây thư mục/big.bin")).unwrap(),
        big
    );
    assert_eq!(
        std::fs::read(dest.join("cây thư mục (1)/sub/49.txt")).unwrap(),
        b"49"
    );
    assert!(dest.join("cây thư mục/sub/rỗng").is_dir());

    // Overwriting with a shorter file must not leave the old ending behind.
    std::fs::write(src.join("big.bin"), "ngắn").unwrap();
    let locals = vec![src.join("big.bin")];
    let up = Direction::Upload {
        locals,
        dest: remote.into(),
    };
    sftp::transfer(&core, "c", "u2".into(), up).await.unwrap();
    let list = s.list(remote).await.unwrap();
    assert_eq!(list.iter().find(|e| e.name == "big.bin").unwrap().size, 6);

    let file = format!("{remote}/big.bin");
    s.chmod(&file, 0o600).await.unwrap();
    assert!(s.rename(&file, &format!("{remote}/sub")).await.is_err());
    s.rename(&file, &format!("{remote}/b2")).await.unwrap();
    let list = s.list(remote).await.unwrap();
    assert_eq!(list.iter().find(|e| e.name == "b2").unwrap().mode, 0o600);

    // Editing: saving the temporary copy must reach the server.
    let local = sftp::edit(&core, "c", format!("{remote}/b2"))
        .await
        .unwrap();
    tokio::time::sleep(Duration::from_millis(900)).await;
    std::fs::write(&local, "đã sửa").unwrap();
    until("edited", || {
        shared
            .events
            .lock()
            .unwrap()
            .iter()
            .any(|(e, _)| e == "edited")
    })
    .await;
    let list = s.list(remote).await.unwrap();
    let b2 = list.iter().find(|e| e.name == "b2").unwrap();
    assert_eq!((b2.size, b2.mode), ("đã sửa".len() as u64, 0o600));

    s.delete("/home/demo/t").await.unwrap();
    assert!(s.list("/home/demo/t").await.is_err());
    assert!(s
        .list("/root")
        .await
        .unwrap_err()
        .to_string()
        .contains("denied"));
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn cancelled_download_leaves_nothing() {
    let (core, _, _, r) = open(vec!["demo123"]).await;
    r.unwrap();
    let dir = tempfile::tempdir().unwrap();
    let down = Direction::Download {
        remotes: vec!["/home/demo/big.bin".into(); 6],
        dest: dir.path().into(),
    };
    let task = {
        let core = core.clone();
        tokio::spawn(async move { sftp::transfer(&core, "c", "x".into(), down).await })
    };
    until("the download to start", || {
        dir.path().join("big.bin.part").exists()
    })
    .await;
    core.transfers.lock().unwrap()["x"].notify_one();
    assert!(task
        .await
        .unwrap()
        .unwrap_err()
        .to_string()
        .contains("Cancelled"));
    let left: Vec<_> = std::fs::read_dir(dir.path()).unwrap().flatten().collect();
    assert!(
        left.iter().all(|f| f.path().extension().unwrap() != "part"),
        "{left:?}"
    );
}

fn test_port() -> u16 {
    std::env::var("UNIXTERM_TEST_PORT")
        .unwrap()
        .parse()
        .unwrap()
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn goes_through_jump_host() {
    let jump = Params {
        host: "127.0.0.1".into(),
        port: test_port(),
        user: "demo".into(),
        auth: "password".into(),
        key_path: String::new(),
        shell: false,
        cols: 0,
        rows: 0,
        jump: None,
    };
    let (core, _, screen, r) = open_via(vec!["demo123", "demo123"], Some(Box::new(jump))).await;
    r.unwrap();
    type_in(&core, "echo $SSH_CONNECTION-done\r");
    until("the way through the jump host", || {
        shows(&screen, "127.0.0.1 22-done")
    })
    .await;
    assert_eq!(
        core.sftp("c").await.unwrap().realpath(".").await.unwrap(),
        "/home/demo"
    );
}

async fn http_get(addr: (&str, u16), before: &[u8]) -> String {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let mut s = tokio::net::TcpStream::connect(addr).await.unwrap();
    if !before.is_empty() {
        s.write_all(&[5, 1, 0]).await.unwrap();
        s.read_exact(&mut [0; 2]).await.unwrap();
        s.write_all(before).await.unwrap();
        let mut reply = [0; 10];
        s.read_exact(&mut reply).await.unwrap();
        assert_eq!(reply[1], 0);
    }
    s.write_all(b"GET / HTTP/1.0\r\n\r\n").await.unwrap();
    let mut text = String::new();
    s.read_to_string(&mut text).await.unwrap();
    text
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn tunnels_in_three_directions() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let (core, _, screen, r) = open(vec!["demo123"]).await;
    r.unwrap();
    let tunnel = |id: &str, kind, listen_port, target_port| Tunnel {
        id: id.into(),
        kind,
        listen_host: "127.0.0.1".into(),
        listen_port,
        target_host: "localhost".into(),
        target_port,
    };
    core.tunnel_start("c", tunnel("l", Kind::Local, 18081, 8000))
        .await
        .unwrap();
    assert!(http_get(("127.0.0.1", 18081), &[]).await.contains("200 OK"));

    core.tunnel_start("c", tunnel("s", Kind::Socks, 18082, 0))
        .await
        .unwrap();
    let mut request = vec![5, 1, 0, 3, 9];
    request.extend(b"localhost");
    request.extend(8000u16.to_be_bytes());
    assert!(http_get(("127.0.0.1", 18082), &request)
        .await
        .contains("200 OK"));

    let here = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = here.local_addr().unwrap().port();
    tokio::spawn(async move {
        let (mut s, _) = here.accept().await.unwrap();
        let _ = s.read(&mut [0; 1024]).await;
        s.write_all(b"HTTP/1.0 200 OK\r\n\r\nfrom-this-side-42")
            .await
            .unwrap();
    });
    core.tunnel_start("c", tunnel("r", Kind::Remote, 18083, port))
        .await
        .unwrap();
    type_in(&core, "wget -qO- http://127.0.0.1:18083/\r");
    until("tunnel remote", || shows(&screen, "from-this-side-42")).await;

    // A port already in use must give an error, not silence.
    let e = core
        .tunnel_start("c", tunnel("x", Kind::Local, 18081, 8000))
        .await;
    assert!(e.unwrap_err().to_string().contains("18081"));
    core.tunnel_stop("c", "l").await.unwrap();
    tokio::time::sleep(Duration::from_millis(100)).await;
    assert!(tokio::net::TcpStream::connect("127.0.0.1:18081")
        .await
        .is_err());
    core.disconnect("c");
    tokio::time::sleep(Duration::from_millis(300)).await;
    assert!(tokio::net::TcpStream::connect("127.0.0.1:18082")
        .await
        .is_err());
}

#[tokio::test(flavor = "multi_thread")]
#[ignore]
async fn monitors_server() {
    let (core, shared, _, r) = open(vec!["demo123"]).await;
    r.unwrap();
    core.monitor("c").await.unwrap();
    until("the numbers", || {
        let events = shared.events.lock().unwrap();
        events.iter().any(|(e, v)| {
            e == "stats"
                && v["stats"]["cpu"].is_number()
                && v["stats"]["memTotal"].as_u64() > Some(0)
                && v["stats"]["diskTotal"].as_u64() > Some(0)
        })
    })
    .await;
}
