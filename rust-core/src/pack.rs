//! Calculate a pack synchronization plan from the manifest and local file state.

use serde::{Deserialize, Serialize};
use std::{collections::HashSet, io};

#[derive(Deserialize)]
struct FileState {
    path: String,
    enabled: bool,
    disabled: bool,
}

#[derive(Deserialize)]
struct Input {
    previous: Option<Vec<String>>,
    files: Vec<FileState>,
}

#[derive(Serialize)]
#[serde(rename_all = "lowercase")]
enum Destination {
    Active,
    Disabled,
    Dedupe,
}

#[derive(Serialize)]
struct ModChanges<'a> {
    added: Vec<&'a str>,
    removed: Vec<&'a str>,
}

#[derive(Serialize)]
struct Plan<'a> {
    destinations: Vec<Destination>,
    stale: Vec<&'a str>,
    changes: ModChanges<'a>,
}

fn mods<'a>(paths: impl Iterator<Item = &'a str>) -> Vec<&'a str> {
    let mut seen = HashSet::new();
    paths
        .filter_map(|path| path.strip_prefix("mods/"))
        .filter(|name| seen.insert(*name))
        .collect()
}

fn plan(input: &Input) -> Plan<'_> {
    let destinations = input
        .files
        .iter()
        .map(|file| match (file.enabled, file.disabled) {
            (_, false) => Destination::Active,
            (false, true) => Destination::Disabled,
            (true, true) => Destination::Dedupe,
        })
        .collect();
    let mut stale = Vec::new();
    let mut changes = ModChanges {
        added: Vec::new(),
        removed: Vec::new(),
    };
    if let Some(previous) = &input.previous {
        let current = input.files.iter().map(|file| file.path.as_str());
        let current_paths: HashSet<_> = current.clone().collect();
        stale.extend(
            previous
                .iter()
                .map(String::as_str)
                .filter(|path| !current_paths.contains(path)),
        );
        let before = mods(previous.iter().map(String::as_str));
        let after = mods(current);
        let before_set: HashSet<_> = before.iter().copied().collect();
        let after_set: HashSet<_> = after.iter().copied().collect();
        changes
            .added
            .extend(after.into_iter().filter(|name| !before_set.contains(name)));
        changes
            .removed
            .extend(before.into_iter().filter(|name| !after_set.contains(name)));
    }
    Plan {
        destinations,
        stale,
        changes,
    }
}

/// Read a manifest snapshot from stdin and write the resulting plan as JSON.
pub fn run() -> serde_json::Result<()> {
    let input: Input = serde_json::from_reader(io::stdin().lock())?;
    serde_json::to_writer(io::stdout().lock(), &plan(&input))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn plans_retained_disabled_files_and_removes_only_previous_entries() {
        let input: Input = serde_json::from_value(json!({
            "previous": ["mods/old.jar", "mods/выкл.jar", "config/preserved.json"],
            "files": [
                {"path":"mods/выкл.jar","enabled":false,"disabled":true},
                {"path":"mods/new.jar","enabled":true,"disabled":true},
                {"path":"config/preserved.json","enabled":true,"disabled":false}
            ]
        }))
        .unwrap();
        assert_eq!(
            json!(plan(&input)),
            json!({
                "destinations":["disabled","dedupe","active"],
                "stale":["mods/old.jar"],
                "changes":{"added":["new.jar"],"removed":["old.jar"]}
            })
        );
    }
}
