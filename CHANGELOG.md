# Changelog

All notable changes to this repository are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
uses [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.2.4] - 2026-12-30

Patch for the CPU cost of cel: baking outlines, looking for meshes still to bake, and switching cel
on again. No public export or signature changes, and the baked geometry is the same bit by bit.

### Changed

- Bake outline hulls three to four times faster. The analysis asked for the position cluster of a
  vertex several times per vertex and per index, and built a string key every time; clusters and
  directed edges now live in typed tables, and so does the surface query. Digest tests pin the
  emitted buffers to those of 0.2.3.
- Stop walking the whole scene every frame in baked outline mode. A mesh bakes when it is announced,
  as before, and only those without geometry yet are looked at every frame. Meshes that are baked,
  refused or excluded leave the queue; those below the size threshold or above the instance cap are
  looked at in turn, sixteen per frame. Marking a mesh with `markCelOutlineEssential` or
  `markCelOutlineNoHullFallback` puts it back in the queue.
- Thaw only frozen materials when cel is switched on. `Material.unfreeze()` walks every mesh of the
  scene, so a host repeating the switch-on paid for materials × meshes to change nothing.

### Fixed

- `installMasterTick()` no longer skips, for one frame, the callback that follows one removed while
  the frame is running, as a callback that unregisters itself does. Removal and addition during a
  frame now behave as on a bare Babylon scene.

### Known issues

