//! Core-schema YAML metadata read from syntax events without resolving aliases.
use std::sync::LazyLock;
use yaml_rust2::parser::{Event, Parser, Tag};
use yaml_rust2::scanner::TScalarStyle;
use yaml_rust2::Yaml;

const MAX_NESTING: usize = 128;
static NUMBER: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r"^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$")
        .expect("core schema decimal")
});

fn scalar(value: String, style: TScalarStyle, tag: Option<Tag>) -> Option<Yaml> {
    let explicit = tag.as_ref().map(|t| (t.handle.as_str(), t.suffix.as_str()));
    if explicit == Some(("tag:yaml.org,2002:", "str"))
        || (explicit.is_none() && style != TScalarStyle::Plain)
    {
        return Some(Yaml::String(value));
    }
    let base_integer = |radix, digits: &str| {
        if digits.is_empty() || !digits.chars().all(|c| c.is_digit(radix)) {
            return None;
        }
        if let Ok(number) = i64::from_str_radix(digits, radix) {
            return Some(Yaml::Integer(number));
        }
        let number = digits.chars().fold(0.0, |n, c| {
            n * f64::from(radix) + f64::from(c.to_digit(radix).expect("checked digit"))
        });
        Some(Yaml::Real(number.to_string()))
    };
    let resolved = match value.as_str() {
        "" | "~" | "null" | "Null" | "NULL" => Yaml::Null,
        "true" | "True" | "TRUE" => Yaml::Boolean(true),
        "false" | "False" | "FALSE" => Yaml::Boolean(false),
        ".inf" | ".Inf" | ".INF" | "+.inf" | "+.Inf" | "+.INF" | "-.inf" | "-.Inf" | "-.INF"
        | ".nan" | ".NaN" | ".NAN" => Yaml::Real(value),
        _ if value.starts_with("0o") => base_integer(8, &value[2..]).unwrap_or(Yaml::String(value)),
        _ if value.starts_with("0x") => {
            base_integer(16, &value[2..]).unwrap_or(Yaml::String(value))
        }
        _ if NUMBER.is_match(&value) => {
            if let Ok(number) = value.parse::<i64>() {
                Yaml::Integer(number)
            } else {
                Yaml::Real(value)
            }
        }
        _ => Yaml::String(value),
    };
    match explicit {
        None => Some(resolved),
        Some(("tag:yaml.org,2002:", "null")) if resolved.is_null() => Some(resolved),
        Some(("tag:yaml.org,2002:", "bool")) if resolved.as_bool().is_some() => Some(resolved),
        Some(("tag:yaml.org,2002:", "int")) if resolved.as_i64().is_some() => Some(resolved),
        Some(("tag:yaml.org,2002:", "float"))
            if matches!(resolved, Yaml::Integer(_) | Yaml::Real(_)) =>
        {
            Some(resolved)
        }
        _ => None,
    }
}

fn node<I: Iterator<Item = char>>(
    parser: &mut Parser<I>,
    event: Event,
    depth: usize,
    aliases: &mut usize,
) -> Option<Yaml> {
    if depth > MAX_NESTING {
        return None;
    }
    match event {
        Event::Scalar(value, style, _, tag) => scalar(value, style, tag),
        Event::SequenceStart(_, tag) if tag.is_none() => {
            let mut array = Vec::new();
            loop {
                let (event, _) = parser.next_token().ok()?;
                if event == Event::SequenceEnd {
                    return Some(Yaml::Array(array));
                }
                array.push(node(parser, event, depth + 1, aliases)?);
            }
        }
        Event::MappingStart(_, tag) if tag.is_none() => {
            let mut map = yaml_rust2::yaml::Hash::new();
            loop {
                let (event, _) = parser.next_token().ok()?;
                if event == Event::MappingEnd {
                    return Some(Yaml::Hash(map));
                }
                let before_key = *aliases;
                let key = node(parser, event, depth + 1, aliases)?;
                // An alias in a key cannot participate in duplicate-key checks without resolving
                // it. Keep this case unsupported instead of pretending its key is null.
                if *aliases != before_key {
                    return None;
                }
                let (event, _) = parser.next_token().ok()?;
                let value = node(parser, event, depth + 1, aliases)?;
                if map.insert(key, value).is_some() {
                    return None;
                }
            }
        }
        // Consume the event to check the rest of the document. Never resolve an alias, and
        // never return a value for a document containing one (see read_single_checked).
        Event::Alias(_) => {
            *aliases += 1;
            Some(Yaml::Null)
        }
        _ => None,
    }
}

