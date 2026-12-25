# UnixTerm

[Tiếng Việt](README.vi.md) · English

A MobaXterm-style SSH and SFTP client for Ubuntu and Debian: saved sessions, tabbed terminals, and a file browser that follows your shell. Built with Rust and Tauri 2; the package is about 8 MB. The interface is in English and Vietnamese.

![UnixTerm, Classic look](docs/classic.png)

![UnixTerm, Claude look with MultiExec](docs/claude.png)

## Install

Download the `.deb` for your machine from [Releases](https://github.com/baodt278/unixterm/releases/latest) (`amd64` for Intel/AMD, `arm64` for ARM), then:

```bash
sudo apt install ./UnixTerm_*_amd64.deb
```

Needs Ubuntu 22.04 or later, or Debian 12 or later. Open **UnixTerm** from the app menu or run `unixterm`. To remove it: `sudo apt remove unix-term`.

## Features

- **Sessions**: folders, search, quick connect (`user@host:22`), import from `~/.ssh/config` and MobaXterm (`.mxtsessions`), export and restore.
- **Terminal**: tabs, copy on select, right-click paste, search, zoom, and `R` to reconnect when a session drops.
- **SFTP sidebar**: opens with every SSH session and follows `cd`. Drop files on the window to upload. Double-click a file to edit it; saving uploads it back.
- **Two-pane SFTP**: this computer on the left, the server on the right.
- **MultiExec**: type once, run in several sessions.
- **Jump hosts**: reach a server through one or more gateways (`ProxyJump`).
- **Tunnels**: local (`-L`), remote (`-R`) and SOCKS5 (`-D`) port forwarding, restarted on reconnect.
- **Macros**: save the commands you use often and run them with a double-click.
- **Server stats**: CPU, RAM, disk, network, load and uptime under the terminal (Linux servers).
- **Login**: password, key file (OpenSSH, PEM, PuTTY `.ppk`), ssh-agent, one-time codes.
- **Five looks**: Classic, Modern, Flat, Claude and Glass, each in light or dark, with adjustable window opacity.
- **Updates**: checks GitHub once a day and installs only when you click. Downloads are verified against GitHub's SHA-256. Turn it off in Settings.

## Shortcuts

| Keys | Action |
| --- | --- |
| `Ctrl+Shift+N` | New session |
| `Ctrl+Tab`, `Ctrl+Shift+Tab` | Switch tabs |
| `Ctrl+Shift+W` | Close tab |
| `Ctrl+Shift+M` | MultiExec |
| `Ctrl+Shift+B` | Show or hide the sidebar |
| `Ctrl+Shift+C`, `Ctrl+Shift+V` | Copy, paste |
| `Ctrl+Shift+F` | Find in the terminal |
| `Ctrl` + mouse wheel | Zoom |
| `F11` | Full screen |

## Where your data lives

| What | Where |
| --- | --- |
| Sessions and settings | `~/.config/unixterm/config.json`, never containing passwords |
| Passwords and passphrases | GNOME Keyring, only if you tick "Remember" |
| Trusted server keys | `~/.ssh/known_hosts`, shared with `ssh` |

If a server's key no longer matches `known_hosts`, UnixTerm refuses to connect and tells you how to remove the old key.

UnixTerm installs nothing on your servers. Following `cd` and the server stats read `/proc` over a separate SSH channel.

## Known limits

- Linux only. The `arm64` package is built and tested automatically but has not been tried on a real ARM desktop.
- One-time codes, ssh-agent and `.ppk` keys are implemented but have had little real-world testing. Please open an issue if one fails.

## Development

Needs Node 22.18 or later, Rust, and these libraries:

```bash
sudo apt install build-essential pkg-config libwebkit2gtk-4.1-dev
npm install
npm run tauri dev      # run with hot reload
npm run tauri build    # build the .deb
```

```bash
./check.sh             # every check, the same one GitHub runs
./check.sh --ssh       # the tests that need a real SSH server, run in Docker
./check.sh --audit     # known holes in libraries
```

| File | Purpose |
| --- | --- |
| `src-tauri/src/ssh.rs` | Connecting, host keys, login, shell, jump hosts |
| `src-tauri/src/sftp.rs` | Browsing, transfers, remote editing |
| `src-tauri/src/tunnel.rs` | Port forwarding |
| `src-tauri/src/monitor.rs` | Server stats |
| `src-tauri/src/config.rs` | Settings, keyring, importers |
| `src-tauri/src/update.rs` | Updates from GitHub Releases |
| `src/tabs.ts`, `src/filepane.ts` | Terminal and SFTP tabs, file list |
| `src/appearance.ts`, `src/looks.css` | The five looks |

Before changing anything, read these (in Vietnamese):

- [Requirements](docs/REQUIREMENTS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Code style](docs/CODE_STYLE.md)
- [Design](docs/DESIGN.md)
- [Testing](docs/TESTING.md)
- [Releasing](docs/RELEASING.md)
- [Lessons](docs/LESSONS.md)
- [Changelog](CHANGELOG.md)

## License

[MIT](LICENSE)
