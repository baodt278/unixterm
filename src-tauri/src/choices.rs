//! Phông và trình soạn thảo có sẵn trên máy, để Cài đặt cho chọn thay vì bắt gõ tên.
//! Dùng GTK nên phải gọi từ luồng chính.

use gtk::{gdk, gio, prelude::*};
use serde::Serialize;
use std::path::PathBuf;

#[derive(Serialize)]
pub struct Editor {
    /// Tên file .desktop, ví dụ "org.gnome.TextEditor.desktop".
    pub id: String,
    pub name: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Choices {
    pub fonts: Vec<String>,
    pub editors: Vec<Editor>,
    pub default_editor: Option<String>,
}

pub fn list() -> Choices {
    let mut fonts: Vec<String> = gdk::pango_context_get()
        .map(|c| c.list_families())
        .unwrap_or_default()
        .iter()
        .filter(|f| f.is_monospace())
        .map(|f| f.name().to_string())
        // Có bề rộng cố định nhưng không phải phông chữ để gõ lệnh.
        .filter(|n| !n.contains("Emoji") && !n.contains("SignWriting") && n != "Monospace")
        .collect();
    fonts.sort_by_key(|n| n.to_lowercase());
    fonts.dedup();

    let mut editors: Vec<Editor> = gio::AppInfo::all()
        .iter()
        .filter(|a| a.should_show())
        .filter_map(|a| {
            let id = a.id()?.to_string();
            is_editor(&std::fs::read_to_string(desktop_file(&id)?).ok()?).then(|| Editor {
                name: a.display_name().to_string(),
                id,
            })
        })
        .collect();
    editors.sort_by_key(|e| e.name.to_lowercase());
    editors.dedup_by(|a, b| a.id == b.id);

    Choices {
        fonts,
        editors,
        default_editor: gio::AppInfo::default_for_type("text/plain", false)
            .map(|a| a.display_name().to_string()),
    }
}

fn desktop_file(id: &str) -> Option<PathBuf> {
    let system = std::env::var("XDG_DATA_DIRS")
        .ok()
        .filter(|v| !v.is_empty())
        .unwrap_or_else(|| "/usr/local/share:/usr/share".into());
    dirs::data_dir()
        .into_iter()
        .chain(system.split(':').map(PathBuf::from))
        .map(|d| d.join("applications").join(id))
        .find(|p| p.is_file())
}

/// Trình soạn thảo có cửa sổ riêng và nhận được file. Bỏ loại chạy trong terminal (vim, nano)
/// vì không có terminal nào để hiện, và bỏ bộ văn phòng vì nó làm hỏng file cấu hình.
fn is_editor(desktop: &str) -> bool {
    let entry = desktop
        .split("\n[")
        .find(|s| s.trim_start_matches('[').starts_with("Desktop Entry]"))
        .unwrap_or("");
    let get = |key: &str| {
        entry
            .lines()
            .filter_map(|l| l.split_once('='))
            .find(|(k, _)| k.trim() == key)
            .map_or("", |(_, v)| v.trim())
    };
    let has = |list: &str, item: &str| list.split(';').any(|x| x == item);
    let categories = get("Categories");
    let edits = has(categories, "TextEditor")
        || has(categories, "IDE")
        || has(get("MimeType"), "text/plain");
    let takes_file = ["%f", "%F", "%u", "%U"]
        .iter()
        .any(|a| get("Exec").contains(a));
    edits && takes_file && get("Terminal") != "true" && !has(categories, "Office")
}

#[cfg(test)]
mod tests {
    use super::{is_editor, list};

    /// In ra danh sách thật của máy: `cargo test this_machine -- --ignored --nocapture`.
    #[test]
    #[ignore = "cần màn hình"]
    fn this_machine() {
        // CI không có màn hình thì không có gì để liệt kê.
        if gtk::init().is_err() {
            return;
        }
        let c = list();
        println!("phông: {:?}\nmặc định: {:?}", c.fonts, c.default_editor);
        c.editors
            .iter()
            .for_each(|e| println!("{} = {}", e.name, e.id));
        assert!(!c.fonts.is_empty());
    }

    #[test]
    fn recognises_graphical_editors() {
        let entry =
            |rest: &str| format!("[Desktop Entry]\nName=X\n{rest}\n[Desktop Action new]\nExec=x\n");
        assert!(is_editor(&entry("Exec=x %U\nMimeType=text/plain;a/b;")));
        assert!(is_editor(&entry(
            "Exec=idea %f\nCategories=Development;IDE;"
        )));
        assert!(!is_editor(&entry(
            "Exec=vim %F\nTerminal=true\nMimeType=text/plain;"
        )));
        assert!(!is_editor(&entry(
            "Exec=office %U\nCategories=Office;\nMimeType=text/plain;"
        )));
        assert!(!is_editor(&entry("Exec=viewer %U\nMimeType=image/png;")));
        assert!(!is_editor(&entry("Exec=x\nCategories=TextEditor;")));
    }
}
