# Planet/moon coordinates in the in-game frame: source survey

Caveat: all findings come from page fetches, not from downloading live JSON. Axis orientation and the origin are not confirmed for any source. Check one known body (for example Hurston) against your UEX station coordinates before committing.

## 1. starmap.space (best candidate)
- Docs: https://starmap.space/api/docs.php
- Endpoints: `https://starmap.space/api/v4/oc/index.php` (object containers) and `/api/v4/pois/index.php` (locations).
- Coverage: Stanton (4 planets, 12 moons, 3 jump points, 6 stations), Pyro (6 planets, 6 moons, 2 jump points), Nyx (4 planets, 2 jump points, stations, belts). It also lists Odin (SQ42).
- Object-container fields: `XCoord`, `YCoord`, `ZCoord` (metres, position in the system), `BodyRadius` (m), `OrbitalMarkerRadius`, `GRIDRadius`, `AtmosphereHeight`, `QTMinAltitude`, rotation speed and a quaternion (`RotQuatW/X/Y/Z`).
- These are datamined game values (physics-grid frame), not RSI schematic values.
- The docs do not state the origin or axes. The system frame is presumably the star at the origin, which matches in-game values.
- There is no explicit parent field. Moons are typed "Planet", so parent has to be derived. Options are `Satellites` counts, proximity, or the VerseTime table below.
- Currency: updated "a few times per patch". I did not see a specific game version. The patch-history page is linked from the site.
- Access: free, read-only JSON, no authentication, CORS open. User-Agents containing "bot", "curl" or "wget" get 403, so use a neutral UA.
- The docs ask clients to cache and filter, and to avoid repeated fetches. No numeric rate limit is given.
- Licence: none stated for the JSON, and no attribution is required. Image bulk download is prohibited, and images need credit plus a link.
- Fit: fetch once at build time and commit a derived JSON with attribution "Data: starmap.space". Ask the maintainer to confirm in writing, since no licence is stated.

## 2. VerseTime `data/bodies.csv` (parent and radius cross-check)
- Repo: https://github.com/dydrmr/VerseTime (raw: `https://raw.githubusercontent.com/dydrmr/VerseTime/main/data/bodies.csv`).
- Columns: name, ordinal, type, parentBody, parentStar, coordinateX/Y/Z, quaternion, bodyRadius, rotationRate, orbitAngle, orbitRadius, ring radii.
- It has parent bodies and covers Stanton and Pyro, including Lagrange points and jump-point links. **Nyx is missing.**
- Coordinates come from in-game files, collated by Murphy Exploration Group.
- Licence: GPL-3.0. That is not directly compatible with embedding in an MIT app (derived data may be treated as GPL). Use it only for verification, or ask the author.
- It may be stale, because I did not check the commit dates.

## 3. UEX API (https://uexcorp.space/api/documentation/)
- Endpoints include `planets`, `moons`, `orbits`, `orbits_distances`, `star_systems`, `space_stations` and `jump_points`.
- The `planets` response has only ids, names, codes, system, faction and jurisdiction flags. **There are no coordinates and no radius.** I did not check the `moons`, `orbits`, `orbits_distances` or `jump_points` pages. `orbits_distances` is worth a look for pairwise distances.
- Terms: "use in any project, open source or closed". Bearer token required. 120 requests per minute and 172,800 per day.
- Fit: fine for parent and hierarchy ids only.

## 4. Star Citizen Wiki
- `Module:SystemMap/systems.json` is at https://starcitizen.tools/Module:SystemMap/systems.json. It is generated from the RSI starmap plus an overlay (https://starcitizen.tools/Module:SystemMap/doc).
- It gives orbital order and schematic sizes only. **There are no in-game coordinates**, and the sizes are inconsistent across tiers.
- Licence: CC BY-SA 4.0. Its share-alike term is awkward for an MIT app.
- `api.star-citizen.wiki/api/v2/celestial-objects` has `latitude`, `longitude` and `distance` (schematic polar values), a `size`, `parent_id` and `system_id`. Units are undocumented, so it is not the in-game frame. It is useful for parent relationships.

## 5. RSI ARK starmap and sc-starmap
- The generator repo is https://github.com/robertsspaceindustries/sc-starmap ("Generate JSON of systems and objects from Starmap").
- I could not confirm any fields or a licence. The wiki says the data is schematic, so it is not in the in-game frame.
- The ToS prohibits automated access. Avoid it.

## 6. Others
- Project Jericho (https://github.com/Graupunkt/project-jericho) has CSVs in `data/`, including "Values for Object Containers.csv". Their contents and frame are unverified, and it has no licence file, so rights are unclear. It points to starmap.space as the current source.
- Verseguide is a community location database. I found no public data feed. Do not scrape it.
- I did not find the "StarCitizen-Coordinates" or "scunpacked" planet tables. Not verified.

## Recommendation
Use starmap.space `oc` for x/y/z and radius of planets, moons, Lagrange points and jump points, covering all three systems in metres. Take parents from VerseTime or the wiki and check them by hand. Commit a derived JSON with attribution, and email the maintainer to confirm terms. Validate the frame against a known station before relying on it.
