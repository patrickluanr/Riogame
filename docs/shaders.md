# Shaders and colour pipeline

GLSL conventions for Riogame. Read [AGENTS.md](../AGENTS.md) invariants first;
frame/pass structure is in [architecture.md](architecture.md).

## Where GLSL lives

| Home | Contents |
| --- | --- |
| `src/shaders.ts` | Shared `vertex`, `atmosphere` chunk, `sky`, `earth` (terrain), `facade` (buildings) and `ocean` fragments; procedural `noiseMap()`/`leafMap()` textures. |
| `src/physical.ts` | Street/props vertex+fragment (asphalt, paving, markings, signals, wet reflection, storefronts via showroom chunk). |
| `src/showroom.ts` | `showroom` fragment chunk: ray-traced shop interior behind glass. |
| `src/foliage.ts` | Tree canopy/trunk materials + spray cutout texture generation. |
| `src/trees.ts` | Distant forest material (canopy tiles). |
| `src/pedestrians.ts` | Skinned pedestrian vertex/fragment (+ blob-shadow variant). |
| `src/environment.ts` | Lamp points and rain particle shaders (ungraded emissives). |
| `src/avenue.ts` | No GLSL of its own; owns the physical-material instances (street + `PAVEMENT` variant). |

All are raw `ShaderMaterial`s (GLSL1-style syntax, Three.js injects
`position`/`normal`/`uv`, matrices, `cameraPosition`). There is no
`#include` system: shared code is string concatenation, principally
`atmosphere + main-body`.

## The atmosphere chunk

`atmosphere` (in `src/shaders.ts`) is prepended to sky/earth/facade/ocean and
to the physical/foliage/pedestrian fragments. It declares the shared uniforms
and provides:

- `lit(base, normal, shadow)` — hemisphere fill + wrapped direct sun +
  `cloudShadow()` + street-light pools/headlight beams after dark. Returns
  lit albedo; callers add emissives/specular afterwards.
- `occult(pos, normal)` — WebGL2 linearly filtered depth comparison (`shadowMapRio`,
  `sunVP`, `bias`); returns 1 (lit) outside the shadow frustum or while
  `reflecting`.
- `cloudShadow()` — the eye and sun rays project through `cloudUV` into the same drifting weather layer above the city. The resulting cloud shadow multiplies
  only the direct sun term inside `lit()`, fades by distance/weather/sun
  elevation so fill and lamps never double-darken.
- `skySample(dir)` / `horizon(dir)` — single weather/illumination model for
  sky, glazing and water reflections. **Ungraded by design** (see below).
- `radialLight`, `lampColor`, `beams`, `afterDark` — local light texture
  (`cityLight` R=warm pools, G=cool pools, B=ambient contact shading) and
  coupe head/tail-light beams.
- `grade(c)` + `aerial(color)` — tone grade and aerial perspective; every
  opaque fragment ends in `gl_FragColor = vec4(aerial(color), 1.)`
  (sky dome: grades itself, see below).

### Tone grade design (landing in this branch)

`grade()` is the **single display-referred tone grade** for every opaque
path. It lives inside `aerial()`: when the `grading` uniform is 1, both the
surface colour and the fog/atmosphere colour are graded before mixing, so
distant geometry converges to graded horizon colour with no seam.

- `grading = 1` on the main pass; `grading = 0` while rendering planar
  reflections (water mirror, wet-road mirror). The receiving surface grades
  the reflected composite once — mirrors must not grade, or reflections
  would be double-graded. World toggles the uniform around reflection
  passes, alongside the existing `reflecting` flag.
- The sky dome does not call `aerial()`; it calls `grade()` itself on the
  dome/cloud colour. Twilight glow, stars, sun disc/glow added afterwards
  stay ungraded emissives, matching lamp sprites and rain.
- `skySample()`/`horizon()` stay ungraded: they feed reflections and
  glazing, which are graded once by the receiving surface.
- Grade terms scale with `day` (and weather), so it is ~identity at night
  except the soft shoulder — the night-rain mood is preserved. Components:
  slight exposure lift, faint split tone (cool shadows/warm highlights),
  toe lift, gentle S-curve, luminance-dependent desaturation, soft shoulder
  above 0.80 preserving cloud/whitewash/specular detail.
