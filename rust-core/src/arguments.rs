//! Resolve Minecraft argument templates against the current platform and launch settings.

use serde::Deserialize;
use serde_json::Value;
use std::{collections::HashMap, io};

#[derive(Deserialize)]
struct Inputs {
    profile: Value,
    vars: HashMap<String, String>,
    features: HashMap<String, bool>,
    os: HashMap<String, String>,
    #[serde(rename = "jvmExtra")]
    jvm_extra: Vec<String>,
    #[serde(rename = "gameExtra")]
    game_extra: Vec<String>,
}

fn allowed(rules: &Value, input: &Inputs) -> bool {
    let Some(rules) = rules.as_array() else {
        return rules.is_null();
    };
    let mut result = false;
    for rule in rules {
        let platform = ["name", "arch"].iter().all(|key| {
            rule["os"][key]
                .as_str()
                .filter(|value| !value.is_empty())
                .is_none_or(|value| input.os.get(*key).is_some_and(|present| present == value))
        });
        let features = rule["features"].as_object().is_none_or(|features| {
            features.iter().all(|(key, value)| {
                value.as_bool() == Some(input.features.get(key).copied().unwrap_or(false))
            })
        });
        if platform && features {
            result = rule["action"] == "allow";
        }
    }
    result
}

fn flatten<'a>(list: &'a [Value], input: &Inputs) -> Vec<&'a str> {
    let mut out = Vec::new();
    for item in list {
        if let Some(value) = item.as_str() {
            out.push(value);
        } else if allowed(&item["rules"], input) {
            if let Some(values) = item["value"].as_array() {
                out.extend(values.iter().filter_map(Value::as_str));
            } else if let Some(value) = item["value"].as_str() {
                out.push(value);
            }
        }
    }
    out
}

fn substitute(mut template: &str, vars: &HashMap<String, String>) -> String {
    let mut result = String::new();
    while let Some((head, tail)) = template.split_once("${") {
        result.push_str(head);
        let Some((key, rest)) = tail.split_once('}') else {
            result.push_str("${");
            result.push_str(tail);
            return result;
        };
        if let Some(value) = vars.get(key) {
            result.push_str(value);
            template = rest;
        } else {
            result.push_str("${");
            template = tail;
        }
    }
    result.push_str(template);
    result
}

fn build(input: Inputs) -> io::Result<Vec<String>> {
    let profile = &input.profile;
    let jvm = profile["arguments"]["jvm"]
        .as_array()
        .filter(|list| !list.is_empty())
        .map_or_else(
            || {
                vec![
                    "-Djava.library.path=${natives_directory}",
                    "-cp",
                    "${classpath}",
                ]
            },
            |list| flatten(list, &input),
        );
    let game = match profile["arguments"]["game"]
        .as_array()
        .filter(|list| !list.is_empty())
    {
        Some(list) => flatten(list, &input),
        None => profile["minecraftArguments"]
            .as_str()
            .ok_or_else(|| io::Error::other("Missing Minecraft arguments"))?
            .split(' ')
            .collect(),
    };
    let main = profile["mainClass"]
        .as_str()
        .ok_or_else(|| io::Error::other("Missing main class"))?;
    let mut out = input.jvm_extra;
    out.extend(jvm.into_iter().map(|arg| substitute(arg, &input.vars)));
    out.push(main.to_owned());
    out.extend(game.into_iter().map(|arg| substitute(arg, &input.vars)));
    out.extend(input.game_extra);
    Ok(out)
}

/// Read a launch profile from stdin and write the expanded argument vector.
pub fn run() -> Result<(), Box<dyn std::error::Error>> {
    let input = serde_json::from_reader(io::stdin().lock())?;
    serde_json::to_writer(io::stdout().lock(), &build(input)?)?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn templates_do_not_reexpand_pasted_values() {
        let vars = HashMap::from([("name".to_owned(), "Some Name ${literal}".to_owned())]);
        assert_eq!(
            substitute("--name=${name}: ${missing}", &vars),
            "--name=Some Name ${literal}: ${missing}"
        );
    }
}
