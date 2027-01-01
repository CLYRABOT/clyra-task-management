//! Personal appearance settings (`preferences.ts` in `packages/domain`), stored on the user so
//! they follow a person across devices.

use serde_json::{Map, Value, json};

use crate::shared::string_enum;

string_enum!(
    /// Light, dark, or whatever the system uses.
    Appearance {
        Light = "light",
        Dark = "dark",
        System = "system",
    }
);

string_enum!(
    /// The accent colour.
    Accent {
        Neutral = "neutral",
        Blue = "blue",
        Violet = "violet",
        Rose = "rose",
        Orange = "orange",
        Green = "green",
        Teal = "teal",
    }
);

string_enum!(
    /// How much room lists and rows take.
    Density {
        Comfortable = "comfortable",
        Compact = "compact",
    }
);

string_enum!(
    /// The app's layout.
    Layout {
        Modern = "modern",
        Classic = "classic",
    }
);

string_enum!(
    /// The interface font.
    Font {
        Inter = "inter",
        Geist = "geist",
        GeistMono = "geist-mono",
        JetbrainsMono = "jetbrains-mono",
        SourceSerif4 = "source-serif-4",
        Literata = "literata",
    }
);

/// The longest sidebar team order a person can save.
pub const TEAM_ORDER_MAX: usize = 1000;

/// Every appearance setting.
#[expect(
    clippy::struct_excessive_bools,
    reason = "independent on/off settings, stored as the booleans they are in JSON"
)]
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Preferences {
    pub appearance: Appearance,
    pub accent: Accent,
    pub density: Density,
    pub layout: Layout,
    pub font: Font,
    /// Show people by full name (true) or by username.
    pub full_names: bool,
    /// The person's order of "Your teams" in the sidebar (T13), by team id, as they sent it.
    pub team_order: Vec<String>,
    /// Documents (DOC19): colour document text by who wrote it.
    pub document_authors: bool,
    /// Documents (DOC10): the "Pinned documents" explainer on Recent was dismissed.
    pub document_pins_hint_dismissed: bool,
    /// Copying an issue's git branch name also starts it.
    pub branch_copy_starts: bool,
}

impl Default for Preferences {
    fn default() -> Self {
        Self {
            appearance: Appearance::System,
            accent: Accent::Blue,
            density: Density::Comfortable,
            layout: Layout::Modern,
            font: Font::Inter,
            full_names: true,
            team_order: Vec::new(),
            document_authors: false,
            document_pins_hint_dismissed: false,
            branch_copy_starts: false,
        }
    }
}

fn text<T>(o: &Map<String, Value>, key: &str, parse: fn(&str) -> Option<T>) -> Option<T> {
    o.get(key).and_then(Value::as_str).and_then(parse)
}

fn flag(o: &Map<String, Value>, key: &str) -> Option<bool> {
    o.get(key).and_then(Value::as_bool)
}

fn team_order(o: &Map<String, Value>) -> Option<Vec<String>> {
    let list = o.get("teamOrder")?.as_array()?;
    if list.len() > TEAM_ORDER_MAX {
        return None;
    }
    list.iter()
        .map(|v| v.as_str().filter(|s| is_uuid(s)).map(str::to_owned))
        .collect()
}

impl Preferences {
    /// Stored settings. A row may predate a setting or hold a value since removed, so each one
    /// that doesn't read falls back to its default on its own.
    pub fn read(raw: Option<&Value>) -> Self {
        let d = Self::default();
        let Some(Value::Object(o)) = raw else {
            return d;
        };
        Self {
            appearance: text(o, "appearance", Appearance::parse).unwrap_or(d.appearance),
            accent: text(o, "accent", Accent::parse).unwrap_or(d.accent),
            density: text(o, "density", Density::parse).unwrap_or(d.density),
            layout: text(o, "layout", Layout::parse).unwrap_or(d.layout),
            font: text(o, "font", Font::parse).unwrap_or(d.font),
            full_names: flag(o, "fullNames").unwrap_or(d.full_names),
            team_order: team_order(o).unwrap_or(d.team_order),
            document_authors: flag(o, "documentAuthors").unwrap_or(d.document_authors),
            document_pins_hint_dismissed: flag(o, "documentPinsHintDismissed")
                .unwrap_or(d.document_pins_hint_dismissed),
            branch_copy_starts: flag(o, "branchCopyStarts").unwrap_or(d.branch_copy_starts),
        }
    }

    /// The settings as stored and returned.
    pub fn to_json(&self) -> Value {
        json!({
            "appearance": self.appearance.as_str(),
            "accent": self.accent.as_str(),
            "density": self.density.as_str(),
            "layout": self.layout.as_str(),
            "font": self.font.as_str(),
            "fullNames": self.full_names,
            "teamOrder": self.team_order,
            "documentAuthors": self.document_authors,
            "documentPinsHintDismissed": self.document_pins_hint_dismissed,
            "branchCopyStarts": self.branch_copy_starts,
        })
    }
}

/// Whether `s` passes Zod's `z.uuid()`: hyphenated hex in either case, with an RFC 9562 version
/// (1 to 8) and variant, or the nil and max ids.
pub fn is_uuid(s: &str) -> bool {
    if s == "00000000-0000-0000-0000-000000000000" || s == "ffffffff-ffff-ffff-ffff-ffffffffffff" {
        return true;
    }
    let b = s.as_bytes();
    let shape = b.len() == 36
        && b.iter().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                *c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        });
    shape && (b'1'..=b'8').contains(&b[14]) && b"89abAB".contains(&b[19])
}
