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
- `surfaceDetail` reconstructs tangent-space Z and uses position and UV
  derivatives to orient normals. Explicit LOD keeps wrapped samples in each
  cell. Detail fades before the border falls below one mip texel.
- `materialLight` adds GGX reflection with correlated Smith visibility,
  Schlick Fresnel, hemisphere fill and approximate lamp reflections. It
  combines energies locally using a gamma-2 approximation to preserve
  the display-referred sky, glass, grading and emissive paths.
- `occult(pos, normal)` — WebGL2 linearly filtered depth comparison (`shadowMapRio`,
  `sunVP`, `bias`); returns 1 (lit) outside the shadow frustum or while
  `reflecting`.
- `cloudShadow()` — the sun ray samples the same drifting density and shear as the cloud volume at 37% of its depth. The resulting cloud shadow multiplies
  only the direct sun term inside `lit()`, fades by distance/weather/sun
  elevation so fill and lamps never double-darken.
- `skySample(dir)` / `horizon(dir)` — single weather/illumination model for
  sky, glazing and water reflections. **Ungraded by design** (see below).
- `radialLight`, `lampColor`, `beams`, `afterDark` — local light texture
  (`cityLight` R=warm pools, G=cool pools, B=contact shading, A=diffuse sky obstruction) and
  coupe head/tail-light beams.
- `grade(c)` + `aerial(color)` — tone grade and aerial perspective; every
  opaque fragment ends in `gl_FragColor = vec4(aerial(color), 1.)`
  (sky dome: grades itself, see below).

### Tone grade design (current state)

Today `grade()` is the **single display-referred tone grade** for every
opaque path. Inside `aerial()`, the surface blends into atmospheric haze
before grading. The sky dome and distant haze use the same horizon colour
and share the twilight and harbour glow added after the grade.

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
- Do not *casually* enable renderer tone mapping (ACES etc.) or sRGB
  output on top of this: raw `ShaderMaterial`s ignore renderer tone
  mapping, and the whole palette (albedos, light colours, textures) is
  currently authored display-referred. Turning those switches on without
  the migration below double-grades some paths and leaves others
  ungraded. Done as the migration below, they are welcome.

Wiring: `grading: {value: 1}` is registered in `World.uniforms`; World sets
it to 0 before each reflection render (water and wet-road) and back to 1
after. Until the migration below lands, do not add a second grade
elsewhere; after it lands, the final pass is the only grade.

### Post FX / HDR migration path (allowed, not yet built)

Post-processing is explicitly allowed: an `EffectComposer`-style chain
(or a hand-rolled equivalent in `src/fsr.ts`), HDR scene targets, ACES or
another filmic curve, bloom, SSAO, depth of field, vignette/grain and a
proper linear workflow are all fair game. The one hard rule is
**grade exactly once**, end to end. The intended migration:

1. **Scene renders ungraded into an HDR target** (half-float; keep MSAA
   where the device/quality tier affords it). `aerial()` keeps fog/aerial
   perspective but stops calling `grade()` — fog colour mixes in scene
   space, so distant geometry still converges to the horizon with no seam.
   The sky dome likewise stops self-grading; sun disc/glow, lamps and
   other emissives may exceed 1.0 so bloom has something to work with.
2. **Reflections stay ungraded**, as today (`grading = 0`): water/wet
   mirrors sample the ungraded scene and are graded once, with everything
   else, by the final pass. Never grade a reflection target separately.
3. **One final pass** applies exposure + tone curve + output colour-space
   conversion (and any bloom/SSAO/DoF before it, in scene space). Raw
   `ShaderMaterial`s ignore renderer `toneMapping`/`outputColorSpace`, so
   the final pass must do this explicitly in GLSL — flipping renderer
   flags alone does nothing for our materials.
4. **Re-author, don't just convert.** Albedos, light colours and textures
   are currently display-referred and sampled raw. Audit them: colour
   textures that should be sRGB-decoded, light intensities that were
   tuned to land under the soft shoulder, and the `setHex(...,
   LinearSRGBColorSpace)` instance colours. Expect a tuning pass per
   weather/time preset; screenshot-compare day/dusk/night/rain before and
   after, because "same numbers, new curve" will not look the same.
