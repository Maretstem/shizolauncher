//! Discover Java installations without running executables.

use serde::{Deserialize, Serialize};
use std::{
    collections::HashSet,
    fs, io,
    path::{Path, PathBuf},
};

#[derive(Deserialize)]
struct Inputs {
    home: Option<PathBuf>,
    roots: Vec<(PathBuf, u8, String)>,
}

#[derive(Serialize)]
struct Java {
    path: PathBuf,
    home: PathBuf,
    version: Option<String>,
    major: Option<u32>,
    vendor: Option<String>,
    architecture: Option<String>,
    source: String,
}

fn release_field(contents: &str, key: &str) -> Option<String> {
    contents.lines().find_map(|line| {
        let (name, value) = line.split_once('=')?;
        (name == key)
            .then_some(value)?
            .strip_prefix('"')?
            .strip_suffix('"')
            .filter(|v| !v.is_empty())
            .map(str::to_owned)
    })
}

fn major_version(version: &str) -> Option<u32> {
    version
        .strip_prefix("1.")
        .unwrap_or(version)
        .split(['.', '+', '-'])
        .next()?
        .parse()
        .ok()
}

fn describe(home: &Path, source: &str) -> Option<Java> {
    let exe = home
        .join("bin")
        .join(if cfg!(windows) { "javaw.exe" } else { "java" });
    if !exe.is_file() {
        return None;
    }
    let contents = fs::read_to_string(home.join("release")).unwrap_or_default();
    let version = release_field(&contents, "JAVA_VERSION");
    Some(Java {
        path: exe,
        home: home.to_owned(),
        major: version.as_deref().and_then(major_version),
        version,
        vendor: release_field(&contents, "IMPLEMENTOR"),
        architecture: release_field(&contents, "OS_ARCH"),
        source: source.to_owned(),
    })
}

fn collect(dir: &Path, depth: u8, source: &str, out: &mut Vec<Java>) {
    if let Some(java) = describe(dir, source) {
        out.push(java);
    } else if depth > 0
        && let Ok(entries) = fs::read_dir(dir)
    {
        for entry in entries
            .flatten()
            .filter(|e| e.file_type().is_ok_and(|t| t.is_dir()))
        {
            collect(&entry.path(), depth - 1, source, out);
        }
    }
}

/// Read a list of candidate roots on stdin and return installed runtimes on stdout.
pub fn run() -> serde_json::Result<()> {
    let inputs: Inputs = serde_json::from_reader(io::stdin().lock())?;
    let mut list = Vec::new();
    if let Some(home) = inputs.home
        && let Some(runtime) = describe(&home, "JAVA_HOME")
    {
        list.push(runtime);
    }
    for (root, depth, source) in inputs.roots {
        collect(&root, depth.min(8), &source, &mut list);
    }
    let mut seen = HashSet::new();
    list.retain(|runtime| seen.insert(runtime.path.to_string_lossy().to_lowercase()));
    list.sort_by_key(|runtime| std::cmp::Reverse(runtime.major.unwrap_or_default()));
    serde_json::to_writer(io::stdout().lock(), &list)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn release_file_fields_and_legacy_java_major_version() {
        let release = "JAVA_VERSION=\"1.8.0_202\"\r\nOS_ARCH=\"amd64\"\r\n";
        assert_eq!(
            release_field(release, "JAVA_VERSION")
                .as_deref()
                .and_then(major_version),
            Some(8)
        );
        assert_eq!(release_field(release, "OS_ARCH").as_deref(), Some("amd64"));
        assert_eq!(major_version("21.0.4+7"), Some(21));
    }
}
