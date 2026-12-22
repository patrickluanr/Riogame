"""Exercise the expanded post-processing controls in the built game.

Use RIO_TEST_URL for a Pages-layout preview (defaults to port 3000).
CHROME can point to headless Chromium. Software-rendered mobile emulation
validates interaction and applied settings, not real-device performance.
"""

import math
import os

from playwright.sync_api import expect, sync_playwright
from frames import manual_frames

BASE = os.environ.get("RIO_TEST_URL", "http://127.0.0.1:3000/").rstrip("/")
READY = "window.world?.frames > 0 && window.rio?.player.loaded && !document.getElementById('loading')"
KEY = "rio.settings.v1"
TIMEOUT = 15000
PORTRAIT = {"width": 390, "height": 844}
LANDSCAPE = {"width": 844, "height": 390}
SLIDERS = [
    "Bloom", "BloomThreshold", "BloomRadius", "Vignette", "Grain",
    "ChromaticAberration", "Sharpen", "Brightness", "Contrast", "Saturation",
]


def close(a, b):
    return math.isclose(float(a), float(b), abs_tol=1e-6)


def centre(locator):
    box = locator.bounding_box(timeout=TIMEOUT)
    assert box is not None
    return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2


def reachable(locator):
    locator.scroll_into_view_if_needed(timeout=TIMEOUT)
    assert locator.evaluate("""el => {
      const r = el.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2
      return x >= 0 && x < innerWidth && y >= 0 && y < innerHeight
        && el.contains(document.elementFromPoint(x, y))
    }"""), f"Control is clipped or covered: {locator}"


