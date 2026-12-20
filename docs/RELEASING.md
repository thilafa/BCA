# Releasing BCA

BCA ships as an unsigned, per-user Windows x64 installer (`BCA-Setup-<version>.exe`) attached to a GitHub
Release of `thilafa/BCA`. A release is made by merging a version bump to `main` (the workflow tags it) or by pushing a
version tag; the workflow does the rest.

## Steps

0. Check the telemetry schema still matches the game. Each [Star Citizen SDK](https://github.com/cig-oss/starcitizen-sdk)
   release matches one game version (`SDK_VERSION.md`). If the game patch you release for has a newer SDK release,
   copy its `crates/sc-telemetry-proto/proto/sc/game/telemetry/v1/*.proto` and `LICENSE` over
   `src/core/telemetry/proto/`, update the commit and game version in `src/core/telemetry/proto/README.md`,
   `SCHEMA_SOURCE` (`src/core/telemetry/schema.ts`) and `THIRD_PARTY_NOTICES.md`, and run the tests. A new package
   version (`sc.game.telemetry.v2`) breaks clients and needs code changes. The release notes say which game version
   the release was checked against, that BCA is unofficial and independent of RSI and Cloud Imperium Games, what the
   telemetry feature does with the player's data (README § Privacy and security) and where to ask for support.
1. Set the new version in `package.json` (and `package-lock.json`), for example `npm version 0.2.0 --no-git-tag-version`.
2. Commit it and merge it to `main`. The release workflow sees `package.json` change on `main`, creates the tag
   `v<version>` on that commit when it does not exist yet, and releases it in the same run. No one has to push a tag,
   so a session that may push branches but not tags (Claude on the web) can release too.
3. Or tag a commit yourself and push the tag (the workflow then releases that tag; a bump on `main` whose tag already
   exists releases nothing):
   ```
   git tag v0.2.0
   git push origin v0.2.0
   ```
   The tag must be `v` plus the exact `package.json` version; the workflow fails otherwise.

## What the workflow does

`.github/workflows/release.yml` runs on every pushed `v*` tag and on every push to `main` that changes `package.json`.
Its `tag` job (Ubuntu) picks the tag: the pushed one, or for a `main` push `v<package.json version>`, which it creates
and pushes with `GITHUB_TOKEN` when it is new (when it already exists, nothing is released). A tag pushed with
`GITHUB_TOKEN` starts no other workflow run, so a release never runs twice. The `release` job then checks out that tag,
on `windows-latest` with Node 24:

1. `npm ci`
2. checks the tag matches the `package.json` version
3. `npm run fetch:ocr` (downloads the pinned, SHA-256-checked OCR models from their official sources)
4. `npm test` and `npm run typecheck`
5. `node scripts/check-ocr-models.mjs`, then `npx electron-vite build`
6. `npx electron-builder --win --publish never`, which packages the app (`dist/win-unpacked`) with the installer target, so
   electron-builder writes `resources/app-update.yml` (the throwaway installer it also makes is not published)
7. `node scripts/check-packaged-deps.mjs --require-update-config`, which runs that `BCA.exe` as Node (no window) and fails
   unless it loads every runtime package from inside `app.asar`, creates the LAN certificate authority, and
   `resources/app-update.yml` exists and names `github` `thilafa/BCA`
8. creates the DRAFT GitHub Release for the tag first, if none exists yet, so electron-builder's upload lands in one draft
   instead of being split across two
9. `npx electron-builder --win --prepackaged dist/win-unpacked --publish always`, which builds the installer from
   that same checked folder, uploads the installer, its blockmap
   and `latest.yml` to that draft

It needs no secrets: it uses the `GITHUB_TOKEN` that Actions provides, and only the release job has
`contents: write`. A failing test, typecheck or packaged-dependency check stops the run before anything is
published. Locally, `npm run dist` and `npm run dist:dir` run the same check afterwards (`postdist` hooks; only `dist`
passes `--require-update-config`).

**No `app-update.yml`, no updates.** electron-builder writes `resources/app-update.yml` only when the build includes an
installer (nsis) target. A `--dir` build, or one made with `--prepackaged`, carries no such file, and the installed app
can never auto-update: electron-updater fails with `ENOENT ... app-update.yml` and Settings shows UPDATES UNAVAILABLE.
The 0.2.0 to 0.3.0 installers were built that way and lack the file, so those installs must install the next version by
hand once; from then on updates work.

## Publish the draft (manual step)

The release is created as a draft (`releaseType: draft` in `electron-builder.yml`) so you can review it first.
Open the repository's Releases page, check the draft for the tag (installer, blockmap, `latest.yml`), and click
"Publish release". Auto-update only picks up PUBLISHED releases: until you publish, installed apps see nothing.

## Unsigned installer

The installer is not code-signed, so Windows SmartScreen shows "Windows protected your PC" on first run.
Choose "More info", then "Run anyway". The installer is per-user and asks for no administrator rights.
Its "Choose Installation Options" page offers "Only for me" (selected) and "Anyone who uses this computer (all
users)", which is disabled and marked "(must run as admin)": keep "Only for me". A per-machine install happens only when the installer itself
was started as administrator, and every later update would then ask for administrator rights too.

## How auto-update picks it up

Installed copies check the repository's latest GitHub Release (`latest.yml`) with electron-updater, download
the new installer in the background, and show "UPDATE READY - RESTART TO APPLY". The app never restarts by
itself, so a run in progress is not interrupted; restart when you choose. To check without waiting for the next
scheduled check, use Settings › About › CHECK FOR UPDATES, which runs a check now, on the PC only.

The repository is public (made public on 2026-11-26), which anonymous update checks need. If it were private,
or the machine offline, the app would show "UPDATES UNAVAILABLE" and keep working.

## Before publishing a release

The repository is public, so every commit on every branch is visible. Before tagging, scan the WHOLE history:

```
node scripts/check-public-ready.mjs path/to/forbidden-strings.txt
```

- The forbidden-strings file holds one string per line (your handle, account and character ids, anything that must
  not appear). Keep it OUTSIDE the repository or untracked; never commit it. Omit it to run the pattern checks only.
- It checks every blob reachable from any branch, tag or stash for API keys (`sk-ant-`, `sk-`, `AKIA`),
  private key blocks, `.env` files, raw Game.log content outside `tests/fixtures/logs`, committed images (only
  `tests/fixtures/ocr/contract-sample.png`, `docs/design/mockups/**`, the README screenshots in `docs/images/readme/`
  (PNG or WebP, made-up data only) and the app icons are allowed) and your strings.
- A finding prints the file, commit, rule and a masked preview, never the secret itself. Exit code 1 means stop: fix
  it (a history rewrite if it is already committed) before releasing.

## After releasing

- The FIRST real update must be verified by hand: install the previous version, publish the new tag, let the
  installed app find it, RESTART it, confirm your data survived the update, and confirm the new version starts.
- Reload any second-screen devices after upgrading, so they load the new client instead of a cached one.
- The UNDO history does not survive a restart, including the restart that applies an update.
- No downgrade across state schema 4 (runs and history, Polish 4): an older BCA cannot read a v4 `state.json` and
  moves it aside as `state.json.bad` (kept, not lost); `history.json` is left as it is.
