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

    #[derive(Debug, serde::Deserialize, PartialEq, Eq)]
    #[serde(deny_unknown_fields)]
    struct RustToolchainFile {
        toolchain: RustToolchainConfig,
    }

    #[derive(Debug, serde::Deserialize, PartialEq, Eq)]
    #[serde(deny_unknown_fields)]
    struct RustToolchainConfig {
        channel: String,
        components: Vec<String>,
        profile: String,
    }

    #[derive(Debug, PartialEq, Eq)]
    struct CiRustToolchainStep {
        channel: String,
        toolchain_override: Option<String>,
        components: Vec<String>,
    }

    fn parse_rust_toolchain_config(raw: &str) -> Result<RustToolchainConfig, String> {
        let parsed: RustToolchainFile = toml::from_str(raw)
            .map_err(|err| format!("failed to parse rust-toolchain.toml: {err}"))?;
        let config = parsed.toolchain;

        if config.channel.trim().is_empty() {
            return Err("rust-toolchain.toml channel must not be empty".to_string());
        }
        if config.profile.trim().is_empty() {
            return Err("rust-toolchain.toml profile must not be empty".to_string());
        }

        let mut seen = HashSet::new();
        for component in &config.components {
            if !seen.insert(component.as_str()) {
                return Err(format!(
                    "duplicate component in rust-toolchain.toml: {component}"
                ));
            }
        }
        Ok(config)
    }

    fn is_strict_numeric_identifier(part: &str) -> bool {
        !part.is_empty()
            && part.bytes().all(|b| b.is_ascii_digit())
            && (part.len() == 1 || !part.starts_with('0'))
    }

    fn is_strict_semver(version: &str) -> bool {
        let parts: Vec<&str> = version.split('.').collect();
        parts.len() == 3 && parts.iter().copied().all(is_strict_numeric_identifier)
    }

    fn normalize_msrv_to_three_components(msrv: &str) -> Result<String, String> {
        let parts: Vec<&str> = msrv.split('.').collect();
        if !(parts.len() == 2 || parts.len() == 3) {
            return Err(format!("MSRV must have 2 or 3 numeric components: {msrv}"));
        }
        for part in &parts {
            if !is_strict_numeric_identifier(part) {
                return Err(format!(
                    "MSRV component must be a non-leading-zero integer: {msrv}"
                ));
            }
            part.parse::<u32>()
                .map_err(|_| format!("MSRV component overflow: {msrv}"))?;
        }
        if parts.len() == 2 {
            Ok(format!("{}.{}.0", parts[0], parts[1]))
        } else {
            Ok(msrv.to_string())
        }
    }

    fn strip_yaml_scalar(value: &str) -> &str {
        let without_comment = value.split('#').next().unwrap_or(value).trim();
        without_comment
            .strip_prefix('"')
            .and_then(|s| s.strip_suffix('"'))
            .or_else(|| {
                without_comment
                    .strip_prefix('\'')
                    .and_then(|s| s.strip_suffix('\''))
            })
            .unwrap_or(without_comment)
    }

    fn extract_ci_rust_toolchain_steps(ci_yaml: &str) -> Vec<CiRustToolchainStep> {
        fn flush_step(lines: &[&str], steps: &mut Vec<CiRustToolchainStep>) {
            let Some(channel) = lines.iter().find_map(|line| {
                let trimmed = line.trim();
                let after_uses = trimmed
                    .strip_prefix("- ")
                    .unwrap_or(trimmed)
                    .strip_prefix("uses:")?;
                let scalar = strip_yaml_scalar(after_uses);
                scalar.strip_prefix("dtolnay/rust-toolchain@")
            }) else {
                return;
            };

            let mut toolchain_override = None;
            let mut components = Vec::new();

            for line in lines {
                let trimmed = line.trim();
                if let Some(value) = trimmed.strip_prefix("toolchain:") {
                    let scalar = strip_yaml_scalar(value);
                    toolchain_override = Some(scalar.to_string());
                } else if let Some(value) = trimmed.strip_prefix("components:") {
                    let scalar = strip_yaml_scalar(value);
                    components = scalar
                        .split(',')
                        .map(strip_yaml_scalar)
                        .filter(|item| !item.is_empty())
                        .map(ToOwned::to_owned)
                        .collect();
                }
            }

            steps.push(CiRustToolchainStep {
                channel: channel.to_string(),
                toolchain_override,
                components,
            });
        }

        let mut steps = Vec::new();
        let mut current_step_indent: Option<usize> = None;
        let mut current_step_lines: Vec<&str> = Vec::new();

        for raw_line in ci_yaml.lines() {
            let trimmed = raw_line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            let indent = raw_line.len() - raw_line.trim_start().len();
            let is_list_item = trimmed.starts_with("- ");

            if let Some(step_indent) = current_step_indent
                && indent <= step_indent
            {
                flush_step(&current_step_lines, &mut steps);
                current_step_lines.clear();
                current_step_indent = None;
            }

            if is_list_item && current_step_indent.is_none() {
                current_step_indent = Some(indent);
                current_step_lines.push(raw_line);
            } else if current_step_indent.is_some() {
                current_step_lines.push(raw_line);
            }
        }
        flush_step(&current_step_lines, &mut steps);

        steps
    }

    fn extract_readme_rust_versions(readme: &str) -> Vec<&str> {
        let mut versions = Vec::new();
        for line in readme.lines() {
            let mut rest = line;
            while let Some(start_idx) = rest.find("Rust (") {
                let after_prefix = &rest[start_idx + "Rust (".len()..];
                let Some(close_paren_idx) = after_prefix.find(')') else {
                    break;
                };
                let inside_parens = &after_prefix[..close_paren_idx];
                if let Some(end_idx) = inside_parens.find("以上") {
                    versions.push(inside_parens[..end_idx].trim());
                }
                rest = &after_prefix[close_paren_idx + ')'.len_utf8()..];
            }
        }
        versions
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

        let cargo_toml: toml::Value =
            toml::from_str(include_str!("../Cargo.toml")).expect("Cargo.toml should be valid TOML");
        let manifest_msrv = cargo_toml
            .get("package")
            .and_then(|pkg| pkg.get("rust-version"))
            .and_then(toml::Value::as_str);
        assert_eq!(manifest_msrv, Some(msrv));

        let toolchain = parse_rust_toolchain_config(include_str!("../../rust-toolchain.toml"))
            .expect("rust-toolchain.toml should match expected schema");
        assert_eq!(toolchain.channel, "stable");
        assert_eq!(toolchain.profile, "minimal");
        let expected_components: HashSet<&str> = HashSet::from(["rustfmt", "clippy"]);
        let actual_components: HashSet<&str> =
            toolchain.components.iter().map(String::as_str).collect();
        assert_eq!(actual_components, expected_components);

        let ci_steps =
            extract_ci_rust_toolchain_steps(include_str!("../../.github/workflows/ci.yml"));
        assert!(
            !ci_steps.is_empty(),
            "ci.yml must configure dtolnay/rust-toolchain"
        );
        for step in &ci_steps {
            assert_eq!(step.channel, toolchain.channel);
            if let Some(override_channel) = &step.toolchain_override {
                assert_eq!(override_channel, &toolchain.channel);
            }
            let step_components: HashSet<&str> =
                step.components.iter().map(String::as_str).collect();
            assert_eq!(
                step.components.len(),
                step_components.len(),
                "ci.yml rust-toolchain components must not contain duplicates"
            );
            assert_eq!(step_components, expected_components);
        }

        let readme = include_str!("../../README.md");
        let expected_readme_version =
            normalize_msrv_to_three_components(msrv).expect("MSRV should normalize");
        let readme_versions = extract_readme_rust_versions(readme);
        assert!(
            !readme_versions.is_empty(),
            "README.md must document Rust minimum version"
        );
        for version in readme_versions {
            assert_eq!(version, expected_readme_version);
        }

        let toolchain_readme_lines: Vec<&str> = readme
            .lines()
            .filter(|line| line.contains("rust-toolchain.toml"))
            .collect();
        assert!(
            !toolchain_readme_lines.is_empty(),
            "README.md must mention rust-toolchain.toml"
        );
        for line in toolchain_readme_lines {
            assert!(line.contains(&format!("`{}`", toolchain.channel)));
            for component in &toolchain.components {
                assert!(line.contains(&format!("`{component}`")));
            }
        }
    }

    #[test]
    fn app_versions_are_consistent_across_frontend_and_tauri_manifests() {
        let expected_version = env!("CARGO_PKG_VERSION");
        let expected_name = env!("CARGO_PKG_NAME");
        assert!(
            is_strict_semver(expected_version),
            "CARGO_PKG_VERSION must be strict SemVer: {expected_version}"
        );

        let cargo_toml: toml::Value =
            toml::from_str(include_str!("../Cargo.toml")).expect("Cargo.toml should be valid TOML");
        assert_eq!(
            cargo_toml
                .get("package")
                .and_then(|pkg| pkg.get("version"))
                .and_then(toml::Value::as_str),
            Some(expected_version)
        );

        let cargo_lock: toml::Value =
            toml::from_str(include_str!("../Cargo.lock")).expect("Cargo.lock should be valid TOML");
        let lock_versions: Vec<&str> = cargo_lock
            .get("package")
            .and_then(toml::Value::as_array)
            .expect("Cargo.lock must contain [[package]] entries")
            .iter()
            .filter(|pkg| pkg.get("name").and_then(toml::Value::as_str) == Some(expected_name))
            .map(|pkg| {
                pkg.get("version")
                    .and_then(toml::Value::as_str)
                    .expect("Cargo.lock shoko entry must contain version")
            })
            .collect();
        assert_eq!(lock_versions, vec![expected_version]);

        let tauri_conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json"))
                .expect("tauri.conf.json should be valid JSON");
        assert_eq!(
            tauri_conf
                .get("version")
                .and_then(serde_json::Value::as_str),
            Some(expected_version)
        );
        let context: tauri::Context<tauri::test::MockRuntime> = tauri::generate_context!();
        assert_eq!(context.config().version.as_deref(), Some(expected_version));

        let package_json: serde_json::Value =
            serde_json::from_str(include_str!("../../package.json"))
                .expect("package.json should be valid JSON");
        assert_eq!(
            package_json
                .get("version")
                .and_then(serde_json::Value::as_str),
            Some(expected_version)
        );

        let package_lock: serde_json::Value =
            serde_json::from_str(include_str!("../../package-lock.json"))
                .expect("package-lock.json should be valid JSON");
        assert_eq!(
            package_lock
                .get("version")
                .and_then(serde_json::Value::as_str),
            Some(expected_version)
        );
        assert_eq!(
            package_lock
                .get("packages")
                .and_then(|pkgs| pkgs.get(""))
                .and_then(|root| root.get("version"))
                .and_then(serde_json::Value::as_str),
            Some(expected_version)
        );
    }

    #[test]
    fn rust_toolchain_parser_and_ci_extractors_detect_formatting_and_drift() {
        let multiline_toolchain = r#"
# コメント・キー順入れ替え・複数行配列
[toolchain]
profile = "minimal"
components = [
  "rustfmt",
  "clippy",
]
channel = "stable"
"#;
        let expected = parse_rust_toolchain_config(include_str!("../../rust-toolchain.toml"))
            .expect("repository rust-toolchain.toml should parse");
        assert_eq!(
            parse_rust_toolchain_config(multiline_toolchain).expect("multiline TOML should parse"),
            expected
        );

        let unknown_key = r#"
[toolchain]
channel = "stable"
components = ["rustfmt", "clippy"]
profile = "minimal"
unknown_key = true
"#;
        assert!(parse_rust_toolchain_config(unknown_key).is_err());

        let missing_section = r#"channel = "stable""#;
        assert!(parse_rust_toolchain_config(missing_section).is_err());

        let duplicate_component = r#"
[toolchain]
channel = "stable"
components = ["rustfmt", "rustfmt"]
profile = "minimal"
"#;
        assert!(parse_rust_toolchain_config(duplicate_component).is_err());

        assert_eq!(
            normalize_msrv_to_three_components("1.94").expect("2-part MSRV"),
            "1.94.0"
        );
        assert_eq!(
            normalize_msrv_to_three_components("1.94.2").expect("3-part MSRV"),
            "1.94.2"
        );
        assert!(normalize_msrv_to_three_components("1").is_err());
        assert!(normalize_msrv_to_three_components("+1.94").is_err());
        assert!(normalize_msrv_to_three_components("1.09").is_err());

        let drifted_ci = r#"
jobs:
  rust:
    steps:
      - name: Setup Rust stable
        uses: dtolnay/rust-toolchain@beta
        with:
          toolchain: nightly
          components: rustfmt, clippy
"#;
        assert_eq!(
            extract_ci_rust_toolchain_steps(drifted_ci),
            vec![CiRustToolchainStep {
                channel: "beta".to_string(),
                toolchain_override: Some("nightly".to_string()),
                components: vec!["rustfmt".to_string(), "clippy".to_string()],
            }]
        );

        let drifted_readme = "Rust (Tauri v2) および Node.js (v26.0.0以上)\n- Rust (1.94.0以上、`rustup`)\n- Rust (1.95.0以上、`rustup`)\n";
        assert_eq!(
            extract_readme_rust_versions(drifted_readme),
            vec!["1.94.0", "1.95.0"]
        );
    }

    #[test]
    fn build_script_watches_all_configured_and_present_icon_assets() {
        use std::path::{Component, Path};

        fn collect_icon_files(base: &Path, dir: &Path, out: &mut HashSet<String>) {
            for entry in std::fs::read_dir(dir).expect("icons directory should be readable") {
                let entry = entry.expect("icons directory entry should be readable");
                let path = entry.path();
                if entry
                    .file_type()
                    .expect("file_type should succeed")
                    .is_dir()
                {
                    collect_icon_files(base, &path, out);
                } else {
                    let rel = path
                        .strip_prefix(base)
                        .expect("icon path must reside under CARGO_MANIFEST_DIR")
                        .components()
                        .filter_map(|component| match component {
                            Component::Normal(part) => Some(part.to_string_lossy().into_owned()),
                            _ => None,
                        })
                        .collect::<Vec<_>>()
                        .join("/");
                    out.insert(rel);
                }
            }
        }

        let raw_watched = env!("SHOKO_WATCHED_ICONS");
        let watched_list: Vec<&str> = raw_watched.split(',').collect();
        assert!(
            !watched_list.is_empty() && watched_list.iter().all(|entry| !entry.is_empty()),
            "SHOKO_WATCHED_ICONS must contain non-empty comma-separated entries"
        );

        let mut sorted = watched_list.clone();
        sorted.sort_unstable();
        assert_eq!(
            watched_list, sorted,
            "SHOKO_WATCHED_ICONS must be emitted in deterministic sorted order"
        );

        let watched_set: HashSet<String> = watched_list
            .iter()
            .map(|entry| (*entry).to_string())
            .collect();
        assert_eq!(
            watched_set.len(),
            watched_list.len(),
            "SHOKO_WATCHED_ICONS must not contain duplicate paths"
        );

        let tauri_conf: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json"))
                .expect("tauri.conf.json should be valid JSON");
        let bundle_icons = tauri_conf
            .get("bundle")
            .and_then(|bundle| bundle.get("icon"))
            .and_then(serde_json::Value::as_array)
            .expect("bundle.icon array should exist");
        assert!(
            !bundle_icons.is_empty(),
            "bundle.icon must declare at least one icon"
        );
        for icon in bundle_icons {
            let icon_path = icon
                .as_str()
                .expect("bundle.icon entry should be a string")
                .replace('\\', "/");
            assert!(
                watched_set.contains(&icon_path),
                "bundle.icon entry missing from build.rs watch list: {icon_path}"
            );
        }

        assert!(
            watched_set.contains("icons/icon.ico"),
            "Windows resource icon icons/icon.ico must be watched"
        );
        assert!(
            watched_set.contains("icons/icon.png"),
            "Unix fallback icon icons/icon.png must be watched"
        );

        let manifest_dir = Path::new(env!("CARGO_MANIFEST_DIR"));
        let mut disk_set = HashSet::new();
        collect_icon_files(manifest_dir, &manifest_dir.join("icons"), &mut disk_set);
        assert_eq!(
            watched_set, disk_set,
            "build.rs watched icons must exactly match files under src-tauri/icons/"
        );
    }
}
