//! Only a fixed list of icons can be supplied. Every command in a
//! filtered card must already exist on the original engine card.
use super::Document;
use mlua::Error;
use serde::{
    Deserialize, Deserializer, Serialize,
    de::{MapAccess, Visitor},
};
use std::collections::{BTreeMap, BTreeSet};

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct Card {
    pub keep: Vec<u16>,
}

#[derive(Default, Clone, Debug, Serialize)]
#[serde(transparent)]
pub struct Cards(pub BTreeMap<u16, Card>);

impl Cards {
    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }
}

impl<'de> Deserialize<'de> for Cards {
    fn deserialize<D: Deserializer<'de>>(d: D) -> Result<Self, D::Error> {
        struct ByUnit;
        impl<'de> Visitor<'de> for ByUnit {
            type Value = Cards;
            fn expecting(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
                f.write_str("a command card object keyed by unit type")
            }
            fn visit_map<A: MapAccess<'de>>(self, mut rows: A) -> Result<Self::Value, A::Error> {
                use serde::de::Error;
                let mut cards = BTreeMap::new();
                while let Some((key, card)) = rows.next_entry::<String, Card>()? {
                    let id = key
                        .parse::<u16>()
                        .ok()
                        .filter(|id| *id < 228 && id.to_string() == key)
                        .ok_or_else(|| {
                            A::Error::custom("Expected a unit type from 0 through 227")
                        })?;
                    if card.keep.len() > 64
                        || card.keep.iter().collect::<BTreeSet<_>>().len() != card.keep.len()
                    {
                        return Err(A::Error::custom(
                            "Use at most 64 distinct command icons per type",
                        ));
                    }
                    if cards.insert(id, card).is_some() {
                        return Err(A::Error::custom("Duplicate command card"));
                    }
                }
                Ok(Cards(cards))
            }
        }
        d.deserialize_map(ByUnit)
    }
}

impl Document {
    pub(super) fn check_cards(&self) -> mlua::Result<()> {
        if self.needs("commands") == self.commands.is_empty() {
            return Err(Error::runtime(
                "Declare commands and its capability together",
            ));
        }
        Ok(())
    }
}