- Do **not** enable renderer tone mapping (ACES etc.) or sRGB output
  instead: raw `ShaderMaterial`s ignore renderer tone mapping, and the
  whole palette (albedos, light colours, textures) is authored
  display-referred for this pipeline.

Wiring: `grading: {value: 1}` is registered in `World.uniforms`; World sets
it to 0 before each reflection render (water and wet-road) and back to 1
after. Do not add a second grade elsewhere.

## Shared uniforms registry

One object: `World.uniforms` (`src/world.ts`), spread into every material.
Spread copies references to the same `{value}` entries — mutate `.value`,
never replace an entry. `surfaces()` in `src/physical.ts` contributes the
material-texture entries; World adds the rest. Per-material extras are
layered on top of the spread (terrain `corner/isOuter/detail/roads/
tileColor/streets/atlas` in City).

| Uniform | Type | Meaning / writer |
| --- | --- | --- |
| `moonDir` | vec3 | Approximate lunar direction. Its dot product with the sun direction gives the phase. |
| `skyMotion` | vec3 | CPU-computed sky drift XZ and solar azimuth in radians. |
| `skyFill`, `groundFill`, `beamColor` | vec3 | Hemispheric fill and direct light computed on weather or time changes. |
| `sunDir` | vec3 | Unit sun direction (east, up, south); `setTime` via `rioSun`. |
| `day`, `warmth` | float | Daylight factor / low-sun warmth; `setTime`. |
| `haze` | float | Aerial density multiplier per weather preset. |
| `weather` | vec3 | Climate vector from `climates`: x=overcast, y=wetness, z=rainfall (streaks/ripples). |
| `clock`, `skySeconds` | float | Frame time for flags and rain, and throttled sky drift time. |
| `noiseTex`, `leaves` | sampler2D | Procedural noise fields / leaf micro-normal+occlusion. |
| `skyTex` + material maps | sampler2D | From `surfaces()`: sky, asphalt(+n), paving(+n), wall(+n), tiles, brick, terracotta, rock(+n), sand(+n), grass, bark, shop signage. |
| `shadowMapRio`, `sunVP`, `bias` | sampler2DShadow/mat4/float | Linear LessEqual depth comparison. Zero bias disables the lookup. The R8 colour attachment has writes disabled. |
| `mirror`, `mirrorVP`, `shore` | sampler/mat4 | Water reflection target + shoreline texture. |
| `wetMirror`, `wetVP`, `wetPlane` | sampler/mat4/float | Wet-road reflection; plane −1000 = disabled. |
| `reflecting` | float | 1 inside reflection passes (disables shadow lookup etc.). |
| `grading` | float | 1 main pass, 0 in reflection passes (see grade design). |
| `streetUV`, `cityLight`, `lantern`, `nightDrive` | vec3/sampler/vec4/float | Local light-pool texture frame, car light frame, driving flag. |
| `cut`, `cutMap`, `fieldFrames` | vec3/sampler/vec4[88] | Terrain cut-mask frame (z=798 m span when active), mask texture, court frames (2 vec4 × 44 courts). |
| `showRoads`, `imagery` | float | Distant road paint / imagery toggles. |
| `screenHeight` | float | Drawing-buffer height for point sizing. |
| `braking`, `autoBody` | float/vec4 | Player brake-light state; car x/z/yaw/visible for contact shadow. |
| `signalClock` | float | 36 s traffic-signal cycle (from `surfaces()`). |
| `apartments`, `shopRooms`, `shopAlt`, `shopSpecialists` | sampler2D | Four 4 × 4 interior atlases. The facade samples the first three and the physical shop shader samples the last three. |
| `shopAtlas`, `localShops`, `streetAtlas` | sampler2D | The street canvas uses 1,536 rows for names and two 256-row bands of 8 × 3 cells for speed limits and sign faces. Sign cell 23 holds the PARE asphalt stencil. |

