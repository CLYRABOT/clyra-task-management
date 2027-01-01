//! Reading one variable: text as the environment gives it, with the problems collected rather than
//! returned one at a time.

use std::collections::HashMap;
use std::str::FromStr;

use base64::Engine as _;
use base64::engine::general_purpose::STANDARD;

/// Reads variables from a source and remembers every problem, in the order they were checked.
pub(super) struct Reader<'a> {
    source: &'a HashMap<String, String>,
    pub(super) problems: Vec<(String, String)>,
}

impl<'a> Reader<'a> {
    pub(super) fn new(source: &'a HashMap<String, String>) -> Self {
        Self {
            source,
            problems: Vec::new(),
        }
    }

    pub(super) fn problem(&mut self, key: &str, message: impl Into<String>) {
        self.problems.push((key.to_owned(), message.into()));
    }

    /// The value as given. Compose files pass unset variables as "", so empty means unset.
    pub(super) fn optional(&self, key: &str) -> Option<String> {
        self.source.get(key).filter(|v| !v.is_empty()).cloned()
    }

    pub(super) fn or(&self, key: &str, default: &str) -> String {
        self.optional(key).unwrap_or_else(|| default.to_owned())
    }

    /// One of a fixed set of words.
    pub(super) fn choice<T: Copy>(&mut self, key: &str, options: &[(&str, T)], default: T) -> T {
        let Some(value) = self.optional(key) else {
            return default;
        };
        if let Some((_, v)) = options.iter().find(|(name, _)| *name == value) {
            return *v;
        }
        let names: Vec<&str> = options.iter().map(|(n, _)| *n).collect();
        self.problem(key, format!("must be one of {}", names.join(", ")));
        default
    }

    /// A whole number in a range, given as text.
    pub(super) fn number<T>(
        &mut self,
        key: &str,
        range: std::ops::RangeInclusive<T>,
        default: T,
    ) -> T
    where
        T: FromStr + PartialOrd + Copy + std::fmt::Display,
    {
        let Some(value) = self.optional(key) else {
            return default;
        };
        match value.trim().parse::<T>() {
            Ok(n) if range.contains(&n) => n,
            _ => {
                self.problem(
                    key,
                    format!(
                        "must be a whole number from {} to {}",
                        range.start(),
                        range.end()
                    ),
                );
                default
            }
        }
    }

    /// Yes or no, in the words people write in env files.
    pub(super) fn flag(&mut self, key: &str) -> Option<bool> {
        let value = self.optional(key)?;
        match value.trim().to_ascii_lowercase().as_str() {
            "true" | "1" | "yes" | "on" | "y" | "enabled" => Some(true),
            "false" | "0" | "no" | "off" | "n" | "disabled" => Some(false),
            _ => {
                self.problem(key, "must be true or false");
                None
            }
        }
    }

    /// Text that must start with one of the given schemes, e.g. `postgres://`.
    pub(super) fn with_scheme(
        &mut self,
        key: &str,
        schemes: &[&str],
        message: &str,
    ) -> Option<String> {
        let value = self.optional(key)?;
        if schemes
            .iter()
            .any(|s| value.starts_with(&format!("{s}://")))
        {
            Some(value)
        } else {
            self.problem(key, message);
            None
        }
    }

    /// An http(s) URL.
    pub(super) fn web_url(&mut self, key: &str) -> Option<url::Url> {
        let value = self.optional(key)?;
        match url::Url::parse(&value) {
            Ok(u) if u.scheme() == "http" || u.scheme() == "https" => Some(u),
            _ => {
                self.problem(key, "must be an http(s) URL");
                None
            }
        }
    }

    /// Text up to a number of characters.
    pub(super) fn short(&mut self, key: &str, max: usize) -> Option<String> {
        let value = self.optional(key)?;
        if value.chars().count() > max {
            self.problem(key, format!("must be at most {max} characters"));
            return None;
        }
        Some(value)
    }
}

/// Company email domains, lowercased. None when one of them isn't a plain domain.
pub(super) fn domains(value: &str) -> Option<Vec<String>> {
    let list: Vec<String> = value
        .split(',')
        .map(|d| d.trim().to_ascii_lowercase())
        .filter(|d| !d.is_empty())
        .collect();
    let plain = |d: &String| {
        let labels: Vec<&str> = d.split('.').collect();
        labels.len() >= 2
            && labels
                .iter()
                .all(|l| !l.is_empty() && l.chars().all(|c| c.is_ascii_alphanumeric() || c == '-'))
    };
    (!list.is_empty() && list.iter().all(plain)).then_some(list)
}

/// One or more certificates, comma-separated (two while an identity provider rotates its key). Each is a PEM, a
/// PEM with "\n" for line breaks, or just its base64 body, since env files hold single lines.
/// Returns them as PEMs, or None when one of them isn't an X.509 certificate.
pub(super) fn certificates(value: &str) -> Option<Vec<String>> {
    let mut pems = Vec::new();
    for part in value.split(',') {
        let body: String = part
            .replace("\\n", "\n")
            .replace("-----BEGIN CERTIFICATE-----", "")
            .replace("-----END CERTIFICATE-----", "")
            .chars()
            .filter(|c| !c.is_whitespace())
            .collect();
        if body.is_empty() {
            continue;
        }
        let der = STANDARD.decode(&body).ok()?;
        x509_parser::parse_x509_certificate(&der).ok()?;
        let lines: Vec<&str> = body
            .as_bytes()
            .chunks(64)
            .map(|c| std::str::from_utf8(c).unwrap_or_default())
            .collect();
        pems.push(format!(
            "-----BEGIN CERTIFICATE-----\n{}\n-----END CERTIFICATE-----",
            lines.join("\n")
        ));
    }
    (!pems.is_empty()).then_some(pems)
}
