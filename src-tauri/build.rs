use std::collections::{BTreeSet, HashSet};
use std::env;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

const WATCHED_FRONTEND_DIST_SNAPSHOT_FILE: &str = "shoko-watched-frontend-dist.txt";

fn collect_directory_tree_paths(
    label: &str,
    dir: &Path,
    active_dirs: &mut HashSet<PathBuf>,
    dirs: &mut Vec<PathBuf>,
    files: &mut Vec<PathBuf>,
) -> io::Result<()> {
    let canonical_dir = fs::canonicalize(dir)?;
    if !active_dirs.insert(canonical_dir.clone()) {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            format!(
                "symlink cycle detected under {label} directory: {}",
                dir.display()
            ),
        ));
    }

    dirs.push(dir.to_path_buf());
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        // Use fs::metadata so symlinked files/directories are resolved to their targets
        // and broken symlinks fail fast instead of being misclassified as regular files.
        let metadata = fs::metadata(&path)?;
        if metadata.is_dir() {
            collect_directory_tree_paths(label, &path, active_dirs, dirs, files)?;
        } else if metadata.is_file() {
            files.push(path);
        } else {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                format!(
                    "unsupported non-regular entry under {label} directory: {}",
                    path.display()
                ),
            ));
        }
    }

    active_dirs.remove(&canonical_dir);
    Ok(())
}

fn to_validated_slash_relative_icon_path(base: &Path, path: &Path) -> String {
    let relative = path.strip_prefix(base).unwrap_or_else(|_| {
        panic!(
            "icon path must reside under CARGO_MANIFEST_DIR ({}): {}",
            base.display(),
            path.display()
        )
    });

    let mut parts = Vec::new();
    for component in relative.components() {
        match component {
            Component::Normal(part) => {
                let part_str = part.to_str().unwrap_or_else(|| {
                    panic!(
                        "icon path under src-tauri/icons/ must be valid UTF-8: {}",
                        path.display()
                    )
                });
                assert!(
                    !part_str.contains(['\n', '\r']),
                    "icon path under src-tauri/icons/ must not contain newline characters: {}",
                    path.display()
                );
                assert!(
                    !part_str.contains(','),
                    "icon path under src-tauri/icons/ must not contain ',' (SHOKO_WATCHED_ICONS delimiter): {}",
                    path.display()
                );
                parts.push(part_str);
            }
            Component::CurDir => {}
            other => panic!(
                "unexpected non-normal path component ({other:?}) in icon path: {}",
                path.display()
            ),
        }
    }

    assert!(
        !parts.is_empty(),
        "icon relative path must not be empty: {}",
        path.display()
    );
    parts.join("/")
}

fn apply_json_merge_patch(target: &mut serde_json::Value, patch: &serde_json::Value) {
    if let serde_json::Value::Object(patch_map) = patch {
        if !target.is_object() {
            *target = serde_json::Value::Object(serde_json::Map::new());
        }
        let target_map = target.as_object_mut().expect("target ensured as object");
        for (key, value) in patch_map {
            if value.is_null() {
                target_map.remove(key);
            } else {
                let entry = target_map
                    .entry(key.clone())
                    .or_insert(serde_json::Value::Null);
                apply_json_merge_patch(entry, value);
            }
        }
    } else {
        *target = patch.clone();
    }
}

fn is_external_url(raw: &str) -> bool {
    let Some((scheme, _rest)) = raw.split_once(':') else {
        return false;
    };
    let mut chars = scheme.chars();
    let Some(first) = chars.next() else {
        return false;
    };
    // Require scheme length >= 2 so single-letter Windows drive prefixes (e.g. C:\dist)
    // are never misclassified as external URLs, while RFC 3986 URLs accepted by Tauri's
    // FrontendDist::Url (http://, https://, tauri://, data:, about:, etc.) are skipped.
    scheme.len() >= 2
        && first.is_ascii_alphabetic()
        && chars.all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, '+' | '-' | '.'))
}

