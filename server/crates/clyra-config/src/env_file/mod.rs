//! A `.env` file, read the way Node's `--env-file-if-exists` reads it, so both servers start from
//! the same file in development. Variables already in the process environment win over the file.

use std::path::Path;

use crate::env::Source;

/// What follows the end of the current line.
fn next_line(s: &str) -> &str {
    s.split_once('\n').map_or("", |(_, rest)| rest)
}

/// The variables in an env file's text: `KEY=value` lines, `#` comments, an optional `export `,
/// and values in single, double or backtick quotes (which may span lines; double quotes expand
/// `\n`). An unquoted value ends at ` #`.
pub fn parse_env_file(text: &str) -> Source {
    let mut out = Source::new();
    let mut rest = text;
    loop {
        rest = rest.trim_start();
        if rest.is_empty() {
            return out;
        }
        let line = rest.split('\n').next().unwrap_or(rest);
        let Some(eq) = line.find('=').filter(|_| !line.starts_with('#')) else {
            rest = next_line(rest);
            continue;
        };
        let key = line[..eq].trim();
        let key = key.strip_prefix("export ").unwrap_or(key).trim();
        let after = rest[eq + 1..].trim_start_matches([' ', '\t']);
        let quote = after
            .chars()
            .next()
            .filter(|c| matches!(c, '"' | '\'' | '`'));
        let closed = quote.and_then(|q| after[1..].find(q).map(|end| (q, end)));
        let value = if let Some((q, end)) = closed {
            let body = &after[1..=end];
            rest = next_line(&after[end + 2..]);
            if q == '"' {
                body.replace("\\n", "\n")
            } else {
                body.to_owned()
            }
        } else {
            let line = after.split('\n').next().unwrap_or(after);
            rest = next_line(after);
            line.split(" #").next().unwrap_or("").trim().to_owned()
        };
        if !key.is_empty() {
            out.insert(key.to_owned(), value);
        }
    }
}

/// The process environment over the file's variables. A missing file is no file.
pub fn environment_with_file(path: &Path) -> std::io::Result<Source> {
    let mut source = match std::fs::read_to_string(path) {
        Ok(text) => parse_env_file(&text),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => Source::new(),
        Err(err) => return Err(err),
    };
    source.extend(std::env::vars());
    Ok(source)
}