/// Distinguish the fixed YAML.parse maxAliasCount=0 refusal from other parser failures.
#[derive(Debug, PartialEq, Eq)]
pub(crate) enum ReadError {
    AliasDisabled,
    Unsupported,
}

pub(crate) fn read_single_checked(source: &str) -> Result<Yaml, ReadError> {
    let mut aliases = 0;
    let result = (|| {
        let mut parser = Parser::new_from_str(source);
        if parser.next_token().ok()?.0 != Event::StreamStart {
            return None;
        }
        match parser.next_token().ok()?.0 {
            Event::StreamEnd => Some(Yaml::Null),
            Event::DocumentStart => {
                let (event, _) = parser.next_token().ok()?;
                let document = node(&mut parser, event, 0, &mut aliases)?;
                (parser.next_token().ok()?.0 == Event::DocumentEnd
                    && parser.next_token().ok()?.0 == Event::StreamEnd)
                    .then_some(document)
            }
            _ => None,
        }
    })();
    // Syntax/schema failures take precedence: do not classify a partial parse as a valid
    // document with disabled aliases. The placeholder values cannot escape this function.
    let document = result.ok_or(ReadError::Unsupported)?;
    if aliases > 0 {
        Err(ReadError::AliasDisabled)
    } else {
        Ok(document)
    }
}

pub(crate) fn read_single(source: &str) -> Option<Yaml> {
    read_single_checked(source).ok()
}

pub(crate) fn real_number(raw: &str) -> Option<f64> {
    match raw.to_ascii_lowercase().as_str() {
        ".inf" | "+.inf" => Some(f64::INFINITY),
        "-.inf" => Some(f64::NEG_INFINITY),
        ".nan" => Some(f64::NAN),
        other => other.parse().ok(),
    }
}

pub(crate) fn number_string(number: f64) -> String {
    if number.is_nan() {
        "NaN".into()
    } else if number == f64::INFINITY {
        "Infinity".into()
    } else if number == f64::NEG_INFINITY {
        "-Infinity".into()
    } else {
        crate::js_json::number_to_string(number)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rejects_alias_events_but_keeps_literal_indicators() {
        assert!(read_single("reference: &value test\nreuse: *value\n").is_none());
        assert!(read_single("reference: *unknown\n").is_none());
        let ordinary = read_single("description: 'Read A & B * literally'\n").unwrap();
        assert_eq!(
            ordinary["description"].as_str(),
            Some("Read A & B * literally")
        );
        assert!(read_single("description: &value anchored only\n").is_some());
        assert!(read_single("---\nname: one\n---\nname: two\n").is_none());
        assert!(read_single("name: first\nname: second\n").is_none());
    }

    #[test]
    fn reads_core_schema_metadata() {
        let data = read_single(
            "[NULL, Null, nUlL, 0o17, -0o17, .Inf, '.Inf', .NaN, 012, 0b10, 0x20, 1_000]",
        )
        .unwrap();
        let data = data.as_vec().unwrap();
        assert_eq!(
            data,
            &[
                Yaml::Null,
                Yaml::Null,
                Yaml::String("nUlL".into()),
                Yaml::Integer(15),
                Yaml::String("-0o17".into()),
                Yaml::Real(".Inf".into()),
                Yaml::String(".Inf".into()),
                Yaml::Real(".NaN".into()),
                Yaml::Integer(12),
                Yaml::String("0b10".into()),
                Yaml::Integer(32),
                Yaml::String("1_000".into()),
            ]
        );
    }
}
