//! What makes this app itself. The rest of the code asks here instead of repeating a name.

/// The identifier in tauri.conf.json. Settings and passwords are kept under the plain name "unixterm", see config.rs.
pub const ID: &str = "io.github.unixterm";
/// owner/name on GitHub, where new versions come from. It must be public, the app does not sign in.
pub const REPO: &str = "baodt278/unixterm";
