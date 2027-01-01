"""Exercise a trip, exit and re-entry using a touch viewport and real WebGL."""

import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from frames import manual_frames

url = os.getenv("RIO_URL", "http://127.0.0.1:3000/")
images = Path("/tmp/rio-check")
images.mkdir(exist_ok=True)
with sync_playwright() as pw:
    browser = pw.chromium.launch(
        executable_path=os.environ.get("CHROME", "/usr/bin/chromium"),
        args=[
            "--no-sandbox",
            "--enable-unsafe-swiftshader",
            "--use-angle=swiftshader",
            "--disable-dev-shm-usage",
        ],
    )
    p = browser.new_page(viewport={"width": 840, "height": 495}, has_touch=True, is_mobile=True)
    manual_frames(p)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    p.goto(url + "?start=metro", wait_until="domcontentloaded")
    p.wait_for_function("window.rio && world.frames", polling=250)
    p.evaluate("""()=>{
      window.g=world.pilot.ground
      window.skip=n=>{for(let i=0;i<n;i++)world.pilot.update(.1,performance.now())}
    }""")

    def sample(name):
        p.evaluate("renderRio()")
        assert p.evaluate("world.renderer.getContext().getError()") == 0
        p.screenshot(path=images / ("metro-" + name + ".jpg"))
        print(name, p.evaluate("rio.player.metro"), flush=True)

    assert p.evaluate("rio.player.metro.station") == 20
    p.locator("#metroRoute").tap()
    p.locator("#metroPlan section button").filter(has_text="Jardim de Alah").first.tap()
    p.keyboard.down("w")
    p.evaluate("skip(156)")
    p.keyboard.up("w")
    assert p.evaluate("g.metro.atPlatform && g.metro.y < .01")
    sample("platform")
    p.locator("#metroMain").tap()
    p.evaluate("skip(200)")
    assert p.evaluate("rio.player.metro.aboard && rio.player.metro.metres>0")
    sample("train")
    p.locator("#metroMain").tap()
    assert p.evaluate("g.metro.fast")
    p.evaluate("()=>{for(let i=0;i<400&&(g.metro.onboard||g.metro.station===20);i++)skip(1)}")
    assert p.evaluate("!rio.player.metro.aboard && rio.player.metro.station===21")
    sample("arrival")
    p.locator("#metroExit").tap()
    p.evaluate("skip(2);renderRio()")
    p.wait_for_function("g.avenue.ready", polling=500)
    p.evaluate("skip(2)")
    sample("exit")
    assert p.evaluate("!g.metro && g.mode==='walk' && !g.avenue.blocked(g.pos.x,g.pos.z,.35)")
    assert "Jardim de Alah" in p.locator("#metroMain").inner_text()
    p.locator("#metroMain").tap()
    p.evaluate("skip(1)")
    assert p.evaluate("rio.player.metro.station===21 && g.metro.y>10")
    sample("reentry")
    assert not errors, errors
    browser.close()