Adding a uniform: declare it in the chunk/fragment that uses it, register it
once in `World.uniforms` or `surfaces()`, and update this table. A uniform
declared in GLSL but missing from the JS object silently defaults to 0 —
check both sides.

## Colour pipeline

- Display-referred end to end: authored albedos × `lit()` → emissives →
  `aerial()` (grade + fog) → framebuffer. No linear workflow, no output
  colour-space conversion, no composer. Textures are sampled raw.
- A few CPU-side instance colours use `setHex(..., LinearSRGBColorSpace)`
  (traffic/vehicle/marina) to match the authored palette — follow the local
  convention of the file you touch; do not bulk-convert.
- Renderer: canvas `antialias: false`, `preserveDrawingBuffer: false`
  (`src/world.ts`). The scene renders at fixed 1× into a retained MSAA
  target (`src/fsr.ts`) presented with a 1:1 blit (render/output ratios
  are always equal under the current policy, so FSR EASU+RCAS does not
  run); the retained target's colour+depth is what water-only frames
  redraw over. Do not re-enable preserve/MSAA on the canvas. Shader
  perf edits must preserve the maths: integer powers are written as
  multiplications and light/cloud terms are gated only where they
  cannot contribute. No
  `toneMapping`/`outputColorSpace` overrides — leave defaults untouched.

## Mask channel packing

Terrain cut mask (`src/streetMask.ts`, 1024² canvas over a 798 m span,
sampled as `cutMap` by earth/facade shaders):

| Channel | Content | Consumer behaviour |
| --- | --- | --- |
| R | Local pavement cut polygons (255) | Earth discards terrain under local pavement. |
| G | Court index + 12 (values < ~0.32), or 255 for bridge decks | Earth decodes court id for painted playing surfaces; facade discards where G > 0.35 (under decks). |
| B | Tunnel roof elevation (metres, clamped 255) | Earth discards terrain below tunnel ceiling inside bore. |

Distant street mask (`streets/<i>_<j>.bin`, 2000² single-channel RedFormat):
road paint intensity for the earth shader's distant-road layer. Local light
texture channels are documented under `radialLight` above. Noise texture:
four independent seamless fields (R/G/B/A) used for clouds, grain, canopy
and water detail — channel choice is part of each effect's look; don't
swap casually.

## Attribute contracts

| Attribute | Type | Producer → consumer |
| --- | --- | --- |
| `position`, `normal`, `uv` | vec3/vec3/vec2 | Three.js built-ins; shared `vertex` outputs world `P`, `N`. |
| `tint` | vec3 (Uint8 normalised) | `Batch`/packets → physical & foliage fragments (authored albedo). |
| `stopDistances` | vec2 (Int16) | Pavement only. Carries forward and reverse distances to the nearest stop line in centimetres. The default is 20,000. |
| `fx` | vec2 | `Batch` kind/tag → material selection in physical/foliage shaders (kind = surface class, tag = variant/seed data; glass quads pack aperture via `showroom.ts: aperture()`). |
| `metrics`, `axis` | vec3, vec2 | Building worker → `vertex` under `BUILDINGS`: decimetre dims/type unpacked to `dim`, flat `direction`, `wallStart`, `profile` and `variant`. Details geometry supplies zeroed `axis`. |
| `bindPart`, `complexion`, `topColor`, `pantsColor`, `hairColor`, `legs`, `motion` | vec2/vec3×4/vec4×2 | Pedestrian instancing → skinned vertex shader. |
| `traits`, `pose` | vec4×2 | Pedestrian instancing → vertex/fragment: traits = individual appearance seed, adult age (0 … 1 elderly), body morph, clothing context; pose = sit blend, activity mode, head yaw, forward lean. Adult body morphs and stoop are pure functions of `traits`. |
| `temperature` | float | Lamp points (warm/cool) in environment shader. |
| Instanced attributes | — | Trees/parked cars/pedestrians use `InstancedMesh` matrices + instance colour; culling packs visible subsets (see architecture). |

Facade UVs are in metres; building positions are decimetres scaled ×0.1 by
the mesh transform. Flat normals are derived in fragment shaders for
buildings (`dFdx/dFdy`) — do not add a normal attribute there.

