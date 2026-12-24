//! Select the next required launcher release without downgrading.

fn version(value: &str) -> Option<[u32; 3]> {
    let mut parts = value.split('.');
    let mut parsed = [0; 3];
    for part in &mut parsed {
        let digits = parts.next()?;
        if digits.is_empty() || digits.len() > 8 || !digits.bytes().all(|b| b.is_ascii_digit()) {
            return None;
        }
        *part = digits.parse().ok()?;
    }
    parts.next().is_none().then_some(parsed)
}

pub fn next_release<'a>(
    current: &str,
    checkpoints: &'a str,
) -> Result<Option<&'a str>, &'static str> {
    let without_build = current
        .trim_start_matches('v')
        .split('+')
        .next()
        .unwrap_or("");
    let (base, prerelease) = without_build
        .split_once('-')
        .map_or((without_build, false), |(base, _)| (base, true));
    let current = version(base).ok_or("Invalid installed version")?;
    let mut previous = None;
    let mut pending = None;
    for item in checkpoints.split(',').filter(|item| !item.is_empty()) {
        let parsed = version(item).ok_or("Invalid checkpoint version")?;
        if previous.is_some_and(|last| parsed <= last) {
            return Err("Checkpoints must be in increasing order");
        }
        previous = Some(parsed);
        if pending.is_none() && (parsed > current || (prerelease && parsed == current)) {
            pending = Some(item);
        }
    }
    Ok(pending)
}

#[cfg(test)]
mod tests {
    use super::next_release;

    #[test]
    fn selects_only_the_first_pending_release() {
        let queue = "1.2.2,1.2.4,1.10.0";
        assert_eq!(next_release("1.2.1", queue), Ok(Some("1.2.2")));
        assert_eq!(next_release("1.2.2", queue), Ok(Some("1.2.4")));
        assert_eq!(next_release("1.10.1", queue), Ok(None));
        assert_eq!(next_release("1.10.0-beta.1", queue), Ok(Some("1.10.0")));
        assert!(next_release("1.2.1", "1.2.4,1.2.2").is_err());
        assert!(next_release("1.2.1", "1.2.4,1.2.4").is_err());
    }
}
