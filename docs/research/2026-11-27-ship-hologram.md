# Star Citizen ship hologram sources (research, no downloads)

## CargoVector itself
- Store page ([link](https://apps.microsoft.com/detail/9n7nsxr868dv)) exposed only the title; no developer, description or website retrievable. Web search found no site, Discord or Spectrum post. Its implementation is therefore **unconfirmed**; everything below about it is inference.

## 1. FleetYards API holo GLBs (best fit, inferred match)
- Public API: `https://api.fleetyards.net/v1/models/<slug>` (e.g. `/cutlass-black`) returns `media.holo`, `holoLite`, `landedHolo`, `landedHoloLite`, plus `holoTextured*` variants, all `model/gltf-binary`. Also a `holoToScale` flag. ([sample response](https://api.fleetyards.net/v1/models/cutlass-black))
- Files resolve via `https://api.fleetyards.net/files/blobs/redirect/<token>--<hash>/flight_holo.glb/`. Observed sizes for Cutlass Black: holo 6.1 MB, holoLite 3.9 MB (larger ships will be bigger).
- Name "holo" and the glb-per-ship design match CargoVector's look. No auth seen. Rate limits and terms not found; ask FleetYards.
- License: FleetYards source is GPL-3.0 ([repo](https://github.com/fleetyards/fleetyards)) - that covers code, not CIG-derived model IP. Ship geometry is CIG's asset, so redistribution is **grey**; an app that fetches live from the FleetYards API (no bundling) is the lightest-touch use. Contact the FleetYards maintainers for permission.

## 2. RSI holoviewer (CTM)
- RSI ship pages use OpenCTM (.ctm) files; the Blender add-on [blender-rsi-browser](https://github.yxlr123.workers.dev/RealIndrit/blender-rsi-browser) imports them and notes RSI uses a special UV layout. I could not retrieve its URL pattern (GitHub page 404 via fetch). Undocumented, not an API, and RSI ToS prohibits commercial exploitation of services. Hotlinking = **grey/risky**; needs CTM loader in three.js (`CTMLoader` in examples, legacy).

## 3. RSI Fankit
- [Fankit](https://robertsspaceindustries.com/en/fankit) lists "3D models" among official assets; download requires login and accepting an agreement ("subject to basic requirements outlined therein"). Agreement text is login-gated and I could not read it, so terms for embedding in a distributed app are **unverified**. This is the only officially sanctioned route; read the agreement (and the linked KB FAQ) before use. Per-ship coverage and format unknown (likely FBX/OBJ for a handful of ships, not the full fleet).

## 4. Game-file extraction
- Tools: [scdatatools / StarFab](https://pypi.org/project/scdatatools/) (MIT-licensed; converts models during export), [unp4k](https://github.com/dolkensp/unp4k) (opens Data.p4k), cgf-converter (license not verified). Tool licences cover the tools only; extracted assets remain CIG's. CIG historically tolerates fan tools but publishes no blanket grant for redistributing extracted models: **grey**. Extraction also gives true cargo-grid geometry and per-ship data, which is why many tools do it.

## 5. Other community material
- [starcitizen.tools copyright page](https://starcitizen.tools/Star_Citizen:Copyrights): CIG "has granted rights of reuse for their public Comm-Link art and text for fansites" - covers art/text, **not** 3D models.
- sc-cargo.space ("Cargo Grid Viewer") - fetch returned only the title; could not confirm any 3D ship rendering.
- Third-party viewers (e.g. itch.io Star Citizen Model Viewer) - page unreachable.

## Rendering in three.js (any GLB source)
- `GLTFLoader` (DRACO/meshopt if compressed); traverse meshes and replace materials.
- Hologram: `ShaderMaterial`/`onBeforeCompile` with Fresnel `pow(1.0 - dot(normal, viewDir), 2.5)` alpha, `transparent: true`, `blending: THREE.AdditiveBlending`, `depthWrite: false`, base colour ~#3aa0ff; optional scanline `sin(worldPos.y * k + time)` modulation.
- Cheap alternative: `EdgesGeometry` (threshold ~30 deg) + `LineSegments` over a very faint MeshBasicMaterial (opacity 0.08) for a wireframe look.
- Overlay cargo grids as `BoxGeometry` instances inside the same group, sharing the ship's transform; use `holoLite` for speed and `depthTest` tweaks to keep grids visible.

## Verdict
- Best guess for CargoVector: **FleetYards API `holo`/`holoLite` GLBs** (public, glTF, already holo-styled), possibly bundled; alternative is self-extracted data via StarFab.
- Cleanest legal option for BCA: fetch at runtime from the FleetYards API with attribution and written OK from FleetYards; do not bundle models. Strictest-safe option: Fankit models after reading its agreement, or schematic boxes/silhouettes of your own.
