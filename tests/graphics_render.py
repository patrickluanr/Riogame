"""Matched pixel checks for the built game's display pipeline.

Use Chromium with WebGL 2 and the game preview on port 3000. SwiftShader
is a functional test only. Set RIO_GRAPHICS_OUT for optional A/B captures.
"""
from io import BytesIO
from pathlib import Path
import base64
import os

from PIL import Image, ImageChops
from playwright.sync_api import sync_playwright
from frames import manual_frames


BASE = os.environ.get("RIO_TEST_URL", "http://127.0.0.1:3000/").rstrip("/")
OUT = os.environ.get("RIO_GRAPHICS_OUT")


def decode(data_url):
    return Image.open(BytesIO(base64.b64decode(data_url.split(",", 1)[1]))).convert("RGB")


with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=os.environ.get("CHROME", "/usr/bin/chromium"),
        args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
              "--disable-dev-shm-usage"],
    )
    context = browser.new_context(viewport={"width": 840, "height": 540}, service_workers="block")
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

    for label, hours, weather in [("day", 12, "clear"), ("night", 20, "clear"), ("rain", 15, "rain")]:
        results = page.evaluate("""([hours, weather]) => {
          rio.setTime(hours)
          rio.setWeather(weather)
          renderRio()
          const fsr = world.fsr
          const capture = (bloom, vignette) => {
            fsr.setEffects({bloom, vignette})
            fsr.present(world.renderer)
            return world.renderer.domElement.toDataURL()
          }
          // Every comparison reads the same retained scene texture,
          // without moving the camera or re-simulating waves/crowds/rain.
          const baseline = capture(0, 0)
          const vignette = capture(0, .75)
          if (fsr.postIntermediatePixels) throw new Error('Vignette allocated bloom targets')
          const bloom = capture(1, 0)
          const styled = capture(.6, .5)
          const allocated = fsr.postIntermediatePixels
          const bypass = capture(0, 0)
          return { baseline, vignette, bloom, styled, bypass, allocated, released: fsr.postIntermediatePixels }
        }""", [hours, weather])
        img = decode(results["baseline"])
        vignette = decode(results["vignette"])
        bloom = decode(results["bloom"])
        styled = decode(results["styled"])
        assert img.getextrema() != ((0, 0), (0, 0), (0, 0)), "Black baseline"
        assert results["baseline"] == results["bypass"], "Disabled path must exactly match normal present"
        assert ImageChops.difference(img, vignette).getbbox(), f"{label}: vignette has no effect"
        assert ImageChops.difference(img, styled).getbbox(), f"{label}: composite has no effect"
        # Vignette preserves the world centre; this excludes a global
        # darkening or double-grade being mistaken for working optics.
        x, y = img.width // 2, img.height // 2
        centre = (x - 20, y - 20, x + 20, y + 20)
        assert ImageChops.difference(img.crop(centre), vignette.crop(centre)).getbbox() is None
        assert 0 < results["allocated"] <= 2 * ((img.width + 3) // 4) * ((img.height + 3) // 4)
        assert results["released"] == 0
        halo = ImageChops.difference(img, bloom).getbbox()
        if label == "day":
            assert halo, "Daylight bloom has no visible effect on actual highlights"
        print(f"{label}: exact bypass, vignette, combined output; bloom region={halo}; "
              f"{results['allocated']} intermediate pixels", flush=True)
        if OUT:
            out = Path(OUT)
            out.mkdir(parents=True, exist_ok=True)
            img.save(out / f"{label}-off.png")
            styled.save(out / f"{label}-fx.png")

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
