#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::webview::NewWindowResponse;

#[tauri::command]
async fn filmpire_fetch(path: String, accept: String) -> Result<String, String> {
    if !path.starts_with('/') {
        return Err("Invalid path".to_string());
    }
    let url = format!("https://www.filmpire.cc{}", path);
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15")
        .build()
        .map_err(|e| e.to_string())?;

    let res = client
        .get(&url)
        .header("Accept", accept)
        .send()
        .await
        .map_err(|e| e.to_string())?;

    if !res.status().is_success() {
        return Err(format!("HTTP {}", res.status().as_u16()));
    }

    res.text().await.map_err(|e| e.to_string())
}

#[tauri::command]
async fn http_get_text(url: String) -> Result<String, String> {
    let allowed = [
        "https://iptv-epg.org/",
        "https://api.pluto.tv/",
        "https://iptv-org.github.io/",
        "https://i.mjh.nz/",
        "https://raw.githubusercontent.com/",
        "https://unlimplay.com/",
    ];
    if !allowed.iter().any(|prefix| url.starts_with(prefix)) {
        return Err("URL host not allowed".to_string());
    }
    let client = reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15")
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| e.to_string())?;

    let res = client.get(&url).send().await.map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("HTTP {}", res.status().as_u16()));
    }
    res.text().await.map_err(|e| e.to_string())
}

fn main() {
    tauri::Builder::default()
        .invoke_handler(tauri::generate_handler![filmpire_fetch, http_get_text])
        .setup(|app| {
            let mut win_builder = tauri::WebviewWindowBuilder::new(
                app,
                "main",
                tauri::WebviewUrl::App("index.html".into()),
            )
            .title("Play+")
            .inner_size(1360.0, 840.0)
            .min_inner_size(960.0, 640.0)
            .on_new_window(|_url, _features| NewWindowResponse::Deny);

            #[cfg(target_os = "macos")]
            {
                win_builder = win_builder
                    .title_bar_style(tauri::TitleBarStyle::Overlay)
                    .hidden_title(true);
            }

            win_builder.build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running Play+ desktop");
}
