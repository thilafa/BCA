# Third-Party Notices

The npm packages that ship inside the installer, with their license texts, are listed in the generated "Bundled open-source packages" section that BCA shows under About > THIRD-PARTY NOTICES (it is produced when BCA is built).

## Certificate libraries (LAN HTTPS)

The local certificate authority for tablets (`src/main/tls.ts`) uses `@peculiar/x509`, `@peculiar/asn1-x509` and
`@peculiar/asn1-schema` (MIT, Peculiar Ventures), with their runtime dependencies `@peculiar/asn1-*` and
`@peculiar/utils` (MIT), `asn1js` (BSD-3-Clause), `tsyringe` (MIT) and `tslib` (0BSD). They ship as npm packages, so
their license texts are in the generated list described above.

## koffi (capture hotkey)

The capture hotkey reads the keyboard's key state with the Windows `GetAsyncKeyState` function
(`src/main/capture/keyState.ts`) through `koffi` (MIT, Niels Martignène) and its prebuilt native module
`@koromix/koffi-win32-x64` (MIT). They ship as npm packages, so their license terms are in the generated list described
above.

## Star Citizen telemetry schema

`src/core/telemetry/proto/sc/game/telemetry/v1/api.proto` and `types.proto` describe the game's local telemetry
service. They are unchanged copies of the schema in Cloud Imperium Games' Star Citizen SDK
(https://github.com/cig-oss/starcitizen-sdk, commit `6142464dc436238ea2b69ba714de5605272742ea`, game version Star
Citizen Alpha 5.0.0; see `src/core/telemetry/proto/README.md`). Copyright Cloud Imperium Games. They are used under
the Star Citizen Developer Terms and Licence, whose text is below. BCA has not changed them. The schema is read with
`protobufjs` (BSD-3-Clause, protobuf.js authors), which ships in the installer: its license text, and that of its
dependency `long` (Apache-2.0), appear in the generated list described above.

BCA is an unofficial community tool, independent of and not endorsed or supported by Roberts Space Industries or
Cloud Imperium Games.

### Star Citizen Developer Terms and Licence

Source: https://github.com/cig-oss/starcitizen-sdk (file `LICENSE`)

Star Citizen Developer Terms and Licence

You may use, adapt and share these tools for free, non-commercial Star Citizen projects. Sections 4–5 apply only to developers connecting tools to the game. Only contributors need to sign the separate Contributor Agreement on the last page.

1. Software and documentation

“RSI” means Roberts Space Industries LLC for US residents and Roberts Space Industries International Limited for everyone else. For organisations, use the principal place of business. You must have authority to act for any organisation you represent.

This source-available licence covers designated code, examples, documentation and builds of the Star Citizen SDK, Telemetry Viewer, Reference Docs and StarDeck. You accept the applicable sections 1–8 by selecting “I agree” or exercising these rights after notice. Browsing alone does not count.

RSI grants you a worldwide, non-exclusive, royalty-free, non-transferable copyright and database licence to install, run, copy, study, test, adapt, translate, compile and distribute these materials in source or compiled form, with or without changes. You may incorporate them in your own tools and work offline. Use the materials and adaptations only for Star Citizen. Use in another title, including Squadron 42, or in a general-purpose product needs RSI’s prior written permission.

Include this licence and required notices with every copy. Identify changes. Recipients take their licence directly from RSI. Do not sublicense RSI materials or impose conflicting restrictions. You own your additions and may keep their source private. RSI and its licensors reserve other rights. No express patent licence is granted. Third-party terms, statutory rights and hosting rights remain unaffected.

2. Free access and donations

Keep the tools, documentation, applications and all features free. No fees, advertising, sponsorship, paywalls, paid bundles or tied purchases. Compatibility with a separately purchased game, device or platform is allowed. Any commercial use needs RSI’s prior written agreement.

