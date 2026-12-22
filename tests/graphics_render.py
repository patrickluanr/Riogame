"""Matched pixel checks for the built game's display pipeline.

Use Chromium with WebGL 2 and the game preview on port 3000. SwiftShader
is a functional test only. Set RIO_GRAPHICS_OUT for optional A/B captures.
"""
from io import BytesIO
from pathlib import Path
import base64
import os

from PIL import Image, ImageChops, ImageStat
from playwright.sync_api import sync_playwright
from frames import manual_frames


BASE = os.environ.get("RIO_TEST_URL", "http://127.0.0.1:3000/").rstrip("/")
OUT = os.environ.get("RIO_GRAPHICS_OUT")


def distance(a, b):
    return sum(ImageStat.Stat(ImageChops.difference(a, b)).mean) / 3


def decode(data_url):
    return Image.open(BytesIO(base64.b64decode(data_url.split(",", 1)[1]))).convert("RGB")


with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=os.environ.get("CHROME", "/usr/bin/chromium"),
        args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
              "--disable-dev-shm-usage"],
    )
    context = browser.new_context(viewport={"width": 800, "height": 510}, service_workers="block")
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
    manual_frames(page)
    page.goto(BASE + "/?date=2024-08-19#walk", wait_until="domcontentloaded")
    page.wait_for_function("window.rio && window.world?.frames > 0 && rio.player.loaded", polling=60)

    assert page.evaluate("""() => {
      const settings = rio.settings
      return Object.isFrozen(settings) && Object.isFrozen(settings.graphics) &&
        settings.graphics !== world.settings.settings.graphics
    }"""), "Public settings snapshot must not expose mutable renderer state"

    print("Game ready; comparing matched display passes", flush=True)
    # Get the actual preset from the pause UI, then apply its settings on
    # a retained target so its pixels can be compared without simulation.
    page.locator("#pause").click()
    page.locator("#graphicsOpen").click()
    page.locator("#gfxFxPreset").select_option("cinematic")
    cinema = page.evaluate("rio.settings.graphics")
    page.locator("#gfxFxPreset").select_option("stylized")
    stylized = page.evaluate("rio.settings.graphics")
    page.locator("#gfxResetFx").click()
    page.locator("#gfxResume").click()

    for label, hours, weather in [("day", 12, "clear"), ("night", 20, "clear"), ("rain", 15, "rain")]:
        results = page.evaluate("""([hours, weather, label, cinema, stylized]) => {
          rio.setTime(hours)
          rio.setWeather(weather)
          renderRio()
          const fsr = world.fsr
          const capture = settings => {
            fsr.setEffects(settings)
            fsr.present(world.renderer)
            return world.renderer.domElement.toDataURL()
          }
          // Every comparison reads the same retained scene texture,
          // without moving the camera or re-simulating waves/crowds/rain.
          const baseline = capture({})
          const tint = capture({ vignette: 1 })
          if (fsr.postIntermediatePixels) throw new Error('Vignette allocated bloom targets')
          const cine = capture(cinema)
          const style = capture(stylized)
          const bloom = capture({ bloom: 1, bloomThreshold: .72, bloomRadius: 1 })
          const allocated = fsr.postIntermediatePixels
          const bypass = capture({ ...cinema, postEnabled: false })
          if (fsr.postIntermediatePixels || fsr.effectsActive) throw new Error('Master off did not bypass')
          const neutral = capture({ bloomThreshold: .35, bloomRadius: 2.5 })
          if (fsr.postIntermediatePixels || fsr.effectsActive) throw new Error('Helpers alone are not effects')
          const individual = label === 'day' ? {
            grain: capture({ grain: 1 }),
            grainAgain: capture({ grain: 1 }),
            aberration: capture({ chromaticAberration: 1 }),
            sharpen: capture({ sharpen: 1 }),
            brightness: capture({ brightness: .5 }),
            contrast: capture({ contrast: 1.5 }),
            saturation: capture({ saturation: 0 }),
            highThreshold: capture({ bloom: 1, bloomThreshold: .95 }),
            lowThreshold: capture({ bloom: 1, bloomThreshold: .35 }),
            tight: capture({ bloom: 1, bloomRadius: .5 }),
            wide: capture({ bloom: 1, bloomRadius: 2.5 }),
          } : {}
          capture({})
          return { baseline, tint, cine, style, bloom, bypass, neutral, allocated,
            released: fsr.postIntermediatePixels, individual }
        }""", [hours, weather, label, cinema, stylized])
        img = decode(results["baseline"])
        tint = decode(results["tint"])
        cine = decode(results["cine"])
        style = decode(results["style"])
        bloom = decode(results["bloom"])
        assert img.getextrema() != ((0, 0), (0, 0), (0, 0)), "Black baseline"
        assert results["baseline"] == results["bypass"] == results["neutral"], "Master off and neutral must be pixel-exact"
        cine_diff, bloom_diff, vignette_diff = (distance(img, image) for image in [cine, bloom, tint])
        assert cine_diff > 1.5 and bloom_diff > 1.0 and vignette_diff > 3, (label, cine_diff, bloom_diff, vignette_diff)
        assert distance(cine, style) > 1.0, f"{label}: stylized preset merely duplicates Cinematic"
        # Vignette preserves the world centre; this excludes a global
        # darkening or double-grade being mistaken for working optics.
        x, y = img.width // 2, img.height // 2
        centre = (x - 20, y - 20, x + 20, y + 20)
        assert ImageChops.difference(img.crop(centre), tint.crop(centre)).getbbox() is None
        assert 0 < results["allocated"] <= 2 * ((img.width + 3) // 4) * ((img.height + 3) // 4)
        assert results["released"] == 0
        print(f"{label}: exact neutral/master bypass; mean RGB changes cinematic={cine_diff:.2f}, "
              f"max bloom={bloom_diff:.2f}, max vignette={vignette_diff:.2f}; "
              f"{results['allocated']} intermediate pixels", flush=True)
        if label == "day":
            effects = results["individual"]
            assert effects["grain"] == effects["grainAgain"], "Static grain flickered at the same setting"
            individual = {name: decode(data) for name, data in effects.items()}
            checks = {
                "grain": distance(img, individual["grain"]),
                "aberration": distance(img, individual["aberration"]),
                "sharpen": distance(img, individual["sharpen"]),
                "brightness": distance(img, individual["brightness"]),
                "contrast": distance(img, individual["contrast"]),
                "saturation": distance(img, individual["saturation"]),
                "threshold": distance(individual["highThreshold"], individual["lowThreshold"]),
                "spread": distance(individual["tight"], individual["wide"]),
            }
            for name, change in checks.items():
                assert change > .35, f"{name} is not perceptible in the matched frame: {change:.2f}"
            print("Independent effect deltas:", {k: round(v, 2) for k, v in checks.items()}, flush=True)
            if OUT:
                out = Path(OUT)
                out.mkdir(parents=True, exist_ok=True)
                for name, image in individual.items():
                    if name != "grainAgain":
                        image.save(out / f"control-{name}.png")
                tint.save(out / "control-vignette.png")
        if OUT:
            out = Path(OUT)
            out.mkdir(parents=True, exist_ok=True)
            img.save(out / f"{label}-off.png")
            cine.save(out / f"{label}-cinematic.png")
            style.save(out / f"{label}-stylized.png")
            bloom.save(out / f"{label}-max-bloom.png")

    failure = page.evaluate("""() => {
      const fsr = world.fsr, renderer = world.renderer
      const render = renderer.render, onError = renderer.debug.onShaderError
      const present = () => {
        fsr.present(renderer)
        return renderer.domElement.toDataURL()
      }
      fsr.setEffects({ bloom: 0, vignette: 0 })
      const baseline = present()
      const callback = () => {}
      renderer.debug.onShaderError = callback
      const results = []
      try {
        for (const fail of ['shader', 'throw']) {
          fsr.display.invalidate()
          fsr.setEffects({ bloom: .5, vignette: .5 })
          renderer.render = (...args) => {
            // Model failure in the optional path, never the fallback.
            renderer.render = render
            if (fail === 'throw') throw new Error('Synthetic post-processing fault')
            renderer.debug.onShaderError(null, null, null, null)
            return render.apply(renderer, args)
          }
          const bypass = present()
          results.push(baseline === bypass && !fsr.effectsActive &&
            fsr.postIntermediatePixels === 0 && renderer.debug.onShaderError === callback)
          fsr.setEffects({ bloom: 0, vignette: 0 })
        }
      } finally {
        renderer.render = render
        renderer.debug.onShaderError = onError
      }
      fsr.display.invalidate()
      return results
    }""")
    assert failure == [True, True], failure

    # Real pause-menu settings must change the actual render graph when
    # resuming, including cold capture recovery and the fallback ocean.
    page.evaluate("""() => { rio.setWeather('clear'); rio.setTime(12); renderRio() }""")
    page.locator("#pause").click()
    page.locator("#graphicsOpen").click()
    page.locator("#gfxPreset").select_option("low")
    assert page.evaluate("world.fsr.sceneTarget.samples > 0"), "Quality should not reallocate paused buffer"
    page.locator("#gfxResume").click()
    off = page.evaluate("""() => {
      renderRio()
      const s = world.perfSnapshot().graphics
      return [s.msaa, s.shadowSize, s.mirrorSize, s.wetSize, world.uniforms.mirrorReady.value,
        world.uniforms.bias.value, world.uniforms.wetMirror.value === null]
    }""")
    assert off == [0, 0, [0, 0], [0, 0], 0, 0, True], off
    page.locator("#pause").click()
    page.locator("#graphicsOpen").click()
    page.locator("#gfxPreset").select_option("high")
    page.locator("#gfxResume").click()
    on = page.evaluate("""() => {
      renderRio()
      const s = world.perfSnapshot().graphics
      return [s.msaa, s.shadowSize, s.mirrorSize, world.uniforms.mirrorReady.value,
        world.uniforms.shadowMapRio.value !== null]
    }""")
    assert on[0] > 0 and on[1] >= 1536 and on[2][0] > 0 and on[3:] == [1, True], on
    assert not errors, errors
    print("Desktop Graphics applied on resume; Off skips captures and Quality rebuilds them", flush=True)
    browser.close()
