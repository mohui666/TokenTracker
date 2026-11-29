use std::fs::{self, OpenOptions};
use std::io::Write;
use std::os::unix::fs::OpenOptionsExt;
use std::path::Path;

use serde::{Deserialize, Serialize};

pub const MAXIMUM_BYTES: usize = 5 * 1024 * 1024;

#[derive(Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
pub struct ExportMessage {
    #[serde(rename = "type")]
    pub kind: String,
    pub request_id: String,
    pub filename: String,
    pub content: String,
    pub format: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ExportResult {
    pub request_id: String,
    pub saved: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub filename: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error_code: Option<&'static str>,
}

impl ExportMessage {
    fn valid(&self) -> bool {
        let Some(stem) = self
            .filename
            .strip_prefix("tokentracker-local-")
            .and_then(|name| name.strip_suffix(&format!(".{}", self.format)))
        else {
            return false;
        };
        let request = self.request_id.as_bytes();
        self.kind == "saveLocalUsageExport"
            && self.format == "json"
            && !stem.is_empty()
            && stem.len() <= 151
            && stem.as_bytes()[0].is_ascii_alphanumeric()
            && stem
                .bytes()
                .all(|byte| byte.is_ascii_alphanumeric() || byte == b'_' || byte == b'-')
            && request.len() == 36
            && request.iter().enumerate().all(|(index, byte)| {
                if matches!(index, 8 | 13 | 18 | 23) {
                    *byte == b'-'
                } else {
                    byte.is_ascii_hexdigit()
                }
            })
            && !self.content.is_empty()
            && self.content.len() <= MAXIMUM_BYTES
            && !self.content.contains('\0')
            && (self.format != "json"
                || serde_json::from_str::<serde_json::Value>(&self.content)
                    .map(|value| value.is_object())
                    .unwrap_or(false))
    }

    pub fn failure(&self, code: &'static str) -> ExportResult {
        ExportResult {
            request_id: self.request_id.clone(),
            saved: false,
            filename: None,
            error_code: Some(code),
        }
    }

    // The native host resolves Downloads; callers cannot supply a directory.
    pub fn save(&self, directory: &Path) -> ExportResult {
        if !self.valid() {
            return self.failure("invalid_export");
        }
        let stem = &self.filename[..self.filename.len() - self.format.len() - 1];
        for index in 0..1000 {
            let name = if index == 0 {
                self.filename.clone()
            } else {
                format!("{stem}-{index}.{}", self.format)
            };
            let target = directory.join(&name);
            let mut file = match OpenOptions::new()
                .write(true)
                .create_new(true)
                .mode(0o600)
                .custom_flags(libc::O_NOFOLLOW)
                .open(&target)
            {
                Ok(file) => file,
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(_) => return self.failure("save_failed"),
            };
            if file
                .write_all(self.content.as_bytes())
                .and_then(|()| file.sync_all())
                .is_err()
            {
                drop(file);
                let _ = fs::remove_file(target);
                return self.failure("save_failed");
            }
            return ExportResult {
                request_id: self.request_id.clone(),
                saved: true,
                filename: Some(name),
                error_code: None,
            };
        }
        self.failure("save_failed")
    }
}

pub fn permits_source(
    label: &str,
    source_origin: &str,
    current_origin: &str,
    managed: &str,
) -> bool {
    let expected = managed.strip_suffix('/').unwrap_or(managed);
    let port = expected
        .strip_prefix("http://127.0.0.1:")
        .filter(|port| port.bytes().all(|byte| byte.is_ascii_digit()))
        .and_then(|port| {
            port.parse::<u16>()
                .ok()
                .filter(|value| value.to_string() == port)
        });
    label == "main"
        && port.is_some_and(|value| value > 0)
        && source_origin == expected
        && current_origin == expected
}

pub fn capability_url(managed: &str) -> Option<String> {
    let origin = managed.strip_suffix('/').unwrap_or(managed);
    permits_source("main", origin, origin, managed).then(|| format!("{origin}/*"))
}

#[cfg(target_os = "linux")]
#[tauri::command]
pub fn save_local_usage_export(
    webview: tauri::Webview,
    app: tauri::AppHandle,
    state: tauri::State<'_, crate::server::DashboardBaseUrl>,
    message: ExportMessage,
) -> ExportResult {
    use tauri::Manager;
    let current = webview
        .url()
        .ok()
        .map(|url| url.origin().ascii_serialization())
        .unwrap_or_default();
    let managed = state.get().unwrap_or_default();
    // The runtime ACL binds this command to the managed server's exact origin.
    // Tauri's Linux IPC initialization and invoke key exclude external frames.
    if webview.window().label() != "main"
        || !permits_source(webview.label(), &current, &current, &managed)
    {
        return message.failure("forbidden_source");
    }
    match app.path().download_dir() {
        Ok(directory) => message.save(&directory),
        Err(_) => message.failure("save_failed"),
    }
}
