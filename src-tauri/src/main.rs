// Prevents additional console window on Windows in release, DO NOT REMOVE!!
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::Manager;

#[tauri::command]
fn get_os_is_rtl() -> bool {
    #[cfg(target_os = "windows")]
    {
        #[link(name = "kernel32")]
        extern "system" {
            fn GetUserDefaultUILanguage() -> u16;
            fn GetLocaleInfoW(
                locale: u32,
                lc_type: u32,
                lp_lc_data: *mut u16,
                cch_data: i32,
            ) -> i32;
        }

        const LOCALE_IREADINGLAYOUT: u32 = 0x0000_0070;
        const LOCALE_RETURN_NUMBER: u32 = 0x2000_0000;

        unsafe {
            let lang_id = GetUserDefaultUILanguage();
            let lcid = u32::from(lang_id);
            let mut reading_layout: u32 = 0;
            let written = GetLocaleInfoW(
                lcid,
                LOCALE_IREADINGLAYOUT | LOCALE_RETURN_NUMBER,
                (&mut reading_layout as *mut u32).cast::<u16>(),
                (std::mem::size_of::<u32>() / std::mem::size_of::<u16>()) as i32,
            );
            written > 0 && reading_layout == 1
        }
    }

    #[cfg(not(target_os = "windows"))]
    {
        false
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .invoke_handler(tauri::generate_handler![get_os_is_rtl])
        .setup(|app| {
            if let (Some(win), Some(icon)) = (
                app.get_webview_window("main"),
                app.default_window_icon().cloned(),
            ) {
                let _ = win.set_icon(icon);
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Awraq Tauri application");
}
