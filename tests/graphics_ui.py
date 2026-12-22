"""Exercise graphics settings through the built game on a touch viewport.

Run against a preview on port 3000 (override RIO_TEST_URL for Pages builds).
Chromium's SwiftShader validates browser behavior, not mobile GPU performance.
"""

import os

from playwright.sync_api import expect, sync_playwright
from frames import manual_frames


BASE = os.environ.get("RIO_TEST_URL", "http://127.0.0.1:3000/").rstrip("/")
READY = "window.rio && window.world?.frames > 0 && rio.player.loaded"
PREFS = "world.settings.settings"
KEY = "rio.settings.v1"
TIMEOUT = 7000
PORTRAIT = {"width": 390, "height": 844}
LANDSCAPE = {"width": 844, "height": 390}


def centre(locator):
    box = locator.bounding_box()
    assert box is not None
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def reachable(locator):
    locator.scroll_into_view_if_needed()
    assert locator.evaluate("""el => {
      const box = el.getBoundingClientRect()
      const x = box.x + box.width / 2, y = box.y + box.height / 2
      return x >= 0 && x < innerWidth && y >= 0 && y < innerHeight
        && el.contains(document.elementFromPoint(x, y))
    }"""), f"Control is clipped or covered: {locator}"


def set_range(locator):
    reachable(locator)
    # Tap within the track, rather than mutating an input value from Evaluate.
    box = locator.bounding_box()
    assert box and box['width'] > 44
    locator.tap(position={"x": int(box["width"] * .74), "y": int(box["height"] / 2)})
    return float(locator.input_value())