fn try_normalize_watch_root_path(raw: &str) -> Result<String, String> {
    if raw.is_empty() {
        return Err("frontendDist path entry in Tauri configuration must not be empty".to_string());
    }
    if raw.contains(['\n', '\r']) {
        return Err(format!(
            "frontendDist path entry must not contain newline characters: {raw:?}"
        ));
    }

    let stripped_verbatim;
    let effective = if let Some(rest) = raw
        .strip_prefix(r"\\?\")
        .or_else(|| raw.strip_prefix("//?/"))
    {
        if rest.len() >= 4
            && rest[..3].eq_ignore_ascii_case("UNC")
            && matches!(rest.as_bytes()[3], b'\\' | b'/')
        {
            stripped_verbatim = format!("//{}", &rest[4..]);
            stripped_verbatim.as_str()
        } else {
            rest
        }
    } else {
        raw
    };

    let bytes = effective.as_bytes();
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        if bytes.len() == 2 || !matches!(bytes[2], b'/' | b'\\') {
            return Err(format!(
                "Windows drive-relative frontendDist path is not supported: {raw}"
            ));
        }
        let drive = &effective[..2];
        let mut segments: Vec<&str> = Vec::new();
        for seg in effective[3..].split(['/', '\\']) {
            match seg {
                "" | "." => {}
                ".." => {
                    segments.pop();
                }
                normal => segments.push(normal),
            }
        }
        return if segments.is_empty() {
            Ok(format!("{drive}/"))
        } else {
            Ok(format!("{drive}/{}", segments.join("/")))
        };
    }

    let slash = effective.replace('\\', "/");
    if let Some(after_unc) = slash.strip_prefix("//")
        && !after_unc.starts_with('/')
    {
        let mut iter = after_unc.split('/');
        let server = iter.next().unwrap_or("");
        let share = iter.next().unwrap_or("");
        if server.is_empty() || share.is_empty() {
            return Err(format!(
                "incomplete UNC path in frontendDist configuration: {raw}"
            ));
        }
        let mut segments: Vec<&str> = Vec::new();
        for seg in iter {
            match seg {
                "" | "." => {}
                ".." => {
                    segments.pop();
                }
                normal => segments.push(normal),
            }
        }
        return if segments.is_empty() {
            Ok(format!("//{server}/{share}"))
        } else {
            Ok(format!("//{server}/{share}/{}", segments.join("/")))
        };
    }

    if let Some(after_root) = slash.strip_prefix('/') {
        let mut segments: Vec<&str> = Vec::new();
        for seg in after_root.split('/') {
            match seg {
                "" | "." => {}
                ".." => {
                    segments.pop();
                }
                normal => segments.push(normal),
            }
        }
        return if segments.is_empty() {
            Ok("/".to_string())
        } else {
            Ok(format!("/{}", segments.join("/")))
        };
    }

    let mut segments: Vec<&str> = Vec::new();
    for seg in slash.split('/') {
        match seg {
            "" | "." => {}
            ".." => {
                if let Some(last) = segments.last().copied()
                    && last != ".."
                {
                    segments.pop();
                } else {
                    segments.push("..");
                }
            }
            normal => segments.push(normal),
        }
    }
    if segments.is_empty() {
        Ok(".".to_string())
    } else {
        Ok(segments.join("/"))
    }
}

fn normalize_watch_root_path(raw: &str) -> String {
    try_normalize_watch_root_path(raw).unwrap_or_else(|err| panic!("{err}"))
}

fn join_watch_root_and_inner(root_prefix: &str, root_dir: &Path, entry_path: &Path) -> String {
    let relative = entry_path.strip_prefix(root_dir).unwrap_or_else(|_| {
        panic!(
            "frontendDist entry must reside under {}: {}",
            root_dir.display(),
            entry_path.display()
        )
    });

    let mut parts = Vec::new();
    for component in relative.components() {
        match component {
            Component::Normal(part) => {
                let part_str = part.to_str().unwrap_or_else(|| {
                    panic!(
                        "frontendDist path must be valid UTF-8: {}",
                        entry_path.display()
                    )
                });
                assert!(
                    !part_str.contains(['\n', '\r']),
                    "frontendDist path must not contain newline characters: {}",
                    entry_path.display()
                );
                parts.push(part_str);
            }
            Component::CurDir => {}
            other => panic!(
                "unexpected non-normal path component ({other:?}) in frontendDist path: {}",
                entry_path.display()
            ),
        }
    }

    if parts.is_empty() {
        root_prefix.to_string()
    } else {
        let inner = parts.join("/");
        if root_prefix == "." {
            inner
        } else if root_prefix.ends_with('/') {
            format!("{root_prefix}{inner}")
        } else {
            format!("{root_prefix}/{inner}")
        }
    }
}

fn extract_configured_frontend_dist_entries(manifest_dir: &Path) -> Vec<String> {
    let config_path = manifest_dir.join("tauri.conf.json");
    let raw_config = fs::read_to_string(&config_path)
        .unwrap_or_else(|err| panic!("failed to read {}: {err}", config_path.display()));
    let mut config: serde_json::Value = serde_json::from_str(&raw_config)
        .unwrap_or_else(|err| panic!("failed to parse {}: {err}", config_path.display()));

    if let Ok(override_raw) = env::var("TAURI_CONFIG")
        && !override_raw.trim().is_empty()
    {
        let patch: serde_json::Value = serde_json::from_str(&override_raw)
            .unwrap_or_else(|err| panic!("failed to parse TAURI_CONFIG env var: {err}"));
        apply_json_merge_patch(&mut config, &patch);
    }

    let Some(frontend_dist) = config.get("build").and_then(|b| b.get("frontendDist")) else {
        return Vec::new();
    };

    match frontend_dist {
        serde_json::Value::Null => Vec::new(),
        serde_json::Value::String(s) => {
            if is_external_url(s) {
                Vec::new()
            } else {
                vec![s.clone()]
            }
        }
        serde_json::Value::Array(items) => items
            .iter()
            .map(|item| {
                item.as_str()
                    .unwrap_or_else(|| {
                        panic!("build.frontendDist array entry must be a string: {item}")
                    })
                    .to_string()
            })
            .collect(),
        other => panic!("unsupported build.frontendDist value in Tauri config: {other}"),
    }
}

