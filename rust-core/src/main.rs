#![forbid(unsafe_code)]
//! Read-only launcher commands exposed to the desktop process.

mod arguments;
mod downloads;
mod java;
mod pack;
mod ping;
mod updates;

use serde_json::{Value, json};
use std::{env, fs, path::Path, process::ExitCode};

const GAME: &[&str] = &[
    "mods",
    "resourcepacks",
    "shaderpacks",
    "saves",
    "screenshots",
    "config",
    "logs",
    "crash-reports",
];
const SHARED: &[&str] = &[
    "libraries",
    "assets",
    "versions",
    "runtimes",
    "backups",
    "updates",
];

fn children(path: &Path) -> impl Iterator<Item = fs::DirEntry> {
    fs::read_dir(path).into_iter().flatten().flatten()
}

fn size(path: &Path) -> u64 {
    let Ok(meta) = fs::symlink_metadata(path) else {
        return 0;
    };
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if meta.file_attributes() & 0x400 != 0 {
            return meta.file_size(); // Do not follow junctions or other reparse points.
        }
    }
    if !meta.is_dir() {
        return meta.len();
    }
    children(path).map(|child| size(&child.path())).sum()
}

fn entries(root: &Path, keys: &[&str]) -> Vec<Value> {
    keys.iter()
        .filter_map(|key| {
            let bytes = size(&root.join(key));
            (bytes > 0).then(|| json!({ "key": key, "bytes": bytes }))
        })
        .collect()
}

fn bytes(entry: &Value) -> u64 {
    entry["bytes"].as_u64().unwrap_or_default()
}

fn usage(root: &Path, dir: &Path, runtime_override: Option<&Path>) -> Value {
    let mut game = entries(dir, GAME);
    if let Some(saves) = game.iter_mut().find(|entry| entry["key"] == "saves") {
        let mut worlds: Vec<_> = children(&dir.join("saves"))
            .filter(|child| child.file_type().is_ok_and(|kind| kind.is_dir()))
            .map(|child| json!({"name": child.file_name().to_string_lossy(), "bytes": size(&child.path())}))
            .collect();
        worlds.sort_by_key(|entry| std::cmp::Reverse(bytes(entry)));
        saves["items"] = json!(worlds);
    }
    let natives = dir
        .parent()
        .map_or(0, |parent| size(&parent.join("natives")));
    let other = natives
        + children(dir)
            .filter(|child| !GAME.iter().any(|key| child.file_name() == *key))
            .map(|child| size(&child.path()))
            .sum::<u64>();
    if other > 0 {
        game.push(json!({"key": "other", "bytes": other}));
    }
    game.sort_by_key(|entry| std::cmp::Reverse(bytes(entry)));
    let mut shared = entries(root, SHARED);
    if let Some(runtime) = runtime_override {
        shared.retain(|entry| entry["key"] != "runtimes");
        let length = size(runtime);
        if length > 0 {
            shared.push(json!({"key": "runtimes", "bytes": length}));
        }
    }
    shared.sort_by_key(|entry| std::cmp::Reverse(bytes(entry)));
    let total: u64 = game.iter().map(bytes).sum();
    json!({ "game": game, "shared": shared, "total": total })
}

fn main() -> ExitCode {
    let args: Vec<_> = env::args_os().skip(1).collect();
    if let [command, root, game, runtime] = args.as_slice()
        && command == "disk-usage"
    {
        println!(
            "{}",
            usage(Path::new(root), Path::new(game), Some(Path::new(runtime)))
        );
        return ExitCode::SUCCESS;
    }
    if let [command] = args.as_slice()
        && command == "download-plan"
    {
        return match downloads::run() {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("{error}");
                ExitCode::FAILURE
            }
        };
    }
    if let [command] = args.as_slice()
        && command == "java-scan"
    {
        return match java::run() {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("{error}");
                ExitCode::FAILURE
            }
        };
    }
    if let [command] = args.as_slice()
        && command == "minecraft-args"
    {
        return match arguments::run() {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("{error}");
                ExitCode::FAILURE
            }
        };
    }
    if let [command] = args.as_slice()
        && command == "pack-plan"
    {
        return match pack::run() {
            Ok(()) => ExitCode::SUCCESS,
            Err(error) => {
                eprintln!("{error}");
                ExitCode::FAILURE
            }
        };
    }
    if let [command, first, second] = args.as_slice() {
        if command == "minecraft-ping" {
            let result = second
                .to_string_lossy()
                .parse::<u16>()
                .map_err(|error| -> Box<dyn std::error::Error> { Box::new(error) })
                .and_then(|port| ping::run(&first.to_string_lossy(), port));
            return match result {
                Ok(status) => {
                    println!("{status}");
                    ExitCode::SUCCESS
                }
                Err(error) => {
                    eprintln!("{error}");
                    ExitCode::FAILURE
                }
            };
        }
        if command == "disk-usage" {
            println!("{}", usage(Path::new(first), Path::new(second), None));
            return ExitCode::SUCCESS;
        }
        if command == "next-update" {
            match updates::next_release(&first.to_string_lossy(), &second.to_string_lossy()) {
                Ok(version) => {
                    println!("{}", json!(version));
                    return ExitCode::SUCCESS;
                }
                Err(error) => eprintln!("{error}"),
            }
            return ExitCode::FAILURE;
        }
    }
    eprintln!(
        "Usage: shizo-core disk-usage <launcher-root> <game-directory> | next-update <current> <checkpoints> | pack-plan"
    );
    ExitCode::FAILURE
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn missing_instance_has_no_usage() {
        let dir = env::temp_dir().join(format!("shizo-core-missing-{}", std::process::id()));
        assert_eq!(
            usage(&dir, &dir.join("instance").join(".minecraft"), None),
            json!({"game": [], "shared": [], "total": 0})
        );
    }
}