with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=os.environ.get("CHROME", "/usr/bin/chromium"),
        headless=True,
        args=[
            "--no-sandbox", "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader", "--disable-dev-shm-usage",
        ],
    )
    ctx = browser.new_context(
        viewport=PORTRAIT, is_mobile=True, has_touch=True, device_scale_factor=3,
        service_workers="block",
    )
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
    manual_frames(page)

    # Start with a returning player's settings. Never re-seed on reload.
    page.add_init_script(f"""(() => {{
      if (!localStorage.getItem('{KEY}')) localStorage.setItem('{KEY}', JSON.stringify({{
        version: 1,
        settings: {{ masterVolume: .45, graphics: {{ preset: 'ultra', postFx: true,
          bloom: .45, grain: .2, chromaticAberration: .25, vignette: .3,
          msaa: 2, shadowQuality: 'medium', reflectionQuality: 'ultra' }} }}
      }}))
    }})()""")
    page.goto(BASE + "/#walk", wait_until="domcontentloaded")
    page.wait_for_function(READY, polling=60)
    find = page.locator
    expect(find("#shade")).to_be_hidden(timeout=TIMEOUT)
    boot_render = page.evaluate("world.perfSnapshot().graphics")
    assert boot_render["msaa"] == 2 and boot_render["bloom"] == 0

    def open_graphics():
        find("#pause").tap()
        expect(find("#shade")).to_be_visible(timeout=TIMEOUT)
        reachable(find("#graphicsOpen"))
        find("#graphicsOpen").tap()
        expect(find("#graphicsPanel")).to_be_visible(timeout=TIMEOUT)
        expect(find("#graphicsBack")).to_be_focused(timeout=TIMEOUT)
        expect(find("#graphicsOpen")).to_have_attribute("aria-expanded", "true", timeout=TIMEOUT)
        expect(find("#graphicsApplyNote")).to_contain_text("resume", timeout=TIMEOUT)

    open_graphics()
    preset = find("#gfxPreset")
    msaa = find("#gfxMsaa")
    shadow = find("#gfxShadow")
    reflection = find("#gfxReflection")
    bloom = find("#gfxBloom")
    vignette = find("#gfxVignette")
    reset = find("#gfxReset")

    expect(msaa).to_have_value("2", timeout=TIMEOUT)
    expect(shadow).to_have_value("medium", timeout=TIMEOUT)
    expect(reflection).to_have_value("high", timeout=TIMEOUT)
    expect(bloom).to_have_value("0", timeout=TIMEOUT)
    expect(vignette).to_have_value("0", timeout=TIMEOUT)
    assert page.evaluate(f"{PREFS}.masterVolume") == .45

    reachable(reset)
    reset.tap()
    expect(preset).to_have_value("high", timeout=TIMEOUT)
    expect(msaa).to_have_value("4", timeout=TIMEOUT)
    reachable(preset)
    preset.select_option("low")
    expect(preset).to_have_value("low", timeout=TIMEOUT)
    expect(msaa).to_have_value("0", timeout=TIMEOUT)
    assert set_range(bloom) > .25
    # Artistic effects should not reclassify render quality.
    expect(preset).to_have_value("low", timeout=TIMEOUT)
    reachable(msaa)
    msaa.select_option("4")
    expect(preset).to_have_value("custom", timeout=TIMEOUT)
    bloom_value = bloom.input_value()
    preset.select_option("medium")
    expect(preset).to_have_value("medium", timeout=TIMEOUT)
    expect(bloom).to_have_value(bloom_value, timeout=TIMEOUT)
    assert set_range(vignette) > .25
    vignette_value = vignette.input_value()

    page.set_viewport_size(LANDSCAPE)
    page.wait_for_function("innerWidth === 844 && innerHeight === 390", timeout=TIMEOUT)
    for control in ["#graphicsBack", "#gfxPreset", "#gfxMsaa", "#gfxShadow",
                    "#gfxReflection", "#gfxBloom", "#gfxVignette", "#gfxReset"]:
        reachable(find(control))
    assert find("#graphicsPanel").evaluate("""el =>
      [...el.querySelectorAll('select, input[type=range], button')]
        .every(control => control.getBoundingClientRect().height >= 42)
    """), "Short landscape has undersized touch controls"
    assert page.evaluate("world.perfSnapshot().graphics.bloom") == 0
    find("#graphicsBack").tap()
    expect(find("#graphicsPanel")).to_be_hidden(timeout=TIMEOUT)
    expect(find("#shade")).to_be_visible(timeout=TIMEOUT)
    expect(find("#graphicsOpen")).to_be_focused(timeout=TIMEOUT)
    reachable(find("#sun"))
    find("#resume").tap()
    expect(find("#shade")).to_be_hidden(timeout=TIMEOUT)

    page.evaluate("renderRio()")
    rendered = page.evaluate("world.perfSnapshot().graphics")
    assert rendered["bloom"] == float(bloom_value) and rendered["vignette"] == float(vignette_value)
    assert rendered["shadowQuality"] == rendered["reflectionQuality"] == "medium"
    envelope = page.evaluate(f"JSON.parse(localStorage.getItem('{KEY}'))")
    assert envelope["version"] == 3
    stored = envelope["settings"]
    assert stored["masterVolume"] == .45
    assert stored["graphics"]["schema"] == 3
    assert stored["graphics"]["bloom"] == float(bloom_value)
    assert stored["graphics"]["vignette"] == float(vignette_value)
    assert page.evaluate("localStorage.getItem('rio.save.v1')") is None

    page.set_viewport_size(PORTRAIT)
    page.reload(wait_until="domcontentloaded")
    page.wait_for_function(READY, polling=60)
    open_graphics()
    expect(preset).to_have_value("medium", timeout=TIMEOUT)
    expect(bloom).to_have_value(bloom_value, timeout=TIMEOUT)
    expect(vignette).to_have_value(vignette_value, timeout=TIMEOUT)
    reset.tap()
    expect(preset).to_have_value("high", timeout=TIMEOUT)
    expect(bloom).to_have_value("0", timeout=TIMEOUT)
    expect(vignette).to_have_value("0", timeout=TIMEOUT)
    assert page.evaluate(f"{PREFS}.masterVolume") == .45
    find("#gfxResume").tap()
    expect(find("#shade")).to_be_hidden(timeout=TIMEOUT)

    # Returning from graphics must restore the existing portrait joystick.
    stick, knob = find("#stick"), find("#stick i")
    sx, sy = centre(stick)
    kx, ky = centre(knob)
    assert abs(sx - kx) < 1 and abs(sy - ky) < 1
    cdp = ctx.new_cdp_session(page)
    for kind, y in [("touchStart", sy), ("touchMove", sy + 50)]:
        cdp.send("Input.dispatchTouchEvent", {
            "type": kind, "touchPoints": [{"x": sx, "y": y, "id": 1}],
        })
    page.wait_for_function("world.pilot.move.z < -.99", timeout=TIMEOUT)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_function("world.pilot.move.lengthSq() === 0", timeout=TIMEOUT)
    kx, ky = centre(knob)
    assert abs(sx - kx) < 1 and abs(sy - ky) < 1
    assert not errors, errors
    print("Graphics touch layout, migration, presets, reset, persistence and joystick passed", flush=True)
    browser.close()

