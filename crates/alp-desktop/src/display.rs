//! Window display inspection for the Tauri 2 desktop shell.
//!
//! The desktop shell uses a strictly solid, opaque Linear-style surface
//! (`transparent: false`, zero compositor blur, zero translucent fill). This
//! module only *inspects* which windowing session and display handles the
//! native window received; it never requests blur or a tint. The former
//! `glass` module (and its `GlassMode` blur/tint selection, dead code with
//! `#[allow(dead_code)]` persistence helpers) was deleted on 2026-12-06 when
//! the glass system was dropped. Honors `unsafe_code = "deny"` using safe
//! `raw-window-handle 0.6`.

use std::fmt;

use raw_window_handle::{HasDisplayHandle, HasWindowHandle, RawDisplayHandle, RawWindowHandle};
use serde::{Deserialize, Serialize};

/// Inspection report of the window handle and desktop session.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct DisplayReport {
    /// Session type (`wayland`, `x11` or `unknown`).
    pub session: String,
    /// Desktop name from `XDG_CURRENT_DESKTOP`.
    pub desktop: String,
    /// Handle kind reported by raw-window-handle.
    pub handle: String,
    /// Human-readable explanation.
    pub detail: String,
}

impl DisplayReport {
    /// Initial safe fallback used before the native window is created.
    #[must_use]
    pub fn pending() -> Self {
        Self {
            session: std::env::var("XDG_SESSION_TYPE").unwrap_or_else(|_| "unknown".into()),
            desktop: std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_else(|_| "unknown".into()),
            handle: "pending".into(),
            detail: "Waiting for the window handle; the surface is opaque by design.".into(),
        }
    }

    /// Badge description for UI display.
    #[must_use]
    pub fn badge(&self) -> String {
        "Surface: opaque solid".into()
    }
}

impl fmt::Display for DisplayReport {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(
            f,
            "{} ({} · {} · {})",
            self.badge(),
            self.session,
            self.desktop,
            self.handle
        )
    }
}

/// Inspect the native Tauri WebviewWindow; blur is intentionally never requested.
pub fn probe<W: HasWindowHandle + HasDisplayHandle>(window: &W) -> DisplayReport {
    let handle = window
        .window_handle()
        .ok()
        .map(|h| match h.as_raw() {
            RawWindowHandle::Wayland(_) => "wayland",
            RawWindowHandle::Xlib(_) | RawWindowHandle::Xcb(_) => "x11",
            _ => "unsupported",
        })
        .unwrap_or("unknown");

    let display = window
        .display_handle()
        .ok()
        .map(|d| match d.as_raw() {
            RawDisplayHandle::Wayland(_) => "wayland",
            RawDisplayHandle::Xlib(_) | RawDisplayHandle::Xcb(_) => "x11",
            _ => "unsupported",
        })
        .unwrap_or("unknown");

    let session = std::env::var("XDG_SESSION_TYPE").unwrap_or_else(|_| display.into());
    let desktop = std::env::var("XDG_CURRENT_DESKTOP").unwrap_or_else(|_| "unknown".into());

    DisplayReport {
        session,
        desktop,
        handle: format!("{handle}/{display}"),
        detail: "Opaque solid Linear window surface (blur disabled by design standard).".into(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pending_report_is_opaque_by_default() {
        let report = DisplayReport::pending();
        assert_eq!(report.handle, "pending");
        assert!(report.detail.contains("opaque"));
        assert_eq!(report.badge(), "Surface: opaque solid");
    }

    #[test]
    fn display_impl_mentions_surface_and_session() {
        let report = DisplayReport {
            session: "wayland".into(),
            desktop: "KDE".into(),
            handle: "wayland/wayland".into(),
            detail: "test".into(),
        };
        let rendered = report.to_string();
        assert!(rendered.contains("opaque solid"));
        assert!(rendered.contains("wayland"));
        assert!(rendered.contains("KDE"));
    }
}
