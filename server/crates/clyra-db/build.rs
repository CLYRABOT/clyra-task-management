//! Builds the Drizzle migrations into the binary: one entry per journal row, in journal order,
//! with the SQL file's text. The files stay where `pnpm db:generate` writes them until R10.

use std::fmt::Write as _;
use std::path::PathBuf;

fn main() {
    let manifest = PathBuf::from(std::env::var("CARGO_MANIFEST_DIR").expect("set by cargo"));
    let drizzle = manifest.join("../../../packages/db/drizzle");
    let journal_path = drizzle.join("meta/_journal.json");
    println!("cargo:rerun-if-changed={}", drizzle.display());
    println!("cargo:rerun-if-changed={}", journal_path.display());

    let journal = std::fs::read_to_string(&journal_path).expect("the Drizzle journal is readable");
    let journal: serde_json::Value = serde_json::from_str(&journal).expect("the journal is JSON");
    let entries = journal["entries"]
        .as_array()
        .expect("the journal lists its entries");

    let mut out = String::from("&[\n");
    for e in entries {
        let tag = e["tag"].as_str().expect("each entry has a tag");
        let when = e["when"].as_i64().expect("each entry has a timestamp");
        let file = drizzle
            .join(format!("{tag}.sql"))
            .canonicalize()
            .expect("the migration exists");
        println!("cargo:rerun-if-changed={}", file.display());
        writeln!(
            out,
            "    Migration {{ tag: {tag:?}, when: {when}, sql: include_str!({:?}) }},",
            file.display().to_string()
        )
        .expect("writing to a String");
    }
    out.push(']');
    let dest = PathBuf::from(std::env::var("OUT_DIR").expect("set by cargo")).join("migrations.rs");
    std::fs::write(dest, out).expect("OUT_DIR is writable");
}