5. **Quality tiers gate the chain** (see architecture.md): top tier gets
   the full chain; lower tiers may drop bloom/SSAO/DoF, halve effect
   resolution, or fall back to today's display-referred `grade()` path.
   The fallback must remain a supported, tested configuration, not a
   bit-rotted branch — weak devices are exactly where post FX is
   unaffordable.
6. **Water-only frames** redraw over the retained target's colour+depth;
   if the retained target becomes HDR, that contract (and its memory
   cost at fixed 1×) must be re-verified, including context restore.

Until a change actually implements this, docs and code should keep
describing the current display-referred pipeline as current — allowed
future is not shipped present.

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
| `skyTex` | sampler2D | Rayleigh and Mie single scattering integrated at three observer heights when sunlight or weather changes. The sky shader traces eight samples through the moving cloud layer, probes density toward the sun and composites high cirrus behind it. Long paths inside clouds concentrate samples near the eye. |
| `skyFill`, `groundFill`, `beamColor` | vec3 | Hemispheric fill and direct light computed on weather or time changes. |
| `sunDir` | vec3 | Unit sun direction (east, up, south); `setTime` via `rioSun`. |
| `day`, `warmth` | float | Daylight factor / low-sun warmth; `setTime`. |
| `haze` | float | Aerial density multiplier per weather preset. |
| `weather` | vec3 | Climate vector from `climates`: x=overcast, y=wetness, z=rainfall (streaks/ripples). |
| `MOORED` | define | Near instanced pleasure craft rotate about their anchor using the local wave gradient. |
| `swellTime` | float | Simulation seconds shared by hull, wake, spray and sea vertices. Retained frames preserve the last displaced depth. |
| `skiff` | vec4 | Player boat XZ, yaw and absolute speed plus one. W is zero when inactive. |
| `clock`, `skySeconds` | float | Frame time for flags and rain, and throttled sky drift time. |
| `noiseTex`, `leaves` | sampler2D | Procedural noise fields / leaf micro-normal+occlusion. |
| Material maps | sampler2D | From `surfaces()`: asphalt, paving, wall, tiles, brick, terracotta, rock, sand, grass, bark, shop signage. |
| `surfaceAtlas` | sampler2D | Linear RG normal XY, B roughness and A occlusion. The 5 × 2 cells have 704² interiors and 32 px wrapped borders. |
| `shadowMapRio`, `sunVP`, `actorVP`, `bias` | sampler2DShadow/mat4/mat4/float | Linear LessEqual depth comparison. Zero bias disables the lookup. The R8 colour attachment has writes disabled. |
| `mirror`, `mirrorVP`, `shore` | sampler/mat4 | Water reflection target + shoreline texture. |
| `wetMirror`, `wetVP`, `wetPlane` | sampler/mat4/float | Wet-road reflection; plane −1000 = disabled. |
| `reflecting` | float | 1 inside reflection passes (disables shadow lookup etc.). |
| `grading` | float | 1 main pass, 0 in reflection passes (see grade design). |
| `urbanProbe`, `streetReflections` | sampler2D/float | World-aligned roof and diffuse transfer atlas and High-quality reflection switch. Uses the same frame as cityLight. |
| `streetUV`, `cityLight`, `lantern`, `nightDrive` | vec3/sampler/vec4/float | Local light-pool texture frame, car light frame, driving flag. |
| `bayFrames` | vec4[40] | Up to 20 nearby runs of parking bays, each encoded as centre XZ and axis XY, then half-width and side with two spare components. |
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

- Display-referred end to end *today*: authored albedos × `lit()` →
  emissives → `aerial()` (grade + fog) → framebuffer. No linear workflow,
  no output colour-space conversion and no composer are wired yet;
  textures are sampled raw. Post FX/HDR are allowed future work via the
  grade-once migration path above — when they land, update this section
  in the same change so it never describes the old pipeline as current.
