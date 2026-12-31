use std::collections::HashSet;
use std::env;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

fn collect_icon_paths(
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
                "symlink cycle detected under icons directory: {}",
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
            collect_icon_paths(&path, active_dirs, dirs, files)?;
        } else if metadata.is_file() {
            files.push(path);
        } else {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                format!(
                    "unsupported non-regular entry under icons directory: {}",
                    path.display()
                ),
            ));
        }
    }

    active_dirs.remove(&canonical_dir);
    Ok(())
}

fn to_validated_slash_relative_path(base: &Path, path: &Path) -> String {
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

fn main() {
    let manifest_dir =
        PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR must be set"));
    let icons_dir = manifest_dir.join("icons");

    // tauri_build::build() emits rerun-if-changed only for tauri.conf.json and capabilities,
    // which disables Cargo's implicit scan and leaves Windows resource.lib stale after in-place
    // icon updates. Watch build.rs, icons/ directories, and every icon file explicitly.
    println!("cargo:rerun-if-changed=build.rs");

    let mut active_dirs = HashSet::new();
    let mut dirs = Vec::new();
    let mut files = Vec::new();
    collect_icon_paths(&icons_dir, &mut active_dirs, &mut dirs, &mut files)
        .unwrap_or_else(|err| panic!("failed to scan {}: {err}", icons_dir.display()));

    let mut watched_dirs: Vec<String> = dirs
        .iter()
        .map(|dir| to_validated_slash_relative_path(&manifest_dir, dir))
        .collect();
    let mut watched_files: Vec<String> = files
        .iter()
        .map(|file| to_validated_slash_relative_path(&manifest_dir, file))
        .collect();
    assert!(
        !watched_files.is_empty(),
        "no icon files found under {}",
        icons_dir.display()
    );

    watched_dirs.sort();
    watched_files.sort();

    for dir in &watched_dirs {
        println!("cargo:rerun-if-changed={dir}");
    }
    for file in &watched_files {
        println!("cargo:rerun-if-changed={file}");
    }

    println!(
        "cargo:rustc-env=SHOKO_WATCHED_ICONS={}",
        watched_files.join(",")
    );

    tauri_build::build()
}
