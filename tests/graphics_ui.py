"""Mobile graphics, settings migration and presented pixels in the built game.

Run against a preview on port 3000; set RIO_TEST_URL for a Pages preview.
Software-rendered Chromium verifies functionality, not hardware FPS.
"""
import json
import os

from playwright.sync_api import expect, sync_playwright
from frames import manual_frames

BASE = os.environ.get("RIO_TEST_URL", "http://127.0.0.1:3000/")
T = 20000
SETTINGS = {
    "version": 3,
    "settings": {
        "masterVolume": .45, "pedestrianDensity": .8,
        "graphics": {
            "schema": 3, "msaa": 2, "shadowQuality": "medium", "reflectionQuality": "high",
            "postEnabled": True, "bloom": .96, "bloomThreshold": .58, "bloomRadius": 2.2,
            "vignette": .75, "grain": .41, "chromaticAberration": .25, "sharpen": .3,
            "brightness": -.1, "contrast": 1.17, "saturation": .8,
        },
    },
}
SAVE = json.dumps({"version": 1, "save": {
    "version": 1, "savedAt": 1798000000000, "mode":"walk",
    "position": {"x": 26352.1, "y": 1.0, "z": 5360.49},
    "yaw": .125, "timeHours": 17, "weather":"clear",
}}, separators=(",", ":"))
GFX_KEYS = {"schema", "msaa", "shadowQuality", "reflectionQuality", "ssao"}


with sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.environ.get("CHROME", "/usr/bin/chromium"),
        headless=True,
        args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
              "--disable-dev-shm-usage"],
    )
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, is_mobile=True,
                              has_touch=True, device_scale_factor=3, service_workers="block")
    page = ctx.new_page()
    errors, scripts = [], set()
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
    page.on("response", lambda r: scripts.add(r.url.rsplit("/", 1)[-1])
            if r.ok and "/assets/" in r.url else None)
    manual_frames(page)
    page.add_init_script(f"""(() => {{
      if (!localStorage.getItem('rio.settings.v1'))
        localStorage.setItem('rio.settings.v1', {json.dumps(json.dumps(SETTINGS))});
      if (!localStorage.getItem('rio.save.v1'))
        localStorage.setItem('rio.save.v1', {json.dumps(SAVE)});
    }})()""")
    page.goto(BASE.rstrip("/") + "/#walk", wait_until="domcontentloaded")
    page.wait_for_function("""window.world?.frames > 0 && window.rio?.player.loaded &&
        !document.getElementById('loading')""", polling=60)
    expected = set(os.environ.get("RIO_TEST_ASSETS", "").split())
    assert expected.issubset(scripts), (expected, scripts)
    prefs = page.evaluate("world.settings.settings")
    assert set(prefs["graphics"]) == GFX_KEYS
    assert prefs["graphics"] == {"schema":4,"ssao":"medium","msaa":2,"shadowQuality":"medium","reflectionQuality":"high"}
    assert prefs["masterVolume"] == .45 and prefs["pedestrianDensity"] == .8
    snapshot = page.evaluate("world.perfSnapshot()")
    assert snapshot["lastPassDrawCalls"] == 1
    assert not snapshot["fsrEnabled"] and snapshot["renderRatio"] == snapshot["outputRatio"] == 1
    pixels = page.evaluate("""() => {
      const {renderer, fsr} = world, target = fsr.sceneTarget
      const size = 64, x = Math.floor((target.width - size) / 2)
      const y = Math.floor((target.height - size) / 2)
      const scene = new Uint8Array(size * size * 4), canvas = new Uint8Array(scene.length)
      renderer.readRenderTargetPixels(target, x, y, size, size, scene)
      fsr.present(renderer, world.camera)
      const gl = renderer.getContext()
      gl.readPixels(x, y, size, size, gl.RGBA, gl.UNSIGNED_BYTE, canvas)
      let differing = 0, nonzero = 0
      for (let i = 0; i < scene.length; i++) {
        if (i % 4 === 3) continue
        if (scene[i] > 0) nonzero++
        if (canvas[i] > scene[i]+1 || canvas[i] < scene[i]*.63-1) differing++
      }
      return [differing, nonzero, 'display' in fsr || 'setEffects' in fsr]
    }""")
    assert pixels[0] == 0 and pixels[1] > 0 and not pixels[2], pixels
    print("SSAO stays within its attenuation bounds at 1×", flush=True)
    gfx = snapshot["graphics"]
    assert {"preset", "msaa", "shadowQuality", "reflectionQuality", "ssao"}.issubset(gfx)
    assert not any(k.lower().startswith("post") or k in ("bloom","vignette","grain") for k in gfx)
    assert gfx["msaa"] == 2 and gfx["reflectionQuality"] == "high"
    print("Preview assets loaded; v3 effects discarded, render preferences preserved", sorted(expected), flush=True)

    loc = page.locator

    def reachable(id):
        control = loc("#" + id)
        control.scroll_into_view_if_needed(timeout=T)
        assert control.evaluate("""el => {
          const b = el.getBoundingClientRect()
          return el.contains(document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2))
        }"""), f"{id} covered or clipped"
        return control

    def tap(id):
        reachable(id).tap(timeout=T)

    tap("pause")
    expect(loc("#continueGame")).to_be_enabled(timeout=T)
    tap("graphicsOpen")
    expect(loc("#graphicsBack")).to_be_focused(timeout=T)
    expect(loc("#gfxPreset")).to_have_value("custom", timeout=T)
    expect(loc("#gfxMsaa")).to_have_value("2", timeout=T)
    expect(loc("#gfxReflection")).to_have_value("high", timeout=T)
    assert loc("#graphicsPanel").get_by_text("Post-processing", exact=False).count() == 0
    assert loc("#gfxFxEnabled, #gfxFxPreset, #gfxResetFx, #gfxBloom, #gfxVignette, #gfxGrain").count() == 0
    reachable("gfxPreset").select_option("medium", timeout=T)

    page.set_viewport_size({"width": 844, "height": 390})
    page.wait_for_function("innerWidth === 844 && innerHeight === 390", timeout=T)
    for name in ("graphicsBack", "gfxPreset", "gfxMsaa", "gfxShadow", "gfxReflection", "gfxSsao",
                 "gfxReset", "gfxResume"):
        assert reachable(name).bounding_box(timeout=T)["height"] >= 42
    tap("graphicsBack")
    expect(loc("#graphicsOpen")).to_be_focused(timeout=T)
    reachable("sun")
    tap("resume")
    expect(loc("#shade")).to_be_hidden(timeout=T)
    page.evaluate("renderRio()")
    gfx = page.evaluate("world.perfSnapshot().graphics")
    assert gfx["preset"] == "medium" and gfx["shadowQuality"] == gfx["reflectionQuality"] == "medium"
    assert gfx["msaa"] == 2
    assert page.evaluate("world.perfSnapshot().lastPassDrawCalls") > 0
    saved = page.evaluate("JSON.parse(localStorage.getItem('rio.settings.v1'))")
    assert saved["version"] == 4 and set(saved["settings"]["graphics"]) == GFX_KEYS
    assert saved["settings"]["masterVolume"] == .45 and saved["settings"]["pedestrianDensity"] == .8
    assert page.evaluate("localStorage.getItem('rio.save.v1')") == SAVE

    page.set_viewport_size({"width": 390, "height": 844})
    stick, knob = loc("#stick"), loc("#stick i")

    def centre(el):
        b = el.bounding_box(timeout=T)
        assert b
        return b["x"] + b["width"]/2, b["y"] + b["height"]/2

    sx, sy = centre(stick)
    kx, ky = centre(knob)
    assert abs(sx - kx) < 1 and abs(sy - ky) < 1
    cdp = ctx.new_cdp_session(page)
    for action, y in [("touchStart", sy), ("touchMove", sy + 50)]:
        cdp.send("Input.dispatchTouchEvent", {
            "type": action, "touchPoints": [{"id":1,"x":sx,"y":y}],
        })
    page.wait_for_function("world.pilot.move.z < -.99", timeout=T)
    cdp.send("Input.dispatchTouchEvent", {"type":"touchEnd","touchPoints":[]})
    page.wait_for_function("world.pilot.move.lengthSq() === 0", timeout=T)
    kx, ky = centre(knob)
    assert abs(sx - kx) < 1 and abs(sy - ky) < 1
    assert not errors, errors
    print("PASS: no post-FX UI, portrait/landscape controls and rendering, save preserved, joystick passed", flush=True)
    browser.close()