- A few CPU-side instance colours use `setHex(..., LinearSRGBColorSpace)`
  (traffic/vehicle/marina) to match the authored palette — follow the local
  convention of the file you touch; do not bulk-convert.
- Renderer: canvas `antialias: false`, `preserveDrawingBuffer: false`
  (`src/world.ts`). The scene renders at the chosen display scale into a retained MSAA
  target (`src/fsr.ts`) presented with a 1:1 composite (render/output ratios
  are always equal under the current policy, so FSR EASU+RCAS does not
  run); the retained target's colour+depth is what water-only frames
  redraw over. Do not re-enable preserve/MSAA on the canvas. Shader
  perf edits should first remove redundant work without changing the
  maths (integer powers as multiplications, light/cloud terms gated to
  contributing conditions); beyond that, quality tiers may deliberately
  trade effect cost — shadow/reflection resolution and cadence, MSAA
  samples, post-FX chain length — as long as the top tier keeps the
  authored look and the trade is stated, not smuggled in as an
  "optimisation". No `toneMapping`/`outputColorSpace` overrides are in
  effect today; the post-FX migration above is how that changes.

## Mask channel packing

Terrain cut mask (`src/streetMask.ts`, 1024² canvas over a 798 m span,
sampled as `cutMap` by earth/facade shaders):

| Channel | Content | Consumer behaviour |
| --- | --- | --- |
| R | Local pavement cut polygons (255) | Earth discards terrain under local pavement. |
| G | Gravel lots 7, court indices 12–55, asphalt lots 60, parking rows 62–81, 255 for bridge decks | Earth decodes court and bay IDs for painted surfaces; facade discards where G > 0.35 (under decks). |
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

## Breakable props

The street worker records which triangles and hitboxes belong to each
breakable prop. On impact the game copies those triangles into a movable
mesh with the same material attributes, then degenerates the originals
in the shared index buffer. The same triangles disappear in the colour
and shadow passes. A crash requires no extra fragment shader or draw
calls for undamaged props.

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

Rooftop laundry uses material 66, with wind motion pinned at the line.
Street signs on props use material 89 and one of 32 Portuguese captions
in a 192-pixel column of the existing R8 shop atlas. Material 90 uses tag
0 for a shelter diagram and tag 1 for a visitor map. The illustrative
graphics fade to paper tones with distance.

## Landmark materials

`physical(uniforms, false, true)` defines `LANDMARK` for the waterfront and
central landmark meshes. The standard physical attribute layout and shared
uniforms apply. In this variant `fx.x` selects paving (70), solar panels
(71), exterior glass (72), lighting (73), pool water (74), stained glass
(75), concrete grille (76) A Noite window bays (77), sash windows (78), office curtain walls (79), patinated metal roofs (80), patterned tiles (81), shallow pools (82), enamel door numbers (83), corrugated sheets (84), registrations (85), metric residential gates (86), porter windows (87) and portaria plaques (88). The hotel and MAM pools sample the sky along a rippled reflection vector. The Museu do Amanhã basins use
animated surface normals and an analytic approximation of the reflected
canopy, avoiding another scene capture. The plaza treatment lives in the
terrain shader. Test the landmark variant both with and without
`USE_INSTANCING` as the wheel cabins share the material.

## Building variants and indirect light

The INFRASTRUCTURE variant alone checks the bridge cut mask and can discard
fragments. Survey shading has no discard. DISTANT fixes the close-detail
weight to zero for packets wholly beyond 801 m, past the 800 m fade. It
also handles the skyline in High water reflections. All variants share
the same exposure, aerial perspective, shadow comparison and light entries.

A 1024² RGBA8 light field covers 560 m. The alpha channel stores an estimate
of the cosine-weighted fraction of sky obscured by buildings, computed in
eight directions. Sky obstruction reduces diffuse fill. For each newly
visible elevation interval the worker accumulates a distance-weighted
facade reflectance estimate. Ground colour accounts for canopy cover.
The lower 256 rows of the shared 256 × 512 probe hold RGB one-bounce
transfer and local grade in alpha (`round(7.5 * sqrt(metres))`). The live
shader relights this field with the sky, sunlight, weather and day fraction.
Grade gates wall, tyre and prop contact shadows on hills. Moving traffic
uses a single instanced batch of soft underbody and wheel shadows, faded
over 38–98 m. Static shadows refresh with the street tile. Sunlight and lamp emission remain independent. Normal bias follows
the shadow texel footprint and surface angle. The depth epsilon assumes
the sun camera's 30 m to 18000 m range.

