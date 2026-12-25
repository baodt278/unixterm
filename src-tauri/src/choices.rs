//! The fonts and text editors of this computer, so that Settings can offer them instead of asking for a name.
//! It uses GTK, so call it from the main thread.

use gtk::{gdk, gio, prelude::*};
use serde::Serialize;
use std::path::PathBuf;

#[derive(Serialize)]
pub struct Editor {
    /// Name of the .desktop file, for example "org.gnome.TextEditor.desktop".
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
        // Fixed width, but not fonts for typing commands.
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

/// A text editor with its own window that can take a file. Those running in a terminal (vim, nano) are left out
/// because there is no terminal to show them in, and office suites because they ruin config files.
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

    /// Prints the real lists of this computer: `cargo test this_machine -- --ignored --nocapture`.
    #[test]
    #[ignore = "needs a screen"]
    fn this_machine() {
        // GitHub has no screen, so there is nothing to list.
        if gtk::init().is_err() {
            return;
        }
        let c = list();
        println!("fonts: {:?}\ndefault: {:?}", c.fonts, c.default_editor);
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