You may accept voluntary donations outside RSI services to develop or maintain tools, code and documentation, including offline. Name the recipient. Explain that RSI neither collects nor endorses donations. Give donors no benefits, including early access or priority support. This exception to RSI’s fandom guidance covers only these projects.

3. Branding and artwork

Use your own name and branding. Describe compatibility in plain text. Mark public forks as unofficial. Make clear on community releases that your project is independent and neither endorsed nor supported by RSI or Cloud Imperium Games.

No game artwork or logos are licensed except as expressly stated here. In an official StarDeck build distributed by RSI, you may install, cache and display only the icons listed as “StarDeck action icon” in its manifest, solely on each assigned control and its configuration preview for the documented Star Citizen action. Proportionate scaling is allowed.

Do not extract for reuse, modify, redistribute or use icons to raise funds. Keep them out of repositories, forks, community builds and hardware bundles. Any other asset or use needs RSI’s written permission. For legal or security reasons RSI may withdraw icons by notice, allowing reasonable replacement time where practicable.

Connecting to Star Citizen

These two sections apply when you develop, test, distribute or operate a tool that connects to Star Citizen, even if you distribute it without connecting yourself. Players using a finished tool do not need to register as developers.

4. Approved interfaces and player control

You must be at least 18 and of legal age where you live. Accept these terms before integrating. Where an account is needed, use your own valid RSI account in good standing. Never collect players’ passwords or share credentials.

RSI gives you limited, worldwide, non-exclusive, non-transferable, royalty-free permission to build, test, distribute and operate free Star Citizen integrations through interfaces RSI expressly designates for third-party use. Follow the published limits, fields, purposes and commands for each version. RSI authorises players to use compliant tools through those interfaces. Players still need their own right to access the game.

The player controls each action. Display only permitted data to the player it concerns. Send only documented commands that the player deliberately initiates, including through a physical button or accessible input. A display may update automatically in response to telemetry. That update must never trigger a gameplay action.

Do not automate gameplay, use bots or prohibited macros, change game files or game state directly, bypass security, intercept communications, scrape services, connect to unofficial servers or access hidden data or other players’ information. Do not overload services, distribute malware, interfere with players or enable gambling, betting, lotteries or raffles.

Before installation, explain what the tool does, its limitations and how it uses data. Give a support and privacy contact. Check third-party rights, comply with applicable law and follow RSI’s Rules of Conduct.

If you send RSI a build for review, RSI and its group may copy, run and assess it free of charge for that review only. Sending a test build gives RSI no right to publish it. Do not post confidential information in a public repository or issue tracker.

5. Player data and security

Process only what the player needs for their chosen function. Keep telemetry on the player’s device and connected local peripherals unless the documentation expressly permits a specific transfer and the player enables it. Do not sell player data, pool telemetry across players, track, profile or re-identify players, or use their data for advertising.

Each party is responsible for its own processing. Explain purposes, recipients, retention and deletion. Establish a lawful basis, obtain required consent and respect individual rights. Put any necessary data processing, joint control and transfer arrangements in place first. See the RSI Privacy Policy for our practices.

Secure stored and transmitted data, restrict access, keep secrets out of public code and client builds, replace compromised keys and fix vulnerabilities promptly. Use multi-factor authentication on administrative accounts where available.

Report incidents privately through RSI Support without undue delay and within 24 hours of becoming aware of an actual or reasonably suspected compromise that puts players, RSI or the game at risk. Contain it, preserve evidence and share known impacts and actions without live credentials. Cooperate with reasonable checks and meet your own reporting duties.

General terms

6. Changes and ending permissions

RSI may change or retire interfaces, fields or commands. We will give advance notice of material changes where practicable. Stop using retired functionality. We may suspend access as reasonably necessary to protect players, security or fair play, investigate breaches or comply with law. Where practicable and lawful, we will explain why, consider your response and restore access once the grounds end.

You may stop at any time. RSI may end affected permissions for material breach uncorrected 30 days after written notice, or immediately on notice for deliberate misuse, unauthorised public distribution of artwork, serious irremediable breach or repeated material breaches. We may close the programme on reasonable advance notice where practicable.

