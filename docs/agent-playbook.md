# Agent playbook

Recipes for AI agents changing Riogame. Read [AGENTS.md](../AGENTS.md) first
(invariants, repo map, commands); this file is the *how*, not the *what*.
Architecture: [architecture.md](architecture.md). Shaders:
[shaders.md](shaders.md). Tests/deploy: [testing-deployment.md](testing-deployment.md).

## Golden rules

1. **Repro first.** Before fixing a bug, reproduce it (test, probe script, or
   browser scenario) and keep the repro. A fix without a failing-then-passing
   check is a guess. Several shipped bugs here (crossing station units,
   inverted signal phase, undeclared shader uniforms) survived because the
   pure helper was tested but the live wiring was not.
2. **Verify the live path, not just the library.** If you add a module, wire
   it or say plainly in docs/PR that it is not wired yet. Test-only code
   presented as a feature is the most common failure mode in this repo's
   history (`src/walkGraph.ts` A* routing is still not agent-live; only its
   signal/gap helpers are).
3. **Determinism is a feature.** No `Math.random` for world content,
   seeded hashes for variation; streamed rebuilds must be identical.
   That binds world *content*, not device *load*: quality tiers may
   adapt density/effects to the hardware (see architecture.md), as long
   as the city itself doesn't change between devices.
4. **Fill data holes procedurally.** Real data first, extrapolation from
   real anchors second, curated invention last (favelas are the canonical
   case) — seeded, Rio-plausible, labelled as invented, never passed off
   as surveyed. A data hole is not a licence to ship a city hole. Full
   hierarchy: [data-pipeline.md](data-pipeline.md) § Procedural completion.
5. **Post FX is allowed.** Composer/HDR/ACES/bloom/SSAO are welcome via
   the grade-once migration in [shaders.md](shaders.md); what is banned
   is double-grading or flipping renderer flags and hoping raw
   ShaderMaterials notice.
6. **Docs in the same change.** Module table, repo map, uniform registry,
   README limits. `npm run check:docs` enforces links/paths/module coverage;
   it cannot enforce truth — that is on you.
7. **Mark unverified as unverified.** SwiftShader proves geometry/interaction,
   never GPU perf, thermals, touch feel, or audio quality. Real-device items
   stay listed as open until a human checks on hardware.

## Recipe: add a module

1. Create `src/<name>.ts`. Prefer pure logic in its own file with zero
   imports (see `src/breakableMath.ts`, `src/settings.ts`) so Node tests can
   import it — modules that transitively import extensionless paths or
   Three.js cannot be imported by `node --test`.
2. Add a row to the module table in [architecture.md](architecture.md) and a
   mention in the Repo map section of [AGENTS.md](../AGENTS.md). The docs
   checker fails until both exist, and fails on stale rows.
3. Add `tests/<name>.mjs` for the pure parts. Import via the same transform
   the other suites use; check an existing suite for the pattern.
4. Wire it from exactly one owner (usually `src/world.ts` orchestration).
   Avoid circular imports: publish registries/callbacks instead (traffic
   pedestrian obstacles, ground stimulus bus).
5. Run `npm test`, then `node --experimental-transform-types tests/controls.js`
   if you touched movement/flight/traffic/pedestrians.

## Recipe: add a breakable / interactive prop

Props are **not instanced**: furniture/utilities bake into merged Batch
packet meshes sharing the avenue material, and collision is circles in
`avenue.fixed` plus rotated bodies in `avenue.bodies`. There is no instance
to scale to zero. The breakables system (`src/breakables.ts`) therefore:

- identifies props by collision-circle radius fingerprints and/or by
  reconstructing the deterministic `furnish()` placement pattern against
  `avenue.profiles` (never classify on radius alone — tree circles overlap
  bin/bollard radii);
- hides the original with a cloned material whose fragment shader discards
  fragments inside a capsule around the broken prop
  (`brokenSegA`/`brokenSegB` uniform arrays — declarations must be injected,
  see traps below);
