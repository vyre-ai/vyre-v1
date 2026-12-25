// Native features around the page (spec 2.24 and 3.13): the tray icon and its menu, OS notifications, the file and folder dialog, the Needs you badge.
// The page owns every decision (the rules for what may interrupt live in apps/desktop/src/notify.ts); this side shows what it is told and checks what comes back.
//   notify(title, body, link)   show an OS banner; its link must be a vyre://open link
//   pick_paths(options)         open the system dialog; absolute paths come back, nothing is read from them here
//   set_badge(count)            Needs you count in the tray menu, its tooltip and the dock/taskbar badge
// The desktop notification plugin reports no click on macOS, Windows or Linux, so a press on a banner cannot be told from the window coming forward for any other reason (switching back from
// another app, the dock, the tray). A banner therefore opens nothing by itself: pressing it brings Vyre forward where it was, and the Inbox and the top bar show what is new. Reading a focus
// as a press pulled people away from their work seconds after a banner they had ignored (review 12 Nov 2026). Events: "vyre://tray" with "needs-you" when that tray item is chosen.

use crate::commands::AppState;
use crate::links;
use serde::Deserialize;
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_notification::NotificationExt;

pub const TRAY_ID: &str = "vyre-tray";
pub const TRAY_EVENT: &str = "vyre://tray";
const MAX_TITLE: usize = 120;
const MAX_BODY: usize = 240;
const MAX_FILTERS: usize = 8;

#[derive(Default)]
pub struct NativeState {
    pub needs: Mutex<Option<MenuItem<tauri::Wry>>>,
}

/// Printable text only, cut to `max` characters.
pub fn cut(s: &str, max: usize) -> String {
    s.chars().map(|c| if c.is_control() { ' ' } else { c }).collect::<String>().trim().chars().take(max).collect()
}

pub fn needs_label(count: u32) -> String {
    if count > 0 {
        format!("Needs you ({count})")
    } else {
        "Needs you".to_string()
    }
}

pub fn tooltip(count: u32) -> String {
    match count {
        0 => "Vyre".to_string(),
        1 => "Vyre, 1 thing needs you".to_string(),
        n => format!("Vyre, {n} things need you"),
    }
}

/// Only a Vyre `open` link may ride on a banner.
pub fn open_link_ok(link: &str) -> bool {
    links::parse(link).map_or(false, |l| l.action == "open")
}

#[tauri::command]
pub fn notify(app: AppHandle, _state: State<'_, AppState>, title: String, body: String, link: String) -> Result<(), String> {
    if !open_link_ok(&link) {
        return Err("a notification link must be a vyre://open link".to_string());
    }
    app.notification()
        .builder()
        .title(cut(&title, MAX_TITLE))
        .body(cut(&body, MAX_BODY))
        .show()
        .map_err(|e| e.to_string())?;
    // Content never goes to a log: the fact only.
    println!("vyre-desktop: notification shown");
    Ok(())
}

#[derive(Deserialize)]
pub struct Filter {
    pub name: String,
    pub extensions: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PickOptions {
    pub title: String,
    pub multiple: bool,
    pub directory: bool,
    pub filters: Vec<Filter>,
    pub start_in: Option<String>,
}

#[tauri::command]
pub async fn pick_paths(app: AppHandle, options: PickOptions) -> Result<Vec<String>, String> {
    let mut dialog = app.dialog().file().set_title(cut(&options.title, 80));
    if let Some(dir) = &options.start_in {
        dialog = dialog.set_directory(dir);
    }
    let picked: Vec<tauri_plugin_dialog::FilePath> = if options.directory {
        dialog.blocking_pick_folder().into_iter().collect()
    } else {
        for f in options.filters.iter().take(MAX_FILTERS) {
            let exts: Vec<&str> = f.extensions.iter().map(|e| e.as_str()).collect();
            dialog = dialog.add_filter(cut(&f.name, 40), &exts);
        }
        if options.multiple {
            dialog.blocking_pick_files().unwrap_or_default()
        } else {
            dialog.blocking_pick_file().into_iter().collect()
        }
    };
    Ok(picked.into_iter().filter_map(|f| f.into_path().ok()).map(|p| p.to_string_lossy().into_owned()).collect())
}

#[tauri::command]
pub fn set_badge(app: AppHandle, state: State<'_, AppState>, count: u32) {
    if let Ok(item) = state.native.needs.lock() {
        if let Some(item) = item.as_ref() {
            let _ = item.set_text(needs_label(count));
            let _ = item.set_enabled(count > 0);
        }
    }
    if let Some(tray) = app.tray_by_id(TRAY_ID) {
        let _ = tray.set_tooltip(Some(tooltip(count)));
    }
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.set_badge_count(if count > 0 { Some(i64::from(count)) } else { None });
    }
}

/// The tray (Windows, Linux) or menu-bar (Mac) icon: Open/Hide, Needs you, Quit. A left click toggles the window.
pub fn setup_tray(app: &AppHandle, native: &NativeState) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Vyre", true, None::<&str>)?;
    let needs = MenuItem::with_id(app, "needs", needs_label(0), false, None::<&str>)?;
    let sep = PredefinedMenuItem::separator(app)?;
    let quit = MenuItem::with_id(app, "quit", "Quit Vyre", true, None::<&str>)?;
    let menu = Menu::with_items(app, &[&open, &needs, &sep, &quit])?;
    let mut builder = TrayIconBuilder::with_id(TRAY_ID)
        .tooltip(tooltip(0))
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match event.id.as_ref() {
            "open" => crate::toggle_main(app),
            "needs" => {
                crate::show_main(app);
                let _ = app.emit(TRAY_EVENT, "needs-you");
            }
            "quit" => app.exit(0),
            _ => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click { button: MouseButton::Left, button_state: MouseButtonState::Up, .. } = event {
                crate::toggle_main(tray.app_handle());
            }
        });
    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }
    builder.build(app)?;
    if let Ok(mut slot) = native.needs.lock() {
        *slot = Some(needs);
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_vyre_open_links_ride_on_a_banner() {
        assert!(open_link_ok("vyre://open?space=acme&thread=t1"));
        for bad in ["vyre://join?code=1", "https://example.com", "vyre://open?a=%zz", ""] {
            assert!(!open_link_ok(bad), "{bad}");
        }
    }

    #[test]
    fn text_is_cut_and_stripped() {
        assert_eq!(cut("  a\nb\tc  ", 10), "a b c");
        assert_eq!(cut("abcdef", 3), "abc");
    }

    #[test]
    fn labels_follow_the_count() {
        assert_eq!(needs_label(0), "Needs you");
        assert_eq!(needs_label(4), "Needs you (4)");
        assert_eq!(tooltip(0), "Vyre");
        assert_eq!(tooltip(1), "Vyre, 1 thing needs you");
        assert_eq!(tooltip(3), "Vyre, 3 things need you");
    }
}
