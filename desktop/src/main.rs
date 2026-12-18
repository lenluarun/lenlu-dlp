#![cfg_attr(all(windows, not(debug_assertions)), windows_subsystem = "windows")]
mod host;
mod license;
mod media;
mod update;

type Result<T> = std::result::Result<T, Box<dyn std::error::Error + Send + Sync>>;
const VERSION: &str = env!("CARGO_PKG_VERSION");
fn platform() -> &'static str {
    if cfg!(windows) {
        "win"
    } else if cfg!(target_os = "macos") {
        if cfg!(target_arch = "aarch64") {
            "macarm"
        } else {
            "macintel"
        }
    } else {
        "linux"
    }
}

fn main() {
    let result = match std::env::args().nth(1).as_deref() {
        Some("--version") => {
            println!("LENLU DLP {VERSION}");
            return;
        }
        Some("--check-tools") => media::verify()
            .and_then(|_| host::runtime())
            .map(|_| println!("All bundled tools verified")),
        _ => host::start(),
    };
    if let Err(e) = result {
        eprintln!("{e}");
        if std::env::args().nth(1).is_none() {
            tinyfiledialogs::message_box_ok(
                "LENLU DLP",
                &e.to_string(),
                tinyfiledialogs::MessageBoxIcon::Error,
            );
        }
        std::process::exit(1)
    }
}