- animates a pooled replica mesh (topple/launch/crumple per
  `src/breakableMath.ts`), parks every collision circle/body at the
  footprint far away (+1,000,000 m offset, extents zeroed — zeroing
  alone still collides as a point) so the car passes, restores them
  verbatim on repair, and re-runs the disable sweep after tile swaps,
  fires the stimulus bus so pedestrians react, and repairs after a timer.

To add a kind: add its spec to `src/breakableMath.ts` (height, radius,
break/bend speed, mass, electrified, fall mode, repair time), teach the
registry in `src/breakables.ts` to recognise it, add replica geometry, and
extend `tests/breakables.mjs`. Verify in browser that *other* props still
render after the first break — that is the shader-discard failure mode.

## Recipe: add pedestrian behaviour

- Simulation lives in `src/pedestrians.ts` (fixed 30 Hz accumulator, seeded
  personality, state machine walk/idle/chat/sit/vendor/wait/cross/startle/
  dodge/flee/watch). Rendering is instanced; per-agent data rides in
  attributes (`traits`, `pose` — see [shaders.md](shaders.md)).
- Context arrives via the optional update parameter (hour, rain, density,
  player speed/yaw/mode, horn/crash/startle stimuli). Keep it backward
  compatible: `update(dt, x, z)` must keep working.
- Crossings: strip crossing stations are **strip-local**; walker stations
  are path-global. Convert, drop out-of-range neighbouring-strip copies
  (never clamp — clamping creates phantom crossings). Signal phase: peds
  cross on the crossed road's vehicle red; use `pedSignal`/`gapAcceptable`
  from `src/walkGraph.ts`, do not re-derive.
- Spawn adults and elderly only, including all group members and scenario re-rolls.
  Keep the legacy age gate for unexpected invalid ages. Complexion is independent
  of location/occupation; wardrobe can respond to activity and weather, not income.
- Publish positions via the obstacles accessor for traffic yielding; keep
  the reused-array contract (entries mutate on later calls).

## Recipe: add a setting

1. Extend the schema + defaults + clamp/parse in `src/settings.ts`; bump
   handling must refuse newer-version envelopes rather than downgrade them.
2. Add the control in `src/ui.ts` pause Settings (grid layout, ≥44 px
   targets) and a consumer — a stored setting with no consumer is a bug
   (language/reduced-motion shipped dead once). If no consumer yet, do not
   ship the UI control.
3. Apply live via the store subscription; volumes/mute must apply even
   while the AudioContext is suspended (set gain directly, no ramp blip).
4. Tests in `tests/settings.mjs`: parse junk, clamp, migration, version gate.

## Swarm partitioning (multi-agent work)

- **Disjoint file ownership per agent.** One owner per file per wave;
  integrators own `src/world.ts`/`src/ui.ts`/docs. Concurrent edits to the
  same file are how waves corrupt each other.
- **Waves, not one giant wave:** implement → adversarial re-analysis
  (read-only, ranked severity, file:line) → fix wave → browser verification.
  Reviewers must attack the live wiring, not just the pure modules.
- Each agent brief: owned files, invariants that apply, verification
  commands, "no push" unless it is the shipping step. Reports must state
  what was *not* verified.
- Coordinator commits between waves so reviewers diff a stable tree, and
  re-runs `npm test` + controls after integration (concurrent agents'
  mid-edit failures are noise; the integrated tree is the signal).

## Screenshot / browser verification

- Build with `npm run build:pages`, serve `dist/` under `/Riogame/`, drive
  with Playwright + manual frame stepping (`tests/frames.py`
  `manual_frames(page)`), then step simulation deterministically
  (`pedestrians.update(1/30, …)`, `ground.update(1/60)`) instead of relying
  on wall-clock rAF under SwiftShader.
- Telemetry first: `window.rio.pedestrians`, `window.rio.breakables`,
  `window.rio.settings` give counts/states without pixel-guessing.
- Capture: spawn, the feature in action, mobile viewport (412×915) for HUD
  changes, pause/settings for UI changes. Zero console/page errors is part
  of pass/fail — a shader compile error once made every street prop vanish
  while telemetry still claimed success.