fn collect_watched_frontend_dist_paths(manifest_dir: &Path) -> Vec<String> {
    let configured_entries = extract_configured_frontend_dist_entries(manifest_dir);
    let mut watched = BTreeSet::new();

    for raw_entry in &configured_entries {
        let root_prefix = normalize_watch_root_path(raw_entry);
        let normalized_path = Path::new(&root_prefix);
        let fs_root = if normalized_path.is_absolute() {
            normalized_path.to_path_buf()
        } else {
            manifest_dir.join(normalized_path)
        };

        // Always watch the configured root path itself so transitions from a not-yet-created
        // dist/ directory to a populated dist/ directory also re-trigger build.rs.
        watched.insert(root_prefix.clone());

        match fs::metadata(&fs_root) {
            Ok(metadata) => {
                if metadata.is_dir() {
                    let mut active_dirs = HashSet::new();
                    let mut dirs = Vec::new();
                    let mut files = Vec::new();
                    collect_directory_tree_paths(
                        "frontendDist",
                        &fs_root,
                        &mut active_dirs,
                        &mut dirs,
                        &mut files,
                    )
                    .unwrap_or_else(|err| panic!("failed to scan {}: {err}", fs_root.display()));

                    for dir in &dirs {
                        watched.insert(join_watch_root_and_inner(&root_prefix, &fs_root, dir));
                    }
                    for file in &files {
                        watched.insert(join_watch_root_and_inner(&root_prefix, &fs_root, file));
                    }
                } else if metadata.is_file() {
                    // Single file entry in FrontendDist::Files is already covered by root_prefix.
                } else {
                    panic!(
                        "unsupported non-regular frontendDist entry: {}",
                        fs_root.display()
                    );
                }
            }
            Err(err) if err.kind() == io::ErrorKind::NotFound => {
                if fs::symlink_metadata(&fs_root).is_ok() {
                    panic!(
                        "broken symlink at frontendDist path {}: {err}",
                        fs_root.display()
                    );
                }
            }
            Err(err) => {
                panic!(
                    "failed to stat frontendDist path {}: {err}",
                    fs_root.display()
                );
            }
        }
    }

    watched.into_iter().collect()
}

fn main() {
    let manifest_dir =
        PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR must be set"));
    let out_dir = PathBuf::from(env::var_os("OUT_DIR").expect("OUT_DIR must be set"));
    let icons_dir = manifest_dir.join("icons");

    // tauri-build emits rerun-if-changed only for tauri.conf.json, capabilities, bundle.icon, and
    // the top-level frontendDist directory, which misses subdirectories and in-place file edits.
    // Watch build.rs, icons/**, and frontendDist/** explicitly so incremental builds stay fresh.
    println!("cargo:rerun-if-changed=build.rs");

    let mut active_icon_dirs = HashSet::new();
    let mut icon_dirs = Vec::new();
    let mut icon_files = Vec::new();
    collect_directory_tree_paths(
        "icons",
        &icons_dir,
        &mut active_icon_dirs,
        &mut icon_dirs,
        &mut icon_files,
    )
    .unwrap_or_else(|err| panic!("failed to scan {}: {err}", icons_dir.display()));

    let mut watched_icon_dirs: Vec<String> = icon_dirs
        .iter()
        .map(|dir| to_validated_slash_relative_icon_path(&manifest_dir, dir))
        .collect();
    let mut watched_icon_files: Vec<String> = icon_files
        .iter()
        .map(|file| to_validated_slash_relative_icon_path(&manifest_dir, file))
        .collect();
    assert!(
        !watched_icon_files.is_empty(),
        "no icon files found under {}",
        icons_dir.display()
    );

    watched_icon_dirs.sort();
    watched_icon_files.sort();

    for dir in &watched_icon_dirs {
        println!("cargo:rerun-if-changed={dir}");
    }
    for file in &watched_icon_files {
        println!("cargo:rerun-if-changed={file}");
    }

    println!(
        "cargo:rustc-env=SHOKO_WATCHED_ICONS={}",
        watched_icon_files.join(",")
    );

    let watched_frontend_dist = collect_watched_frontend_dist_paths(&manifest_dir);
    for entry in &watched_frontend_dist {
        println!("cargo:rerun-if-changed={entry}");
    }
    fs::write(
        out_dir.join(WATCHED_FRONTEND_DIST_SNAPSHOT_FILE),
        watched_frontend_dist.join("\n"),
    )
    .unwrap_or_else(|err| {
        panic!(
            "failed to write {}: {err}",
            out_dir.join(WATCHED_FRONTEND_DIST_SNAPSHOT_FILE).display()
        )
    });

    let attributes = tauri_build::Attributes::new().codegen(tauri_build::CodegenContext::new());
    tauri_build::try_build(attributes)
        .unwrap_or_else(|err| panic!("failed to run tauri-build: {err:#}"));
}
