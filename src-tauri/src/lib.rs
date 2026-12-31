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
        targets: Option<String>,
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
            let mut targets = None;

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
                } else if let Some(value) = trimmed.strip_prefix("targets:") {
                    let scalar = strip_yaml_scalar(value);
                    targets = Some(scalar.to_string());
                }
            }

            steps.push(CiRustToolchainStep {
                channel: channel.to_string(),
                toolchain_override,
                components,
                targets,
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

    fn validate_release_workflow_rust_targets(release_yaml: &str) -> Result<(), String> {
        let mut actual_targets = Vec::new();
        for raw_line in release_yaml.lines() {
            let trimmed = raw_line.trim();
            if trimmed.is_empty() || trimmed.starts_with('#') {
                continue;
            }
            let after_dash = trimmed.strip_prefix("- ").unwrap_or(trimmed);
            if let Some(value) = after_dash.strip_prefix("rust_target:") {
                let target = strip_yaml_scalar(value);
                if target.is_empty() {
                    return Err("release.yml rust_target entry must not be empty".to_string());
                }
                actual_targets.push(target);
            }
        }

        let unique_targets: HashSet<&str> = actual_targets.iter().copied().collect();
        if unique_targets.len() != actual_targets.len() {
            return Err(format!(
                "release.yml contains duplicate rust_target entries: {actual_targets:?}"
            ));
        }

        let expected_targets: HashSet<&str> = HashSet::from([
            "x86_64-pc-windows-msvc",
            "aarch64-apple-darwin",
            "x86_64-apple-darwin",
            "x86_64-unknown-linux-gnu",
        ]);
        if unique_targets != expected_targets {
            return Err(format!(
                "release.yml rust_target set mismatch: expected={expected_targets:?}, actual={unique_targets:?}"
            ));
        }

        Ok(())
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

        let release_yml = include_str!("../../.github/workflows/release.yml");
        let release_steps = extract_ci_rust_toolchain_steps(release_yml);
        assert!(
            !release_steps.is_empty(),
            "release.yml must configure dtolnay/rust-toolchain"
        );
        for step in &release_steps {
            assert_eq!(step.channel, toolchain.channel);
            if let Some(override_channel) = &step.toolchain_override {
                assert_eq!(override_channel, &toolchain.channel);
            }
            let step_components: HashSet<&str> =
                step.components.iter().map(String::as_str).collect();
            assert_eq!(
                step.components.len(),
                step_components.len(),
                "release.yml rust-toolchain components must not contain duplicates"
            );
            assert_eq!(
                step.targets.as_deref(),
                Some("${{ matrix.rust_target }}"),
                "release.yml dtolnay/rust-toolchain must install matrix.rust_target for cross-target builds"
            );
        }
        validate_release_workflow_rust_targets(release_yml)
            .expect("release.yml must define the 4 expected Rust build targets");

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
          targets: ${{ matrix.rust_target }}
"#;
        assert_eq!(
            extract_ci_rust_toolchain_steps(drifted_ci),
            vec![CiRustToolchainStep {
                channel: "beta".to_string(),
                toolchain_override: Some("nightly".to_string()),
                components: vec!["rustfmt".to_string(), "clippy".to_string()],
                targets: Some("${{ matrix.rust_target }}".to_string()),
            }]
        );

        let drifted_readme = "Rust (Tauri v2) および Node.js (v26.0.0以上)\n- Rust (1.94.0以上、`rustup`)\n- Rust (1.95.0以上、`rustup`)\n";
        assert_eq!(
            extract_readme_rust_versions(drifted_readme),
            vec!["1.94.0", "1.95.0"]
        );

        let valid_release_targets = r#"
jobs:
  build:
    strategy:
      matrix:
        include:
          - rust_target: x86_64-pc-windows-msvc
          - rust_target: aarch64-apple-darwin
          - rust_target: x86_64-apple-darwin
          - rust_target: x86_64-unknown-linux-gnu
"#;
        assert!(validate_release_workflow_rust_targets(valid_release_targets).is_ok());
        assert!(
            validate_release_workflow_rust_targets(
                &valid_release_targets
                    .replace("          - rust_target: x86_64-unknown-linux-gnu\n", "")
            )
            .is_err()
        );
        assert!(
            validate_release_workflow_rust_targets(
                &valid_release_targets
                    .replace("x86_64-unknown-linux-gnu", "x86_64-pc-windows-msvc")
            )
            .is_err()
        );
        assert!(
            validate_release_workflow_rust_targets(&format!(
                "{valid_release_targets}          - rust_target: aarch64-unknown-linux-gnu\n"
            ))
            .is_err()
        );
    }

    fn normalize_manifest_relative_icon_path(raw: &str) -> Result<String, String> {
        if raw.is_empty() {
            return Err("icon path must not be empty".to_string());
        }
        if raw.contains(['\n', '\r']) {
            return Err(format!(
                "icon path must not contain newline characters: {raw:?}"
            ));
        }
        let bytes = raw.as_bytes();
        let has_windows_drive_prefix =
            bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':';
        if raw.starts_with('/') || raw.starts_with('\\') || has_windows_drive_prefix {
            return Err(format!(
                "icon path must be relative to CARGO_MANIFEST_DIR: {raw}"
            ));
        }

        let mut segments = Vec::new();
        for segment in raw.split(['/', '\\']) {
            match segment {
                "" | "." => {}
                ".." => {
                    if segments.pop().is_none() {
                        return Err(format!("icon path escapes CARGO_MANIFEST_DIR: {raw}"));
                    }
                }
                normal => segments.push(normal),
            }
        }

        if segments.is_empty() {
            return Err(format!(
                "icon path must resolve to a file under CARGO_MANIFEST_DIR: {raw}"
            ));
        }
        Ok(segments.join("/"))
    }

    fn collect_watched_icon_files_from_disk(
        base: &std::path::Path,
        icons_dir: &std::path::Path,
    ) -> Result<HashSet<String>, String> {
        use std::path::{Component, Path, PathBuf};

        fn walk(
            base: &Path,
            dir: &Path,
            active_dirs: &mut HashSet<PathBuf>,
            out: &mut HashSet<String>,
        ) -> Result<(), String> {
            let canonical_dir = std::fs::canonicalize(dir)
                .map_err(|err| format!("failed to canonicalize {}: {err}", dir.display()))?;
            if !active_dirs.insert(canonical_dir.clone()) {
                return Err(format!(
                    "symlink cycle detected under icons directory: {}",
                    dir.display()
                ));
            }

            let entries = std::fs::read_dir(dir)
                .map_err(|err| format!("failed to read {}: {err}", dir.display()))?;
            for entry in entries {
                let entry = entry.map_err(|err| {
                    format!("failed to read entry under {}: {err}", dir.display())
                })?;
                let path = entry.path();
                let metadata = std::fs::metadata(&path)
                    .map_err(|err| format!("failed to stat {}: {err}", path.display()))?;
                if metadata.is_dir() {
                    walk(base, &path, active_dirs, out)?;
                } else if metadata.is_file() {
                    let relative = path.strip_prefix(base).map_err(|_| {
                        format!(
                            "icon path must reside under {}: {}",
                            base.display(),
                            path.display()
                        )
                    })?;
                    let mut parts = Vec::new();
                    for component in relative.components() {
                        match component {
                            Component::Normal(part) => {
                                let part_str = part.to_str().ok_or_else(|| {
                                    format!("icon path must be valid UTF-8: {}", path.display())
                                })?;
                                if part_str.contains(['\n', '\r']) {
                                    return Err(format!(
                                        "icon path must not contain newline characters: {}",
                                        path.display()
                                    ));
                                }
                                if part_str.contains(',') {
                                    return Err(format!(
                                        "icon path must not contain ',': {}",
                                        path.display()
                                    ));
                                }
                                parts.push(part_str);
                            }
                            Component::CurDir => {}
                            other => {
                                return Err(format!(
                                    "unexpected path component ({other:?}) in {}",
                                    path.display()
                                ));
                            }
                        }
                    }
                    if parts.is_empty() {
                        return Err(format!(
                            "icon relative path must not be empty: {}",
                            path.display()
                        ));
                    }
                    out.insert(parts.join("/"));
                } else {
                    return Err(format!(
                        "unsupported non-regular entry under icons directory: {}",
                        path.display()
                    ));
                }
            }

            active_dirs.remove(&canonical_dir);
            Ok(())
        }

        let mut active_dirs = HashSet::new();
        let mut out = HashSet::new();
        walk(base, icons_dir, &mut active_dirs, &mut out)?;
        Ok(out)
    }

    fn validate_watched_icons(
        raw_watched: &str,
        tauri_conf_raw: &str,
        disk_set: &HashSet<String>,
    ) -> Result<(), String> {
        if raw_watched.is_empty() {
            return Err("SHOKO_WATCHED_ICONS must not be empty".to_string());
        }
        if raw_watched.contains(['\n', '\r']) {
            return Err("SHOKO_WATCHED_ICONS must not contain newline characters".to_string());
        }

        let watched_list: Vec<&str> = raw_watched.split(',').collect();
        if watched_list.iter().any(|entry| entry.is_empty()) {
            return Err("SHOKO_WATCHED_ICONS must not contain empty entries".to_string());
        }

        for entry in &watched_list {
            let normalized = normalize_manifest_relative_icon_path(entry)?;
            if normalized != *entry {
                return Err(format!(
                    "SHOKO_WATCHED_ICONS entry must be canonical slash-normalized: {entry}"
                ));
            }
            if !entry.starts_with("icons/") {
                return Err(format!(
                    "SHOKO_WATCHED_ICONS entry must reside under icons/: {entry}"
                ));
            }
        }

        let mut sorted = watched_list.clone();
        sorted.sort_unstable();
        if watched_list != sorted {
            return Err(
                "SHOKO_WATCHED_ICONS must be emitted in deterministic sorted order".to_string(),
            );
        }

        let watched_set: HashSet<String> = watched_list
            .iter()
            .map(|entry| (*entry).to_string())
            .collect();
        if watched_set.len() != watched_list.len() {
            return Err("SHOKO_WATCHED_ICONS must not contain duplicate paths".to_string());
        }

        let tauri_conf: serde_json::Value = serde_json::from_str(tauri_conf_raw)
            .map_err(|err| format!("tauri.conf.json should be valid JSON: {err}"))?;
        let bundle_icons = tauri_conf
            .get("bundle")
            .and_then(|bundle| bundle.get("icon"))
            .and_then(serde_json::Value::as_array)
            .ok_or_else(|| "bundle.icon array should exist".to_string())?;
        if bundle_icons.is_empty() {
            return Err("bundle.icon must declare at least one icon".to_string());
        }

        for icon in bundle_icons {
            let raw_icon = icon
                .as_str()
                .ok_or_else(|| "bundle.icon entry should be a string".to_string())?;
            let icon_path = normalize_manifest_relative_icon_path(raw_icon)?;
            if !icon_path.starts_with("icons/") {
                return Err(format!(
                    "bundle.icon entry resides outside src-tauri/icons/ (not watched by build.rs): {raw_icon}"
                ));
            }
            if !watched_set.contains(&icon_path) {
                return Err(format!(
                    "bundle.icon entry missing from build.rs watch list: {raw_icon} (normalized: {icon_path})"
                ));
            }
        }

        if !watched_set.contains("icons/icon.ico") {
            return Err("Windows resource icon icons/icon.ico must be watched".to_string());
        }
        if !watched_set.contains("icons/icon.png") {
            return Err("Unix fallback icon icons/icon.png must be watched".to_string());
        }

        if watched_set != *disk_set {
            return Err(format!(
                "build.rs watched icons must exactly match files under src-tauri/icons/ (watched={watched_set:?}, disk={disk_set:?})"
            ));
        }

        Ok(())
    }

    #[test]
    fn build_script_watches_all_configured_and_present_icon_assets() {
        let manifest_dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let disk_set =
            collect_watched_icon_files_from_disk(manifest_dir, &manifest_dir.join("icons"))
                .expect("src-tauri/icons/ should be scannable");
        validate_watched_icons(
            env!("SHOKO_WATCHED_ICONS"),
            include_str!("../tauri.conf.json"),
            &disk_set,
        )
        .expect("SHOKO_WATCHED_ICONS must match tauri.conf.json and src-tauri/icons/");
    }

    #[test]
    fn watched_icon_validators_cover_normalization_symlinks_and_error_cases() {
        use std::path::PathBuf;
        use std::time::{SystemTime, UNIX_EPOCH};

        struct TempDirGuard(PathBuf);
        impl Drop for TempDirGuard {
            fn drop(&mut self) {
                let _ = std::fs::remove_dir_all(&self.0);
            }
        }

        // 1. 相対パス正規化（./icons/..., Windows 区切り \, 内部 .., 連続スラッシュ）と異常系
        assert_eq!(
            normalize_manifest_relative_icon_path("icons/32x32.png").unwrap(),
            "icons/32x32.png"
        );
        assert_eq!(
            normalize_manifest_relative_icon_path("./icons/32x32.png").unwrap(),
            "icons/32x32.png"
        );
        assert_eq!(
            normalize_manifest_relative_icon_path("icons\\icon.ico").unwrap(),
            "icons/icon.ico"
        );
        assert_eq!(
            normalize_manifest_relative_icon_path(".\\icons\\nested\\..\\128x128.png").unwrap(),
            "icons/128x128.png"
        );
        assert_eq!(
            normalize_manifest_relative_icon_path("icons//icon.png").unwrap(),
            "icons/icon.png"
        );

        for invalid in [
            "",
            ".",
            "./",
            "icons/..",
            "../assets/icon.ico",
            "icons/../../assets/icon.ico",
            "/abs/icons/icon.ico",
            "\\UNC\\share\\icon.ico",
            "C:\\icons\\icon.ico",
            "c:/icons/icon.ico",
            "icons/icon\n.ico",
        ] {
            assert!(
                normalize_manifest_relative_icon_path(invalid).is_err(),
                "expected error for invalid icon path: {invalid:?}"
            );
        }

        // 2. validate_watched_icons の正常系（./icons/... や Windows \ 表記を含む bundle.icon）と異常系
        let sample_disk: HashSet<String> = HashSet::from([
            "icons/32x32.png".to_string(),
            "icons/icon.ico".to_string(),
            "icons/icon.png".to_string(),
        ]);
        let sample_watched = "icons/32x32.png,icons/icon.ico,icons/icon.png";
        let normalized_conf = r#"{
            "bundle": {
                "icon": ["./icons/32x32.png", "icons\\icon.ico"]
            }
        }"#;
        validate_watched_icons(sample_watched, normalized_conf, &sample_disk)
            .expect("./icons/... and Windows backslash bundle.icon paths should validate");

        // icons/ 外のパス（src-tauri 配下別ディレクトリ / 親ディレクトリ脱出）
        let outside_icons_conf = r#"{"bundle": {"icon": ["assets/custom.ico"]}}"#;
        assert!(
            validate_watched_icons(sample_watched, outside_icons_conf, &sample_disk)
                .unwrap_err()
                .contains("outside src-tauri/icons/")
        );
        let escaping_conf = r#"{"bundle": {"icon": ["../assets/custom.ico"]}}"#;
        assert!(
            validate_watched_icons(sample_watched, escaping_conf, &sample_disk)
                .unwrap_err()
                .contains("escapes CARGO_MANIFEST_DIR")
        );

        // 未ソート・重複・空要素・カンマ混入分割片・必須アイコン欠落・ディスク不一致
        assert!(
            validate_watched_icons(
                "icons/icon.ico,icons/32x32.png,icons/icon.png",
                normalized_conf,
                &sample_disk,
            )
            .is_err()
        );
        assert!(
            validate_watched_icons(
                "icons/32x32.png,icons/32x32.png,icons/icon.ico,icons/icon.png",
                normalized_conf,
                &sample_disk,
            )
            .is_err()
        );
        assert!(
            validate_watched_icons(
                "icons/32x32.png,,icons/icon.ico,icons/icon.png",
                normalized_conf,
                &sample_disk,
            )
            .is_err()
        );
        assert!(
            validate_watched_icons(
                "icons/32x32.png,icons/bad,name.png,icons/icon.ico,icons/icon.png",
                normalized_conf,
                &sample_disk,
            )
            .is_err()
        );
        let missing_ico_disk: HashSet<String> =
            HashSet::from(["icons/32x32.png".to_string(), "icons/icon.png".to_string()]);
        assert!(
            validate_watched_icons(
                "icons/32x32.png,icons/icon.png",
                r#"{"bundle": {"icon": ["icons/32x32.png"]}}"#,
                &missing_ico_disk,
            )
            .is_err()
        );
        let drifted_disk: HashSet<String> = HashSet::from([
            "icons/32x32.png".to_string(),
            "icons/extra.png".to_string(),
            "icons/icon.ico".to_string(),
            "icons/icon.png".to_string(),
        ]);
        assert!(validate_watched_icons(sample_watched, normalized_conf, &drifted_disk).is_err());

        // 3. 実ファイルシステム走査（サブディレクトリ・カンマ入りファイル名拒否・シンボリックリンク）
        let unique_suffix = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("clock should be after UNIX_EPOCH")
            .as_nanos();
        let temp_root = std::env::temp_dir().join(format!(
            "shoko-icon-watch-test-{}-{unique_suffix}",
            std::process::id()
        ));
        let _guard = TempDirGuard(temp_root.clone());
        let icons_dir = temp_root.join("icons");
        std::fs::create_dir_all(icons_dir.join("nested")).expect("temp nested dir should create");
        std::fs::write(icons_dir.join("icon.ico"), b"ico").expect("temp ico should write");
        std::fs::write(icons_dir.join("nested").join("sub.png"), b"png")
            .expect("temp nested png should write");

        let scanned = collect_watched_icon_files_from_disk(&temp_root, &icons_dir)
            .expect("nested icons directory should scan");
        assert_eq!(
            scanned,
            HashSet::from([
                "icons/icon.ico".to_string(),
                "icons/nested/sub.png".to_string(),
            ])
        );

        let comma_file = icons_dir.join("bad,comma.png");
        std::fs::write(&comma_file, b"png").expect("comma filename should write");
        assert!(
            collect_watched_icon_files_from_disk(&temp_root, &icons_dir)
                .unwrap_err()
                .contains("','")
        );
        std::fs::remove_file(&comma_file).expect("comma filename should remove");

        // シンボリックリンク（ファイル・ディレクトリ・循環参照）検証
        let external_dir = temp_root.join("external");
        std::fs::create_dir_all(&external_dir).expect("external dir should create");
        let external_icon = external_dir.join("linked.png");
        std::fs::write(&external_icon, b"png").expect("external icon should write");

        #[cfg(unix)]
        let symlink_result = {
            std::os::unix::fs::symlink(&external_icon, icons_dir.join("symlink-file.png")).and_then(
                |()| std::os::unix::fs::symlink(&external_dir, icons_dir.join("symlink-dir")),
            )
        };
        #[cfg(windows)]
        let symlink_result = {
            std::os::windows::fs::symlink_file(&external_icon, icons_dir.join("symlink-file.png"))
                .and_then(|()| {
                    std::os::windows::fs::symlink_dir(&external_dir, icons_dir.join("symlink-dir"))
                })
        };

        match symlink_result {
            Ok(()) => {
                let with_symlinks = collect_watched_icon_files_from_disk(&temp_root, &icons_dir)
                    .expect("valid file and directory symlinks should resolve");
                assert!(with_symlinks.contains("icons/symlink-file.png"));
                assert!(with_symlinks.contains("icons/symlink-dir/linked.png"));

                #[cfg(unix)]
                std::os::unix::fs::symlink(&icons_dir, icons_dir.join("cycle"))
                    .expect("cycle symlink should create");
                #[cfg(windows)]
                std::os::windows::fs::symlink_dir(&icons_dir, icons_dir.join("cycle"))
                    .expect("cycle symlink should create");

                assert!(
                    collect_watched_icon_files_from_disk(&temp_root, &icons_dir)
                        .unwrap_err()
                        .contains("symlink cycle")
                );
            }
            #[cfg(windows)]
            Err(err) if err.raw_os_error() == Some(1314) => {
                // Windows で開発者モード無効・非管理者権限（ERROR_PRIVILEGE_NOT_HELD）の環境ではスキップ
            }
            Err(err) => panic!("unexpected symlink creation error: {err}"),
        }
    }
}
