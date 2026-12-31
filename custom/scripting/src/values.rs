//! Shared, deterministic wire format for the Lua VM and the desktop store.
//! Compact UTF-8 JSON with ASCII keys in byte order. Keep the JavaScript
//! boundary (runtime/values.mjs) in sync. No arrays, floats or nested values.
use serde::{Deserialize, Serialize, de};
use std::collections::BTreeMap;

const MAX_KEYS: usize = 512;
pub const MAX_BYTES: usize = 128 * 1024;
const SAFE_INTEGER: i64 = 9_007_199_254_740_991;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(untagged)]
pub enum Scalar {
    Flag(bool),
    Integer(i64),
    Text(String),
}

impl Scalar {
    pub fn valid(&self) -> bool {
        match self {
            Self::Integer(n) => (-SAFE_INTEGER..=SAFE_INTEGER).contains(n),
            Self::Text(s) => s.len() <= 512 && !s.chars().any(char::is_control),
            Self::Flag(_) => true,
        }
    }
}

pub fn key(name: &str) -> bool {
    name.len() <= 32
        && name.as_bytes().first().is_some_and(u8::is_ascii_alphabetic)
        && name.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_')
}

#[derive(Clone, Debug, Default, PartialEq, Eq, Serialize)]
#[serde(transparent)]
pub struct Values(BTreeMap<String, Scalar>);

impl<'de> Deserialize<'de> for Values {
    fn deserialize<D: de::Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct Visitor;
        impl<'de> de::Visitor<'de> for Visitor {
            type Value = Values;
            fn expecting(&self, out: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
                out.write_str("a saved-values object")
            }
            fn visit_map<A: de::MapAccess<'de>>(self, mut map: A) -> Result<Values, A::Error> {
                let mut out = Values::default();
                while let Some((k, v)) = map.next_entry::<String, Scalar>()? {
                    if !key(&k)
                        || !v.valid()
                        || out.0.len() == MAX_KEYS
                        || out.0.insert(k, v).is_some()
                    {
                        return Err(de::Error::custom(
                            "Invalid, repeated or excessive saved value",
                        ));
                    }
                }
                out.encode().map_err(de::Error::custom)?;
                Ok(out)
            }
        }
        d.deserialize_map(Visitor)
    }
}

impl Values {
    pub fn parse(raw: &str) -> Result<Self, &'static str> {
        if raw.len() <= MAX_BYTES
            && let Ok(values) = serde_json::from_str::<Self>(raw)
            && values.encode()? == raw
        {
            return Ok(values);
        }
        Err("Invalid or noncanonical campaign values")
    }

    pub fn encode(&self) -> Result<String, &'static str> {
        let text = serde_json::to_string(self).map_err(|_| "Cannot encode campaign values")?;
        if text.len() > MAX_BYTES || self.0.len() > MAX_KEYS {
            return Err("Keep campaign values within 512 keys and 131072 UTF-8 bytes");
        }
        Ok(text)
    }

    pub fn get(&self, name: &str) -> Option<&Scalar> {
        self.0.get(name)
    }

    pub fn merge(&mut self, edits: BTreeMap<String, Scalar>) -> Result<(), &'static str> {
        if edits.is_empty() {
            return Ok(());
        }
        if edits.iter().any(|(k, v)| !key(k) || !v.valid()) {
            return Err("Invalid campaign value");
        }
        let mut next = self.clone();
        next.0.extend(edits);
        next.encode()?;
        *self = next;
        Ok(())
    }
}
