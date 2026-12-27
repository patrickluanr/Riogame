"""Check game entry points, the pause menu and business search."""
from playwright.sync_api import sync_playwright
from frames import manual_frames
import os

with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=os.environ.get("CHROME", "/usr/bin/chromium"),
        args=["--no-sandbox", "--enable-unsafe-swiftshader", "--use-angle=swiftshader"],
    )
    for touch in (False, True):
        page = browser.new_page(
            viewport={"width": 390, "height": 844} if touch else {"width": 960, "height": 640},
            is_mobile=touch, has_touch=touch,
        )
        errors = []
        page.on("pageerror", lambda err: errors.append(str(err)))
        page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        manual_frames(page)
        page.goto("http://127.0.0.1:3000/" + ("#city" if touch else ""))
        page.wait_for_function("window.rio && world.frames && rio.player.loaded", polling=100)
        assert page.evaluate("rio.player.mode") == "drive"
        assert not page.locator("#fly,#orbit").count()
        page.locator("#mini").click()
        page.locator("#atlas input").fill("Museu do Amanhã")
        page.locator(".atlasSearch button").first.click()
        page.wait_for_function("document.querySelector('.atlasBar span').textContent.startsWith('Drive ·')")
        page.locator(".atlasBar button").last.click()
        page.locator("#gpsDistance").wait_for()
        page.locator("#pause").click()
        page.locator("#find").fill("Habib")
        page.locator("#places button").first.wait_for()
        assert "Habib" in page.locator("#places button").first.inner_text()
        page.keyboard.press("Escape")
        assert not page.evaluate("world.pilot.paused")
        page.keyboard.press("f")
        assert page.evaluate("rio.player.mode==='walk' && world.pilot.ground.nearby")
        page.keyboard.press("f")
        assert page.evaluate("rio.player.mode==='drive'")
        assert not errors, errors
        page.close()
    browser.close()
