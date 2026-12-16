"""Exercise the wet-road and night passes and a second neighborhood on the built app."""

import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from frames import manual_frames

out = Path("/tmp/rio-check")
out.mkdir(exist_ok=True)
with sync_playwright() as play:
    browser = play.chromium.launch(
        executable_path=os.environ.get("CHROME", "/usr/bin/chromium"),
        headless=True,
        args=[
            "--no-sandbox",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            "--disable-dev-shm-usage",
        ],
    )
    page = browser.new_page(viewport={"width": 966, "height": 610})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    manual_frames(page)
    page.goto("http://127.0.0.1:3000/?time=17.3&weather=clearing#drive")
    page.wait_for_function(
        "window.world && world.frames && rio.player.loaded", polling=60
    )
    page.wait_for_timeout(510)

    def shot(label):
        page.screenshot(path=out / (label + ".jpg"), quality=94)
        print(
            label,
            page.evaluate(
                """()=>[world.weather,world.time,world.renderer.info.render,
          world.pilot.ground.avenue.lights.length,world.pilot.ground.avenue.traffic.agents.length]"""
            ),
            flush=True,
        )
        assert not errors, errors

    shot("after-rain")
    assert page.evaluate(
        'world.weather==="clearing" && world.time===17.3 && world.uniforms.wetMirror.value!==null'
    )
    page.locator("#pause").click()
    page.locator("#sun").press("End")
    page.locator("[data-climate=rain]").click()
    page.locator("#resume").click()
    page.keyboard.press("c")
    page.evaluate("renderRio()")
    assert page.evaluate(
        'world.weather==="rain"&&world.drops.visible&&world.pilot.ground.hood'
    )
    shot("rain-hood")
    page.keyboard.press("c")
    page.evaluate("""async()=>{
      rio.setWeather("clear");rio.setTime(14.5)
      const g=world.pilot.ground
      await g.enter("drive",{...world.pilot.view,x:27176,z:-1393})
      g.update(.016,performance.now());world.city.refresh(world.camera);world.city.stream()
      await g.avenue.refresh(g.pos.x,g.pos.z)
      renderRio()
    }""")
    assert page.evaluate("""()=>{const a=world.pilot.ground.avenue
      return a.ready&&a.profiles.some(s=>s.corners?.length)&&a.profiles.some(s=>s.signals?.length)
    }""")
    assert page.locator("time").text_content() == "14:30"
    shot("centro")
    browser.close()