When permission ends, stop the affected use and distribution, remove affected materials you control and revoke relevant credentials. Notify affected users of lost functionality. Loss of interface access alone does not end the software licence. Compliant recipients keep their own rights. Earlier claims, ownership, confidentiality, data, liability and dispute provisions survive as needed.

Protect confidential information received from RSI. Use it only as authorised and share it only on a need-to-know basis under equivalent duties. Lawful disclosures remain protected. Delete it and personal data when no longer needed, subject to lawful retention.

7. Responsibility for loss

RSI gives no assurance of updates, availability, accuracy or compatibility. Consumers retain statutory remedies, including for device damage, and may recover foreseeable losses as required by law. Nothing limits liability for death or personal injury caused by negligence, fraud, fraudulent misrepresentation, wilful misconduct, gross negligence or any non-excludable liability.

Business users only. Subject to these protections, RSI excludes lost profits and indirect or consequential loss. Only for claims under sections 4–5, RSI also excludes lost revenue and business interruption and limits aggregate liability to £1,000 or local equivalent. Where German law applies, these exclusions and cap do not apply. For ordinary negligence, business liability there is limited to foreseeable, typical loss from breach of essential duties, subject to guarantees and mandatory rights.

If you integrate a tool in the course of business, reimburse RSI and its group for reasonable defence costs, final awards and approved settlements on third-party claims to the extent caused by your infringement of intellectual property or unlawful processing of player data. This excludes loss caused by RSI or authorised use of RSI materials. RSI must notify you promptly and let you defend. Neither party may bind the other to a settlement without consent.

8. Which terms apply

These terms prevail only for expressly permitted uses. RSI’s Terms of Service and EULA otherwise govern accounts, purchases and play. California law governs US agreements. The law of England and Wales governs all others. Businesses submit to the exclusive jurisdiction of the courts of Los Angeles County or England and Wales respectively. Mandatory local protections and consumers’ rights to use local courts remain unaffected. Player dispute procedures do not extend to claims solely under these terms.

We will give reasonable advance notice of material changes where practicable. Changes apply on acceptance to future use. Earlier copies retain their licence. Send notices through RSI Support. RSI may use your account or contact details for individual notices.

## SuperCargo

BCA adapts portions of SuperCargo, used under the MIT License.

### Files adapted from SuperCargo

