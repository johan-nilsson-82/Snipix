use serde::Serialize;

/// Errors cross IPC as `{ kind, message }`, so the UI can react to the kind.
#[derive(Debug, Clone, thiserror::Error, Serialize)]
#[serde(tag = "kind", content = "message", rename_all = "camelCase")]
pub enum AppError {
    // Only macOS reports this today.
    #[cfg_attr(not(target_os = "macos"), allow(dead_code))]
    #[error("{0}")]
    PermissionDenied(String),
    #[error("{0}")]
    Capture(String),
    #[error("{0}")]
    Clipboard(String),
    #[error("{0}")]
    File(String),
    #[error("{0}")]
    Shortcut(String),
    #[error("{0}")]
    Invalid(String),
}

pub type AppResult<T> = Result<T, AppError>;
