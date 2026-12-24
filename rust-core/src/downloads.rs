//! Classify existing files before scheduling verified downloads.

use serde::{Deserialize, Serialize};
use std::{fs, io, path::PathBuf};

#[derive(Deserialize)]
struct Task {
    dest: PathBuf,
    size: Option<u64>,
    keep: bool,
    check_hash: bool,
}

#[derive(Serialize, PartialEq, Debug)]
#[serde(rename_all = "lowercase")]
enum Status {
    Existing,
    Hash,
    Fetch,
}

fn classify(task: Task) -> Status {
    let Ok(meta) = fs::metadata(task.dest) else {
        return Status::Fetch;
    };
    if task.keep {
        return Status::Existing;
    }
    if task.size.is_some_and(|size| meta.len() != size) {
        return Status::Fetch;
    }
    if task.check_hash {
        Status::Hash
    } else {
        Status::Existing
    }
}

/// Read a batch of normalized download tasks and return decisions in order.
pub fn run() -> serde_json::Result<()> {
    let tasks: Vec<Task> = serde_json::from_reader(io::stdin().lock())?;
    let decisions: Vec<Status> = tasks.into_iter().map(classify).collect();
    serde_json::to_writer(io::stdout().lock(), &decisions)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn keeps_overrides_and_never_skips_a_required_digest() {
        let file = PathBuf::from(file!());
        assert_eq!(
            classify(Task {
                dest: file.clone(),
                size: Some(0),
                keep: true,
                check_hash: true
            }),
            Status::Existing
        );
        assert_eq!(
            classify(Task {
                dest: file.clone(),
                size: Some(0),
                keep: false,
                check_hash: true
            }),
            Status::Fetch
        );
        assert_eq!(
            classify(Task {
                dest: file,
                size: None,
                keep: false,
                check_hash: true
            }),
            Status::Hash
        );
    }
}