def touch_range(locator, ratio):
    reachable(locator)
    box = locator.bounding_box(timeout=TIMEOUT)
    assert box and box["width"] > 44 and box["height"] >= 42
    locator.tap(position={"x": int(box["width"] * ratio), "y": int(box["height"] / 2)},
                timeout=TIMEOUT)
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
        viewport=PORTRAIT, is_mobile=True, has_touch=True,
        device_scale_factor=3, service_workers="block",
    )
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda exc: errors.append(str(exc)))
    page.on("console", lambda msg: errors.append(msg.text) if msg.type == "error" else None)
    manual_frames(page)
    page.add_init_script(f"""(() => {{
      if (!localStorage.getItem('{KEY}')) localStorage.setItem('{KEY}', JSON.stringify({{
        version: 2,
        settings: {{ masterVolume: .45, graphics: {{ schema: 2, bloom: .25,
          vignette: .2, msaa: 2, shadowQuality: 'medium', reflectionQuality: 'high' }} }}
      }}))
    }})()""")
    page.goto(BASE + "/#walk", wait_until="domcontentloaded")
    page.wait_for_function(READY, polling=60)
    find = page.locator
    preset = find("#gfxPreset")
    fx_preset = find("#gfxFxPreset")
    enabled = find("#gfxFxEnabled")
    bloom = find("#gfxBloom")
    threshold = find("#gfxBloomThreshold")
    radius = find("#gfxBloomRadius")
    vignette = find("#gfxVignette")
    sliders = {name: find("#gfx" + name) for name in SLIDERS}
    reset_fx = find("#gfxResetFx")

    def tap(locator):
        reachable(locator)
        locator.tap(timeout=TIMEOUT)

    def open_graphics():
        expect(find("#shade")).to_be_hidden(timeout=TIMEOUT)
        find("#pause").tap(timeout=TIMEOUT)
        expect(find("#shade")).to_be_visible(timeout=TIMEOUT)
        tap(find("#graphicsOpen"))
        expect(find("#graphicsPanel")).to_be_visible(timeout=TIMEOUT)
        expect(find("#graphicsBack")).to_be_focused(timeout=TIMEOUT)
        expect(find("#graphicsApplyNote")).to_contain_text("resume", timeout=TIMEOUT)

    def resume():
        tap(find("#gfxResume"))
        expect(find("#shade")).to_be_hidden(timeout=TIMEOUT)
        page.evaluate("renderRio()")
        return page.evaluate("world.perfSnapshot().graphics")

    def select(locator, option):
        reachable(locator)
        locator.select_option(option, timeout=TIMEOUT)

    def current_values():
        return {name: float(locator.input_value()) for name, locator in sliders.items()}

    open_graphics()
    expect(enabled).to_be_checked(timeout=TIMEOUT)
    expect(fx_preset).to_have_value("custom", timeout=TIMEOUT)
    expect(preset).to_have_value("custom", timeout=TIMEOUT)
    expect(find("#gfxMsaa")).to_have_value("2", timeout=TIMEOUT)
    expect(find("#gfxShadow")).to_have_value("medium", timeout=TIMEOUT)
    expect(find("#gfxReflection")).to_have_value("high", timeout=TIMEOUT)
    assert close(bloom.input_value(), .25) and close(vignette.input_value(), .2)
    assert page.evaluate("world.settings.settings.masterVolume") == .45
    assert page.evaluate("world.perfSnapshot().graphics.postFxActive")
    print("PR 24 settings migrated; old Bloom/Vignette and render choices preserved", flush=True)

    select(fx_preset, "cinematic")
    expect(fx_preset).to_have_value("cinematic", timeout=TIMEOUT)
    cinematic = current_values()
    assert cinematic["Bloom"] > 0 and cinematic["Vignette"] > 0
    expect(preset).to_have_value("custom", timeout=TIMEOUT)
    select(fx_preset, "stylized")
    expect(fx_preset).to_have_value("stylized", timeout=TIMEOUT)
    assert current_values() != cinematic
    select(fx_preset, "neutral")
    assert close(bloom.input_value(), 0)
    expect(threshold).to_be_disabled(timeout=TIMEOUT)
    expect(radius).to_be_disabled(timeout=TIMEOUT)
    assert touch_range(bloom, .85) >= .65
    expect(threshold).to_be_enabled(timeout=TIMEOUT)
    expect(radius).to_be_enabled(timeout=TIMEOUT)
    for name, ratio in {"BloomThreshold": .2, "BloomRadius": .85, "Vignette": .78,
                        "Grain": .8, "ChromaticAberration": .7, "Sharpen": .65,
                        "Brightness": .75, "Contrast": .8, "Saturation": .8}.items():
        before = float(sliders[name].input_value())
        after = touch_range(sliders[name], ratio)
        assert not close(before, after), (name, before, after)
    tuned = current_values()
    expect(fx_preset).to_have_value("custom", timeout=TIMEOUT)
    select(preset, "medium")
    assert current_values() == tuned

    page.set_viewport_size(LANDSCAPE)
    page.wait_for_function("innerWidth === 844 && innerHeight === 390", timeout=TIMEOUT)
    for selector in (
        "#graphicsBack", "#gfxPreset", "#gfxMsaa", "#gfxShadow", "#gfxReflection",
        "#gfxFxEnabled", "#gfxFxPreset", *("#gfx" + name for name in SLIDERS),
        "#gfxResetFx", "#gfxReset", "#gfxResume"
    ):
        reachable(find(selector))
    for control in find("#graphicsPanel select, #graphicsPanel input[type=range], #graphicsPanel button").all():
        assert control.bounding_box(timeout=TIMEOUT)["height"] >= 42, f"Small target: {control}"
    tap(find("#graphicsBack"))
    expect(find("#graphicsPanel")).to_be_hidden(timeout=TIMEOUT)
    expect(find("#graphicsOpen")).to_be_focused(timeout=TIMEOUT)
    reachable(find("#sun"))
    tap(find("#graphicsOpen"))
    print("Touch edited all ten effects; all Graphics controls reachable in short landscape", flush=True)

    # Switch off through the actual checkbox. No new render happens until Resume.
    tap(enabled)
    expect(enabled).not_to_be_checked(timeout=TIMEOUT)
    expect(fx_preset).to_be_disabled(timeout=TIMEOUT)
    for locator in sliders.values():
        expect(locator).to_be_disabled(timeout=TIMEOUT)
    expect(preset).to_be_enabled(timeout=TIMEOUT)
    assert current_values() == tuned
    assert page.evaluate("world.perfSnapshot().graphics.postFxActive")
    off = resume()
    assert not off["postEnabled"] and not off["postFxActive"] and off["postIntermediatePixels"] == 0
    assert close(off["bloom"], tuned["Bloom"]), "Bypass should retain chosen strength"
    assert off["shadowQuality"] == off["reflectionQuality"] == "medium"

    page.set_viewport_size(PORTRAIT)
    open_graphics()
    expect(enabled).not_to_be_checked(timeout=TIMEOUT)
    tap(enabled)
    expect(enabled).to_be_checked(timeout=TIMEOUT)
    assert current_values() == tuned
    active = resume()
    assert active["postEnabled"] and active["postFxActive"] and active["postIntermediatePixels"] > 0
    for name, value in tuned.items():
        key = name[0].lower() + name[1:]
        assert close(active[key], value), (name, value, active[key])
    assert active["shadowQuality"] == active["reflectionQuality"] == "medium"
    envelope = page.evaluate(f"JSON.parse(localStorage.getItem('{KEY}'))")
    assert envelope["version"] == 3
    assert envelope["settings"]["graphics"]["schema"] == 3
    assert envelope["settings"]["masterVolume"] == .45
    assert page.evaluate("localStorage.getItem('rio.save.v1')") is None
    print("Resume applied master bypass and restored effects with render quality intact", flush=True)

    page.reload(wait_until="domcontentloaded")
    page.wait_for_function(READY, polling=60)
    open_graphics()
    expect(enabled).to_be_checked(timeout=TIMEOUT)
    expect(preset).to_have_value("medium", timeout=TIMEOUT)
    expect(fx_preset).to_have_value("custom", timeout=TIMEOUT)
    assert current_values() == tuned
    if os.environ.get("RIO_TEST_SCREENSHOT"):
        reachable(fx_preset)
        page.screenshot(path=os.environ["RIO_TEST_SCREENSHOT"], scale="css")
    tap(reset_fx)
    expect(fx_preset).to_have_value("neutral", timeout=TIMEOUT)
    expect(enabled).to_be_checked(timeout=TIMEOUT)
    expect(preset).to_have_value("medium", timeout=TIMEOUT)
    assert close(bloom.input_value(), 0) and close(vignette.input_value(), 0)
    expect(threshold).to_be_disabled(timeout=TIMEOUT)
    expect(radius).to_be_disabled(timeout=TIMEOUT)
    tap(find("#gfxResume"))
    expect(find("#shade")).to_be_hidden(timeout=TIMEOUT)

    # Touch movement should still work after the long settings menu closes.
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
    print("Expanded Post FX mobile suite passed, including reload, reset and joystick", flush=True)
    browser.close()