### Window depth

The facade shader groups adjacent ground-floor bays in pairs before hashing the
room position, keeping the frames independent. Upper windows select rooms by
building profile and bay. A ray in wall coordinates hits one of five interior
surfaces. The back wall uses a cropped atlas cell. Side walls, the floor and
ceiling have separate finishes. For nearby panes, `fixtureBoxHit` in
`showroom.ts` also intersects furniture. Furniture fades out over 39–57 m and
room shading over 41–159 m. The night term preserves the transmitted image.

The physical street layer uses kind 39 for dedicated storefronts. RGB encodes
width × 32, height × 64 and a stable finish byte. The material tag holds the
business category. The shader can swap in alternate artwork for categories
0–15 independently of fixture orientation. All four atlases use top-left
row-major order with inset UVs to avoid mip bleed.

## Breakables discard injection

Street props are merged Batch packets, not instances, so a broken prop's
original cannot be scaled to zero. `src/breakables.ts` clones the props
material and injects a capsule discard into its fragment shader: fragments
inside any active capsule (`brokenSegA[i]`/`brokenSegB[i]` vec4 uniform
arrays, segment endpoints + radius) are discarded, leaving a stump while a
pooled replica mesh animates the fall. Rules learned the hard way:

- The uniform **declarations** must be injected with the discard code,
  before `void main(){`. Shipping the loop without declarations failed
  compilation and made every prop packet vanish after the first damage,
  while telemetry still reported hiding as active.
- Guard the injection shape (world-space `P` varying present, no existing
  `brokenSegA`) and record `materialFailed` honestly; telemetry
  `hideOriginals` is true only with a live material.
- The shadow pass uses an override material, so a fallen prop may still
  cast a standing shadow until the street tile rebuilds. Known limit,
  documented in README.
- Verify in browser after the first break: zero shader console errors and
  neighbouring props still rendering. See
  [agent-playbook.md](agent-playbook.md).

## Defines

Only two, both set at material construction:

- `BUILDINGS` — City building material; enables `metrics`/`axis` unpacking
  in the shared vertex shader.
- `PAVEMENT` — physical material variant for pavement meshes; switches
  fragment paths (e.g. disables shop-interior chunk).

Prefer uniforms over new defines: each define forks a program and every
material sharing the chunk must agree. If you add one, document it here.

Both triangles of each wall must end on the same bottom start vertex.
Its world XZ and outgoing decimetre axis anchor an integer number of bays on
that wall. The three low bits of the nine-bit parcel variation select a form
in `src/typology.ts`. The other bits vary finishes. The same code drives
close-up railings, cornices and sunshades across streaming boundaries.

### Street materials

The paving worker encodes tunnel cover with a negative material number.
The pavement shader takes its magnitude for the regular finish and lane math.
The sign suppresses direct light, rain ripples and puddle reflections on those
faces, including where another road passes overhead. The camera separately
checks its current tunnel level for rain particles. The road samples the
local light atlas once for both ambient contact shading and wet reflections.


Materials 62–68 cover cutout tropical leaves, checkerboards, rippling basin
water, pierced ironwork, drying clothes, fruit displays and magazine covers.
All share the existing prop and facade batches. Leaf tags select the blade
shape. Basin UVs are local metres, with tag 1 for fountains and 0 for pools.


Material 47 expands each pair of wire vertices across the camera ray in the
vertex shader. Its tag is the horizontal tangent angle. The UVs hold the signed
half-width and vertical tangent. Materials 48–52 cover concrete poles, stair
treads, satellite dishes, electricity meters and clay awnings. Materials 53–55
use the track gauge in the tag, negative for flush grooves and positive for
ballast. Flags use materials 56 and 57 with motion weighted by distance from
the mast. Facade details use 58 for perforated blocks, 59 for balcony shades,
60 for condenser grilles and 61 for gable murals. Screens and murals use
metre UVs and a motif tag from 0 to 2. The facade fragment limits detailed patterned tiles, flutes, shutters
and blinds by distance and pixel footprint.