- On an iPhone 13, one level of the game used for the measurements misses about one more frame right
  after play starts. The cause is not known; see the
  [release notes](docs/releases/0.2.4.md#measured-effect).

## [0.2.3] - 2026-09-15

Patch for baked cel outlines on meshes whose world matrix is frozen before the bake. It also carries
the documentation and tooling changes that waited on `main` for a runtime change, as the release rule
requires. The withdrawn 0.2.2 number is not reused, so this patch follows 0.2.1 directly.

### Changed

- The sensitive-data gate names the packages that are allowed instead of a consumer's identifiers.
  The former denylist had to spell those identifiers out in the one public file whose purpose is to
  keep them out, and could only catch leaks someone had already thought of; any undeclared
  `obsidian-eclipse-*` reference now fails, including one nobody anticipated. The generic
  secret-name pattern stays, because it names a shape rather than a product.
- State in the release guide that a release must carry a runtime change, so documentation and
  comments wait for the next patch that changes behavior. `main` ahead of the last tag is therefore
  the normal state. These entries are themselves documentation and tooling, and stay here by that
  rule.

### Fixed

- Keep the world bounding box of a mesh whose world matrix was frozen before its outline hull was
  baked. Baking replaces the geometry, Babylon rebuilds the bounding box of new geometry with the
  identity matrix, and a frozen matrix is never evaluated again: the box stayed around the model's
  local origin, so frustum culling dropped the mesh and bounding-box intersection tests never
  reached it. A static prop placed and frozen by its spawner, then baked by the per-frame sweep,
  disappeared from the screen and from collisions. The bake now refreshes the box against the
  cached world matrix; thin-instance masters take the thin-instance refresh, so their box still
  covers every instance.

## [0.2.1] - 2026-09-08

Cumulative patch for lifecycle guards, render scheduling and baked cel outlines.

Re-cut on 2026-09-08 to absorb the documentation and source-comment changes that had followed it.
A release must carry a runtime change, so those changes join this patch instead of forming one of
their own. The runtime is unchanged from the 2026-09-06 build: every code line is identical and no
export, signature or native contract moves. The artifacts and their checksums were rebuilt from the
new release commit and therefore differ from the ones published on 2026-09-06.

### Added

- Document the sibling audio engine repository, which applies the same boundary between library and
  host to sound. It is not a dependency of this repository.

### Fixed

- Remove internal roadmap identifiers from source comments. Seven comments across the core
  application barrel, the Havok, memory and React adapters, the engine options and the iOS display
  plugin still carried phase numbers that name nothing a reader outside this project can resolve;
  one of them was also the last untranslated word left by the comment pass. Each is replaced by
  what it was trying to say.
- Remove identity-specific Git author policy from source. Keep Git metadata separate from
  tracked content and enforce the email-content check on the checker itself as well.
  Repository history and tag identifiers were sanitized on explicit request. Runtime package
  and native source trees are unchanged.
- Adjust Git author validation without rewriting history. This repository-only policy is
  superseded by the content-scanning correction above.

- Bound baked cel strokes using the opposite triangle surface of the same connected component
  and a volume/area size estimate. Bake-time BVHs replace vertex-neighbor searches, avoiding
  cross-component interference and full-width strokes on sparse tapered parts or missed rays.
  Ignore collapsed triangles in edge topology so closed sphere poles and tube caps can bake.
  Body bounds remain unchanged; the rendering path gains no extra pass.
- Clear stale per-mesh outline passes when switching to baked mode or disabling its fallback.
  Essential non-bakeable meshes and explicit no-fallback markers retain their contracts.
  Nine regressions cover sparse/tapered geometry, disconnected solids, closed caps, open surfaces
  and fallback transitions.

- Use outward-oriented normals for baked hull thickness searches, matching extrusion.
  Inward-authored normals previously searched outside the solid and left thin parts with
  the full requested stroke. Five regressions cover three geometry densities, thick solids,
  unchanged body geometry/bounds and pool reuse. This preserves the existing relative-width
  policy; it does not replace the sampled opposite-wall heuristic with a thickness guarantee.

- Pace capped rendering with cumulative deadlines instead of a half-period tolerance.
  Requested rates now remain accurate across 60/90/120 Hz callback streams, including
  non-divisor targets and jitter. Cap changes and resume render immediately; long stalls
  discard accumulated debt. Invalid targets remain uncapped. Display callbacks and rendering
  capacity bound the delivered rate; individual intervals remain display-quantized.
  Adds 40 deterministic pacing regressions.

- Establish render-loop gate ownership on the first active or inactive reconciliation. Previously,
  an already-active host loop was mistaken for the gated callback, leaving the first session
  uncapped until an inactive transition occurred. The gate now replaces existing callbacks,
  reconciles late host registration at the startup deadline, avoids duplicate callbacks, and
  cancels pending startup on cleanup. The existing startup delay is unchanged.

- Enforce the documented facade disposal contract for asset mutations, material release, pool
  registration/release/prewarm, and input event consumption. These operations now throw before
  reaching host services after `dispose()`, including when optional ports are absent. Reads,
  subscriptions, and previously returned cleanup functions retain their existing behavior.
  Hosts must release resources before facade disposal or clean up their owned services directly
  in `onDispose`; calling facade mutators from that callback is rejected. Regression coverage
  includes reentrant disposal and host cleanup failure.

## [0.2.0] - 2026-09-04

### Fixed

- Cel material plugin: the hatching mask now reads the quantized light band instead of the final
  pixel colour. Its window (`1 - smoothstep(0.30, 0.95, shade)`) was calibrated on band luminances,
  but the plugin was feeding it `dot(color.rgb, ...)` — the band already multiplied by albedo — so
  hatching tracked an object's **tint** rather than its **light**: a grey rock in full sunlight was
  hatched because it is grey, a white surface in shadow stayed clean because it is white, and a
  dark-toned scene was hatched edge to edge. The `ShaderMaterial` path was always correct; the two
  paths now agree, as their documentation already claimed. Regression test:
  `CelMaterialPlugin.hatch.test.ts`.

### Changed

- Cel hatching is now confined to the **darkest ramp band** and is zero everywhere else. The former
  window (`1 - smoothstep(0.30, 0.95, shade)`) gave the shadow band full hatching, the middle band
  about a third, and left only the brightest one clean — a calibration made against a lab rig lit by
  uniforms at intensity 1. Under a real lighting rig much of a scene falls in that middle range, so
  hatching appeared on surfaces the eye reads as lit. The boundary is now the band itself
  (`1/bands` on the pre-quantization ramp axis, with a short fade over its last 15%), which also
  makes it independent of the shadow tint — that tint is art direction and changes per level, while
  the band index does not. The ramp's band count reaches the shader as the new `celRampBands`
  uniform; `bands = 0` (a continuous ramp, where no darkest band exists) falls back to the
  lower third of the axis.

  The mask counts **self-emitted light as light** (`diffuseBase + emissiveColor`): a surface that
  glows is not in shadow. Without that term a self-lit object receives nothing, lands in the first
  band and takes full hatching — which is exactly what happened to a consumer's glowing collectibles
  before the term was added. Where the emissive is already folded into `diffuseBase`
  (`EMISSIVEASILLUMINATION`, `LINKEMISSIVEWITHDIFFUSE`) it is counted twice, which only pushes the
  mask toward "more lit", i.e. toward less hatching.

  Visible change for consumers who rely on hatching over midtones: it now reads as a shadow
  treatment rather than a surface texture. The mask needs no texture lookup of its own — it
  recomputes the ramp coordinate with a dot product — so this is not more expensive than 0.1.1.

- **Breaking (shader chunks).** `celHatch` in the exported `CEL_FRAGMENT_FUNCTIONS` chunk takes the
  ramp coordinate and the band count instead of a shade value, and `CEL_FRAGMENT_UNIFORMS` declares
  a new required `celRampBands`:

  ```glsl
  - float celHatch(vec2 fragCoord, float shade, float scale, float strength)
  + float celHatch(vec2 fragCoord, float rampU, float bands, float scale, float strength)
  ```

  `celRampCoord` and `celHatchMask` are new alongside them. Consumers on the `MaterialPluginBase`
  path need no changes. Anyone who binds these chunks into their own `ShaderMaterial` must pass the
  new argument and declare the uniform — an undeclared identifier does not compile. The cel
  subsystem remains an experimental prototype outside the engine's stable contract.

- Every source comment is now written in English and phrased for readers outside this project.
  Internal references to a particular downstream application, its levels and its assets were
  replaced with neutral descriptions, keeping the measurements intact. Two developer-facing strings
  changed with them: the `celLookRange` error message and the device-probe warning.

## [0.1.1] - 2026-08-31

### Added

- Added responsive Android and iOS reference hosts for the Endless Shark sample, including native
  build, target discovery and device deployment helpers.
- Added aspect-aware camera framing, portrait HUD behavior and native safe-area support to the
  playable sample.

### Changed

- Renamed the manual `CI` workflow to `Validate` and restricted it to explicit dispatches.
- Consolidated GitHub Release creation and GitHub Pages publication in the `Deploy` workflow.
- Restricted deployment to semantic-version tags so ordinary commits and pushes never change the
  published sample.
- Expanded native deployment, release and contribution documentation.

## [0.1.0] - 2026-08-31

### Added

- Initial independent release of the Babylon.js core, Capacitor adapters and Endless Shark sample.

[Unreleased]: https://github.com/stefanodp91/obsidian-eclipse-graphic-engine/compare/v0.2.4...HEAD
[0.2.4]: https://github.com/stefanodp91/obsidian-eclipse-graphic-engine/compare/v0.2.3...v0.2.4
[0.2.3]: https://github.com/stefanodp91/obsidian-eclipse-graphic-engine/compare/v0.2.1...v0.2.3
[0.2.1]: https://github.com/stefanodp91/obsidian-eclipse-graphic-engine/compare/v0.2.0...v0.2.1
[0.2.0]: https://github.com/stefanodp91/obsidian-eclipse-graphic-engine/compare/v0.1.1...v0.2.0
[0.1.1]: https://github.com/stefanodp91/obsidian-eclipse-graphic-engine/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/stefanodp91/obsidian-eclipse-graphic-engine/releases/tag/v0.1.0