- Stimulus freshness: world drops stimuli older than ~1.5 s of wall clock;
  manual-frame harnesses that jump `performance.now()` will see reactions
  silently dropped. Account for it in the harness, not the game.

## Shipping / approval minimisation

- Finish and verify everything locally first; GitHub writes back-to-back at
  the end. Batch text files into grouped pushes (~55 KB JSON each — larger
  payloads hit argument limits); binaries go through one web upload per
  destination folder. State the expected number of approval prompts before
  starting a write sequence; never promise fewer than verified.
- The GitHub App cannot write workflow files; workflow changes need a
  manual web-UI edit by the user — disclose in the PR, do not promise CI.
- Merge only on explicit user approval of that PR. Implementation approval
  is not merge approval.
- After merge, verify the live site actually serves the new bundle hash and
  that the new code is in it (grep the bundle), not just that merge returned.

## Known traps catalogue

| Trap | Where | Lesson |
| --- | --- | --- |
| Discard shader referenced undeclared uniforms; all props vanished after first damage, telemetry lied | `src/breakables.ts:780` | Inject declarations with the code; browser-check console errors and that neighbours still render |
| Crossing stations strip-local vs walker path-global | `src/paving.ts:196` | Convert units; drop out-of-range copies, never clamp |
| Ped signal phase inverted (crossing on vehicle green) | `src/walkGraph.ts:784` | Reuse `pedSignal`; peds cross on the crossed road's red |
| `locate(car=true)` skips tier < 0 strips (promenade is tier −2) | `src/surface.ts:137` | Classify props against all profiles, not the nearest car strip |
| Shared uniforms spread by reference | `src/world.ts` | Mutate `.value`, never replace an entry |
| KTX2 textures encoded vertically flipped | `scripts/encodeKtx2.mjs:44` | Compressed textures cannot flipY; do not "fix" the flip |
| Canvas `antialias: false`, `preserveDrawingBuffer: false` | `src/world.ts` | Retained MSAA target + 1:1 present at fixed 1×; do not re-enable |
| Reintroducing dynamic/DPR resolution scaling as a perf fix | `src/resolution.ts` | Policy is fixed 1×; `?resolution=` is an explicit equal-ratio A/B override only (`full` = 2, invalid → 1) |
| Attractor registry re-merge per street swap (~165 ms hitch) | `src/world.ts` | Sample registries separately, cache by position bucket |
| Density 0 cleared crowd, restore never respawned stationary | `src/pedestrians.ts` | Cap changes must trigger refresh, not only movement |
| Save overwritten by pause autosave; mute two sources of truth | `src/ui.ts`, `src/audio.ts` | One owner per state; manual save only |
| Child pedestrians | `src/pedestrians.ts` | Adult-only spawn for every member; retain defensive interaction age gate |
| Wall-clock refresh budget broke determinism | `src/pedestrians.ts` | Content generation seeded/slice-count; device load may adapt via quality tiers |
| Missing source data shipped as a visible hole (bald favela hillside, missing alleys) | data layers | Procedural completion hierarchy: real > extrapolated > curated invention, labelled |
| Post FX double-graded (composer grade over `aerial()` grade) | `src/shaders.ts` | Grade exactly once; final pass owns it after migration, reflections never grade |
| Traffic yield braking for sidewalk walkers | `src/traffic.ts` | Yield only crossing/entering-carriageway pedestrians |
| Near-miss routed as crash (30 m flee radius) | `src/world.ts` | Separate startle channel, small radius |
| Docs claiming unwired systems as live | `README.md` | Caveat in docs until wired; reviewers check claims |

## Definition of done

- [ ] Repro existed, now passes; new behaviour has a test or browser check
- [ ] `npm test` green (docs + types + Node suites)
- [ ] Controls/districts suites if movement, flight, traffic, peds touched
- [ ] Browser probe: feature works, zero console errors, screenshot taken
- [ ] Docs updated in the same change; unwired parts caveated honestly
- [ ] Unverified items (device perf/touch/audio) listed, not implied done
