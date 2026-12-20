# Star Citizen telemetry schema (vendored)

`sc/game/telemetry/v1/api.proto` and `sc/game/telemetry/v1/types.proto` are unchanged copies of the schema files in
CIG's Star Citizen SDK:

| Item | Value |
|---|---|
| Source | https://github.com/cig-oss/starcitizen-sdk, `crates/sc-telemetry-proto/proto/` |
| Commit | `6142464dc436238ea2b69ba714de5605272742ea` (2026-12-18) |
| Game version (`SDK_VERSION.md`) | Star Citizen Alpha 5.0.0 |
| Schema package | `sc.game.telemetry.v1` |
| Licence | Star Citizen Developer Terms and Licence, in [LICENSE](LICENSE) |

Copyright Cloud Imperium Games. BCA has not changed these files. BCA is an unofficial community tool, independent of
and not endorsed or supported by Roberts Space Industries or Cloud Imperium Games.

To update: copy both files from the SDK release that matches the game version, update the commit and game version
here and in `SCHEMA_SOURCE` (`src/core/telemetry/schema.ts`), and run the tests.
