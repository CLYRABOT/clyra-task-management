//! Helpers for the domain modules.

/// A closed set of values stored and sent as strings: `parse` reads the stored text (None for a
/// value this build doesn't know), `as_str` writes it, and `ALL` lists every value in order.
macro_rules! string_enum {
    ($(#[$meta:meta])* $name:ident { $($(#[$vmeta:meta])* $variant:ident = $text:literal),+ $(,)? }) => {
        $(#[$meta])*
        #[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
        pub enum $name {
            $($(#[$vmeta])* $variant),+
        }

        impl $name {
            pub const ALL: &'static [Self] = &[$(Self::$variant),+];

            pub fn parse(s: &str) -> Option<Self> {
                match s {
                    $($text => Some(Self::$variant),)+
                    _ => None,
                }
            }

            /// A value a person sent, or the message Zod's `z.enum` gives for anything else.
            pub fn parse_input(s: &str) -> Result<Self, String> {
                Self::parse(s).ok_or_else(|| {
                    let options: Vec<String> =
                        Self::ALL.iter().map(|v| format!("\"{}\"", v.as_str())).collect();
                    format!("Invalid option: expected one of {}", options.join("|"))
                })
            }

            pub fn as_str(self) -> &'static str {
                match self {
                    $(Self::$variant => $text),+
                }
            }
        }

        impl std::fmt::Display for $name {
            fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                f.write_str(self.as_str())
            }
        }
    };
}

pub(crate) use string_enum;
