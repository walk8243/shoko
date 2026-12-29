fn setup_app<R: tauri::Runtime>(app: &mut tauri::App<R>) -> Result<(), Box<dyn std::error::Error>> {
    if cfg!(debug_assertions) {
        let log_builder = tauri_plugin_log::Builder::default().level(log::LevelFilter::Info);
        #[cfg(test)]
        let log_builder = log_builder.skip_logger();
        app.handle().plugin(log_builder.build())?;
    }
    Ok(())
}

fn build_app<R: tauri::Runtime>(builder: tauri::Builder<R>) -> tauri::Result<tauri::App<R>> {
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .setup(setup_app)
        .build(tauri::generate_context!())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    build_app(tauri::Builder::default())
        .expect("error while building tauri application")
        .run(|_app_handle, _event| {});
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;
    use tauri::Manager;
    use tauri_plugin_dialog::DialogExt;
    use tauri_plugin_fs::FsExt;

    #[test]
    fn mock_runtime_initializes_app_plugins_and_main_window() {
        let mut app = build_app(tauri::test::mock_builder()).expect("MockRuntime app should build");
        setup_app(&mut app).expect("app setup should succeed");

        // dialog / fs プラグインが登録済みであり、初期 FS スコープが任意のディレクトリを無制限許可していないこと
        let _ = app.dialog();
        assert!(app.try_fs_scope().is_some());
        assert!(!app.fs_scope().is_allowed(std::env::temp_dir()));

        let main_window_config = app
            .config()
            .app
            .windows
            .first()
            .expect("at least one window config should exist")
            .clone();
        assert_eq!(main_window_config.label, "main");
        assert_eq!(main_window_config.title, "将皇");

        let window = tauri::WebviewWindowBuilder::from_config(&app, &main_window_config)
            .expect("WebviewWindowBuilder should be created from config")
            .build()
            .expect("main WebviewWindow should build on MockRuntime");
        assert_eq!(window.label(), "main");
        assert!(app.get_webview_window("main").is_some());
    }

    #[test]
    fn tauri_context_matches_expected_app_metadata_and_window_config() {
        let context: tauri::Context<tauri::test::MockRuntime> = tauri::generate_context!();
        let config = context.config();

        assert_eq!(config.identifier, "xyz.walk8243.shoko");
        assert_eq!(config.product_name.as_deref(), Some("shoko"));
        assert_eq!(config.version.as_deref(), Some(env!("CARGO_PKG_VERSION")));

        assert_eq!(config.app.windows.len(), 1);
        let window = &config.app.windows[0];
        assert_eq!(window.label, "main");
        assert_eq!(window.title, "将皇");
        assert!((window.width - 1200.0).abs() < f64::EPSILON);
        assert!((window.height - 800.0).abs() < f64::EPSILON);
        assert!(window.resizable);
        assert!(!window.fullscreen);
    }

    #[test]
    fn default_capability_enforces_least_privilege_permissions() {
        let raw = include_str!("../capabilities/default.json");
        let capability: serde_json::Value =
            serde_json::from_str(raw).expect("capabilities/default.json should be valid JSON");

        assert_eq!(
            capability.get("identifier").and_then(|v| v.as_str()),
            Some("default")
        );

        let windows: Vec<&str> = capability
            .get("windows")
            .and_then(|v| v.as_array())
            .expect("windows array should exist")
            .iter()
            .map(|v| v.as_str().expect("window label should be string"))
            .collect();
        assert_eq!(windows, vec!["main"]);

        let permissions: Vec<&str> = capability
            .get("permissions")
            .and_then(|v| v.as_array())
            .expect("permissions array should exist")
            .iter()
            .map(|v| v.as_str().expect("permission entry should be string"))
            .collect();

        let unique_permissions: HashSet<&str> = permissions.iter().copied().collect();
        assert_eq!(
            permissions.len(),
            unique_permissions.len(),
            "duplicate permissions must not exist"
        );

        let expected: HashSet<&str> = HashSet::from([
            "core:default",
            "dialog:allow-open",
            "dialog:allow-save",
            "fs:allow-stat",
            "fs:allow-read-file",
            "fs:allow-write-text-file",
        ]);
        assert_eq!(unique_permissions, expected);

        for perm in &permissions {
            assert!(
                !perm.contains('*') && *perm != "fs:default" && !perm.starts_with("shell:"),
                "overly broad permission detected: {perm}"
            );
        }
    }

    #[test]
    fn toolchain_and_manifest_rust_version_are_consistent() {
        let msrv = env!("CARGO_PKG_RUST_VERSION");
        assert_eq!(msrv, "1.94");
        let parts: Vec<u32> = msrv
            .split('.')
            .map(|part| part.parse::<u32>().expect("numeric MSRV component"))
            .collect();
        assert!(parts.len() >= 2 && parts[0] == 1 && parts[1] >= 94);

        let raw_toolchain = include_str!("../../rust-toolchain.toml");
        let active_lines: Vec<&str> = raw_toolchain
            .lines()
            .map(str::trim)
            .filter(|line| !line.is_empty() && !line.starts_with('#'))
            .collect();

        assert!(
            active_lines.contains(&"[toolchain]"),
            "rust-toolchain.toml must declare [toolchain] section"
        );
        assert!(
            active_lines.contains(&r#"channel = "stable""#),
            "rust-toolchain.toml must set channel = \"stable\""
        );
        assert!(
            active_lines.contains(&r#"profile = "minimal""#),
            "rust-toolchain.toml must set profile = \"minimal\""
        );
        let components_line = active_lines
            .iter()
            .copied()
            .find(|line| line.starts_with("components"))
            .expect("rust-toolchain.toml must specify components");
        assert!(components_line.contains(r#""rustfmt""#));
        assert!(components_line.contains(r#""clippy""#));
    }
}
