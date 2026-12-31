use std::env;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};

fn collect_icon_paths(
    dir: &Path,
    dirs: &mut Vec<PathBuf>,
    files: &mut Vec<PathBuf>,
) -> io::Result<()> {
    dirs.push(dir.to_path_buf());
    for entry in fs::read_dir(dir)? {
        let entry = entry?;
        let path = entry.path();
        if entry.file_type()?.is_dir() {
            collect_icon_paths(&path, dirs, files)?;
        } else {
            files.push(path);
        }
    }
    Ok(())
}

fn to_slash_relative_path(base: &Path, path: &Path) -> String {
    let relative = path
        .strip_prefix(base)
        .expect("icon path must reside under CARGO_MANIFEST_DIR");
    relative
        .components()
        .filter_map(|component| match component {
            Component::Normal(part) => Some(part.to_string_lossy().into_owned()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

fn main() {
    let manifest_dir =
        PathBuf::from(env::var_os("CARGO_MANIFEST_DIR").expect("CARGO_MANIFEST_DIR must be set"));
    let icons_dir = manifest_dir.join("icons");

    // tauri_build::build() emits rerun-if-changed only for tauri.conf.json and capabilities,
    // which disables Cargo's implicit scan and leaves Windows resource.lib stale after in-place
    // icon updates. Watch build.rs, icons/ directories, and every icon file explicitly.
    println!("cargo:rerun-if-changed=build.rs");

    let mut dirs = Vec::new();
    let mut files = Vec::new();
    collect_icon_paths(&icons_dir, &mut dirs, &mut files)
        .unwrap_or_else(|err| panic!("failed to scan {}: {err}", icons_dir.display()));
    dirs.sort();
    files.sort();

    for dir in &dirs {
        println!("cargo:rerun-if-changed={}", dir.display());
    }
    for file in &files {
        println!("cargo:rerun-if-changed={}", file.display());
    }

    let mut watched_relative: Vec<String> = files
        .iter()
        .map(|file| to_slash_relative_path(&manifest_dir, file))
        .collect();
    watched_relative.sort();
    println!(
        "cargo:rustc-env=SHOKO_WATCHED_ICONS={}",
        watched_relative.join(",")
    );

    tauri_build::build()
}
