//! Filters accept only icons already on a card. The optional fixed production
//! experiment moves one stock train row. It accepts no user-provided rows.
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
        if self.needs("barracks-vulture") && !self.commands.is_empty() {
            return Err(Error::runtime(
                "Test barracks-vulture separately from command card filters",
            ));
        }
        if self.needs("commands") == self.commands.is_empty() {
            return Err(Error::runtime(
                "Declare commands and its capability together",
            ));
        }
        Ok(())
    }
}

/// The pinned unit requirements begin with Marine, Ghost and Vulture.
/// Match the complete Vulture entry including its two stock conditions.
pub fn stock_vulture(words: &[u16]) -> bool {
    words == [2, 0xff02, 113, 0xff05, 0xff08, 0xffff]
}

/// Use a vacant production slot. The bottom row is reserved for building
/// controls including rally, lift and cancel. Conditional rows share slots.
pub fn vulture_slot(barracks: &[(u16, u16)], factory: &[(u16, u16)]) -> Option<(usize, u16)> {
    if barracks.is_empty()
        || barracks.len() >= 64
        || factory.len() < 2
        || factory.len() > 64
        || barracks
            .iter()
            .chain(factory)
            .any(|r| !(1..=9).contains(&r.0))
        || !barracks.iter().any(|r| r.1 == 0)
        || barracks.iter().any(|r| r.1 == 2)
        || !factory.iter().any(|r| r.1 == 3)
    {
        return None;
    }
    let mut matches = factory.iter().enumerate().filter(|(_, r)| r.1 == 2);
    let (index, row) = matches.next()?;
    if matches.next().is_some() || row.0 > 6 {
        return None;
    }
    let position = [5, 6, 4, 3, 2, 1]
        .into_iter()
        .find(|pos| !barracks.iter().any(|r| r.0 == *pos))?;
    Some((index, position))
}