<!-- Filled in by later tasks: one line per adapted file. -->
- `data/reference/locations.json` — from SuperCargo `data/uex/locations.json` (upstream data: UEXcorp, https://uexcorp.space)
- `data/reference/ships.json` — from SuperCargo `data/uex/ships.json` (upstream data: UEXcorp, https://uexcorp.space)
- `data/reference/commodities.json` — from SuperCargo `data/uex/commodities.json` (upstream data: UEXcorp, https://uexcorp.space)
- `src/core/data/reference.ts` and `src/core/data/load.ts` — data shapes and city list adapted from SuperCargo `src/shared/uexMap.ts` and `src/renderer/src/state/route.ts`
- `src/core/data/match.ts` — `normalize`, `similarity` and the match loop adapted from SuperCargo `src/shared/fuzzy.ts`
- `src/core/plan/boxes.ts` — `splitIntoBoxes` adapted from SuperCargo `src/shared/box.ts` (`calculateBoxes`)
- `src/core/plan/travel.ts` — `travelMatrix` adapted from SuperCargo `src/renderer/src/state/route.ts` (`buildDistMatrix`, `gatewaysBySystem`, `groupCost`)
- `src/core/plan/route.ts` — `solveRoute` adapted from SuperCargo `src/shared/route.ts` (`solveExact`, `greedyFrom`, `localSearch`, `planManual`)
- `src/core/log/parser.ts` — adapted from SuperCargo `src/main/logParser.ts`
- `src/core/log/markerResolve.ts` — `locationAt` (marker Z join) and `soleMarker` (single-slot rule) adapted from SuperCargo `src/shared/markerResolve.ts` (`locationByZ`, `resolvePickups`, `pickupFill`)
- `src/core/log/title.ts` — adapted from SuperCargo `src/shared/contract.ts` (`cleanTitle`, `hasBlueprintMarker`, `parseContractTitle`, `isHaulingContract`)
- `src/main/logWatcher.ts` — adapted from SuperCargo `src/main/logWatcher.ts`
- `src/main/installDetect.ts` — adapted from SuperCargo `src/main/installDetect.ts`
- `src/main/capture/capture.ts` and `src/main/capture/cropMath.ts` — game-window capture with display fallback, `isMostlyBlack`, display keys and crop math adapted from SuperCargo `src/main/capture.ts`
- `scripts/gen-hold-data.mjs` and `src/core/hold/grids.ts` — adapted from SuperCargo `scripts/gen-cargo-grids.mjs` and `src/shared/cargoGrids.ts` (`gridsFor`, `deriveExit`, `deriveFloor`)
- `data/reference/cargo-grids.json` — generated by `scripts/gen-hold-data.mjs` from SuperCargo `scripts/data/sccargo-ships.json` (upstream data: sc-cargo.space, credit to Ratjack) with `scripts/data/datamine-grids.json` as fallback (upstream data: scunpacked datamine)
- `data/reference/grid-faces.json` — from SuperCargo `data/uex/grid-faces.json` (authored per-bay exit/floor markup)
- `src/core/hold/boxGeometry.ts` — `BOX_DIMS` from SuperCargo `src/shared/boxGeometry.ts`
- `src/core/hold/frame.ts`, `src/core/hold/rules.ts`, `src/core/hold/spots.ts`, `src/core/hold/seat.ts` and `src/core/hold/planner.ts` — `planHold` and the helpers it needs, adapted from SuperCargo `src/shared/hold.ts`
- `src/main/reader/paddleParse.ts` — the lenient reward label, slash look-alikes, the "<destination>: <done>/<total> SCU" list format, the "or smaller" box size and pickups grouped by commodity adapted from SuperCargo `src/shared/ocrParse.ts` (`parseOcrText`, `parseReward`)
- `src/client/components/hold/holdGeometry.ts`, `BayShell.tsx` and `BoxMesh.tsx` — `bayTransform`/`boxWorldPosition` (`center`, `bayRot`), the bay shell and the box block adapted from SuperCargo `src/renderer/src/pages/CargoGridPage.tsx` (`center`, `bayRot`, `GridShell`, `Box`)

### SuperCargo license

MIT License

Copyright (c) 2026 Travis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## starmap.space

`data/reference/bodies.json` holds planet, moon, star and jump-point positions and radii (metres, in-game system frame) derived by
`scripts/fetch-bodies.mjs` from the starmap.space object-container API (https://starmap.space/api/v4/oc/index.php, docs
https://starmap.space/api/docs.php). The script runs at build time only, one request per system with the User-Agent `BCA-data-script`,
and the app never calls the API. The derived file carries the fetch date in its `source` header. Data: starmap.space.

starmap.space states no license for this JSON and does not require attribution; reuse has not yet been confirmed with the maintainer.
The owner will ask the maintainer to confirm it in writing (open item).

`data/reference/body-parents.json` is BCA's own table of which moon orbits which planet. Only facts are recorded (for example, Pyro IV is a
moon of Pyro V); they were cross-checked on 2026-11-26 against the Star Citizen Wiki pages https://starcitizen.tools/Stanton_system, /Pyro_system and /Nyx_system. No wiki text or data file is copied.

## Ship flight data (data/reference/ship-speeds.json)

Per-ship SCM, boost and NAV speeds and game class names are generated at data-refresh time by
`scripts/fetch-ship-speeds.mjs` from the Star Citizen Wiki API (https://api.star-citizen.wiki, index endpoint
`/api/v2/vehicles`), game version 4.10.3-LIVE.13165946, fetched on 2026-12-05. The script runs by hand only, with the
User-Agent `BCA-data-script`, and the app never calls the API; the derived file carries the game version and the fetch
date in its header. Credit: api.star-citizen.wiki, maintained by the Star Citizen Wiki community
(https://starcitizen.tools). API software: MIT, https://github.com/StarCitizenWiki/API. The API's stated usage terms
are "Please credit api.star-citizen.wiki in public projects. Commercial use is not permitted under the RSI Fandom FAQ"
(https://api.star-citizen.wiki/developers). BCA is free, open-source and non-commercial and uses this data under those
terms.

The underlying figures are extracted from Star Citizen game files and are the property of Cloud Imperium Rights LLC.
This is an unofficial Star Citizen fan project, not affiliated with the Cloud Imperium group of companies. All content
not authored by its host or users is property of its respective owners. Official site:
https://robertsspaceindustries.com. Star Citizen(R), Squadron 42(R), Roberts Space Industries(R), and Cloud Imperium(R)
are registered trademarks of Cloud Imperium Rights LLC.

## FleetYards.net (ship hologram models)

The ship hologram in the hold view draws the selected ship's "holoLite" 3D model from FleetYards.net
(https://fleetyards.net). The models are fetched at runtime only, from the FleetYards API
(`https://api.fleetyards.net/v1/models/<slug>`, the file itself from `api.fleetyards.net` or FleetYards' storage host
`storage.fltyrd.net`, over https only), when a client opens the hold of a ship whose model BCA lists.

BCA also uses FleetYards' cargo-grid placements for that ship, to place its cargo grids inside the model and to tell
where the ship's bow is. They are fetched at runtime only, from `https://api.fleetyards.net/v1/models/<slug>/loadout-preview`
(with the game data version from `https://api.fleetyards.net/v1/sc-data/sources`), and asked for again after 14 days.

The PC sends the User-Agent `BCA (open-source Star Citizen hauling assistant; github.com/thilafa/BCA)`, makes one
request at a time, caches what it fetched in its own user-data folder and serves it to the owner's own tablets. No
model and no FleetYards grid data is stored in this repository or bundled in the installer: BCA does not redistribute
them. This notice is where BCA credits FleetYards.net as the source of the ship hologram models and of the cargo-grid
placements; the hold view names FleetYards only as where a placement comes from (`GRIDS: FLEETYARDS`), with no credit
line. `data/reference/holo-calibration.json` holds only BCA's own grid positions (metres) inside each model and each
ship's model slug, never model data or FleetYards grid data.

## Draco decoder (three.js)

The ship hologram models are Draco-compressed. three's `DRACOLoader` names its decoder files
(`examples/jsm/libs/draco`: `draco_decoder.wasm`, `draco_wasm_wrapper.js`, `draco_decoder.js` and their `gltf/`
variants), so the renderer build bundles them as the app's own assets in `out/renderer/assets/`, and BCA serves them
itself (never from a CDN). Draco is by Google, used under the Apache License 2.0
(https://github.com/google/draco/blob/master/LICENSE, https://www.apache.org/licenses/LICENSE-2.0); the files ship
unmodified.

## PaddleOCR models

The local contract reader runs PaddleOCR models by the PaddlePaddle authors, used under the Apache License 2.0
(https://www.apache.org/licenses/LICENSE-2.0). They are not stored in this repository: `scripts/fetch-ocr-models.mjs`
downloads them, pinned and hash-checked, into `resources/ocr/`, for the installer to ship unmodified.

- `resources/ocr/det.onnx` — PP-OCRv5_mobile_det, from https://huggingface.co/PaddlePaddle/PP-OCRv5_mobile_det_onnx
- `resources/ocr/rec.onnx` and `resources/ocr/rec.yml` — en_PP-OCRv5_mobile_rec, from https://huggingface.co/PaddlePaddle/en_PP-OCRv5_mobile_rec_onnx

## Lucide icons

The external-elevator icon (`src/client/components/icons/ElevatorIcon.tsx`) is the Lucide "boxes" icon, copied as inline SVG paths from the
`lucide-static` package, version 1.81.0 (https://lucide.dev). No Lucide package is a dependency of BCA. The package LICENSE follows verbatim;
"boxes" falls under its ISC part (it is not among the Feather-derived icons).

ISC License

Copyright (c) 2026 Lucide Icons and Contributors

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The following Lucide icons are derived from the Feather project:

airplay, alert-circle, alert-octagon, alert-triangle, aperture, arrow-down-circle, arrow-down-left, arrow-down-right, arrow-down, arrow-left-circle, arrow-left, arrow-right-circle, arrow-right, arrow-up-circle, arrow-up-left, arrow-up-right, arrow-up, at-sign, calendar, cast, check, chevron-down, chevron-left, chevron-right, chevron-up, chevrons-down, chevrons-left, chevrons-right, chevrons-up, circle, clipboard, clock, code, columns, command, compass, corner-down-left, corner-down-right, corner-left-down, corner-left-up, corner-right-down, corner-right-up, corner-up-left, corner-up-right, crosshair, database, divide-circle, divide-square, dollar-sign, download, external-link, feather, frown, hash, headphones, help-circle, info, italic, key, layout, life-buoy, link-2, link, loader, lock, log-in, log-out, maximize, meh, minimize, minimize-2, minus-circle, minus-square, minus, monitor, moon, more-horizontal, more-vertical, move, music, navigation-2, navigation, octagon, pause-circle, percent, plus-circle, plus-square, plus, power, radio, rss, search, server, share, shopping-bag, sidebar, smartphone, smile, square, table-2, tablet, target, terminal, trash-2, trash, triangle, tv, type, upload, x-circle, x-octagon, x-square, x, zoom-in, zoom-out

The MIT License (MIT) (for the icons listed above)

Copyright (c) 2013-present Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Phosphor Icons

The FLIGHT tab's request, radar and emote icons (airplane-landing, crosshair-simple, chat-circle-dots, broadcast,
hand-waving, handshake, medal-military, hands-praying, thumbs-up, thumbs-down, arrows-in, hand-palm, hand-pointing,
confetti, hands-clapping, music-notes, barbell, armchair, bed; regular weight) in
`src/client/components/flight/icons.ts` are Phosphor Icons (https://phosphoricons.com), copied as inline SVG paths
from the FLIGHT HUD prototype (`docs/design/flight-hud/prototype.html`). No Phosphor package is a dependency of BCA.
Source: https://github.com/phosphor-icons/core (file `LICENSE`).

MIT License

Copyright (c) 2023 Phosphor Icons

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.

## Kenney UI Audio (FLIGHT key press sound)

The FLIGHT tab's key press sound (`src/client/public/sounds/click1.wav`) is `click1` from Kenney's "UI Audio" pack
(https://kenney.nl/assets/ui-audio), trimmed and converted to WAV for the FLIGHT HUD prototype
(`docs/design/flight-hud/prototype.html`) and decoded from it unchanged. Kenney's assets are released under Creative
Commons CC0 1.0 Universal (public domain, https://creativecommons.org/publicdomain/zero/1.0/): no attribution is
required; BCA credits Kenney (https://kenney.nl) here. The other FLIGHT sounds are synthesised by BCA with Web Audio.

## Tabler Icons

The FLIGHT HUD prototype (`docs/design/flight-hud/prototype.html`) draws its five on-foot face emotes (mood-cry,
mood-surprised, mood-tongue, mood-happy, mood-sing; outline) with Tabler Icons (https://tabler.io/icons), copied as
inline SVG paths; the on-foot screen's emotes use them (`src/client/components/flight/icons.ts`). No Tabler package
is a dependency of BCA. Source:
https://github.com/tabler/tabler-icons (file `LICENSE`).

MIT License

Copyright (c) 2020-2026 Paweł Kuna

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
