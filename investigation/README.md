# Investigations

For the current launcher, start with the [architecture](../docs/ARCHITECTURE.md), [gameplay audit](../docs/AUDIT.md) and [Windows build guide](../windows/README.md). The reports here describe specific experiments and earlier designs. Open the HTML files locally to use their interactive tables.

| Question | Report and supporting files |
| --- | --- |
| What happens when a map exceeds 256 tiles on either axis? | [Map limits on build 13515 and reproduction steps](large-maps/README.md) |
| What could the offline probe find in the two game executables? | [Build 13515 findings and reproduction steps](probe/README.md), [Rust probe](probe/src/main.rs) and [campaign table comparison](probe/link_campaign.py) |
| What changed between campaign packs v1.2.2 and v1.2.3.35? | [Original comparison](campaign/SC1-coop-audit.html) and [map inventory](campaign/SC1-map-comparison.csv) |
| How did the first campaign planner handle branches? | [Initial design](campaign/SC1-native-first-pass.html) and [interactive preview of all 100 simulated decisions](campaign/route-preview.html) |

Keep each experiment with its reproduction steps and compact results. Use [evidence/](../evidence/) for inputs and measurements that the launcher or repeatable audits use. Keep game files, private captures and local builds in the ignored `local/` directory.