High allocates a 4096 × 3072 comparison atlas when supported. The left
3072² square holds the cached city. The lower right 1024² square covers
80 metres around the camera and refreshes on full draws. A scissored
clear protects the city. The second projection uses 1–601 m clipping.
Pedestrian depth uses the same pose and clock as the colour pass.
Four bilinear depth comparisons per projection soften the silhouettes.
Volumetric light uses only the city projection. Smaller devices limited
to 2048 textures use a single square. Medium keeps its 1024² square.

The player's COUPE variant smooths normals across painted and glazed
seams with a crease threshold. Local grain moves with the body. The
clearcoat samples the sky's cloud field on High reflections.

High uses the first 256 rows as a 256² roof field for short reflected rays within 72 m of the
camera. Each ray takes at most six samples and stops at 58 m. The static
roof field supplies the silhouette. Reflected colour and floor bands are
illustrative. The probe fades to the sky and runs only on the main view.

Terrain materials blend normals, cavity and roughness using the paving,
grass, sand, rock and surface overlay weights. Gradients come from world
position before layer selection. Inactive layers skip the atlas sample.

## Screen-space ambient occlusion

At matched render and output scale the final triangle in `src/fsr.ts` reconstructs view-space
positions from resolved depth with the live perspective projection. It
samples opposing pairs at increasing radii and attenuates nearby contacts
before the DOM HUD. Medium uses eight samples and High uses sixteen.
Sky, distant geometry and bright highlights are protected. Off releases
the depth texture and restores the colour-only resolve and lens composite.
This screen-space estimate cannot see geometry outside the viewport.

High gathers nearby colour with the same opposed sample pairs. It
weights squared colour by orientation, distance and a midpoint visibility
test, then adds the diffuse bounce to the receiver. Fine texture contrast
is limited near sharp transitions. With High reflections, inverse
reflectance in scene alpha selects wet roads, glass and enamel for
screen-space rays. A ray travels up to 28 metres in at most 32 steps
with five binary refinements. Unconfirmed or offscreen hits keep the
existing sky, urban probe and planar reflection. The final output is opaque.
If an upscale is requested, depth effects run before EASU, using a temporary
colour buffer, and the RCAS pass skips the lens blend.

## Lens effects

Before presentation, four bilinear samples per quarter-resolution pixel
isolate highlights from the tone-mapped scene. An eighth-resolution tent
filter spreads them. Both buffers use RGBA8 without depth or MSAA. The
final shader adds a small screen blend, reduces highlight saturation and
applies optical falloff capped at 1.6% in the corners. This leaves the HUD,
retained scene, reflections and depth history untouched. The lens finish
runs once with either SSAO, bilinear presentation or RCAS.

## Volumetric sunlight

In the standard SSAO path the quarter-resolution highlight pass also
integrates sunlight into its alpha channel. It reconstructs the eye ray
from scene depth and compares 7 (Medium) or 12 (High) jittered points
over the first 112 metres against the existing orthographic sun shadow.
The final pass limits this field by full-resolution depth at silhouettes.
Solar elevation, viewing direction, haze, cloud cover and warmth control
scattering. At night, under shelter, in dense overcast or with shadows
or SSAO disabled the pass only extracts highlights. There is no new
shadow render or full-size texture.

The lens blends the eighth-resolution highlight field and two broader
mip levels at weights 1, 0.32 and 0.16 with a 0.087 gain. Near the sun, nine additional
quarter-resolution depth taps sample toward its projected disc. Open sky
between occluders creates radial shafts. The field fades at the viewport
boundary and shares the volumetric light colour and foreground depth limits.
