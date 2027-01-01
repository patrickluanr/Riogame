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
    p = browser.new_page(viewport={"width": 660, "height": 390}, has_touch=True, is_mobile=True)
    manual_frames(p)
    errors = []
    p.on("pageerror", lambda e: errors.append(str(e)))
    p.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    p.goto(url + "?start=metro", wait_until="domcontentloaded")
    p.wait_for_function("window.rio && world.frames", polling=250)
    p.evaluate("""()=>{
      window.g=world.pilot.ground
      window.cam=world.camera
      window.cityScene=world.scene
      window.skip=n=>{for(let i=0;i<n;i++)world.pilot.update(.1,performance.now())}
    }""")

    def sample(name):
        p.evaluate("renderRio()")
        assert p.evaluate("world.renderer.getContext().getError()") == 0
        assert p.evaluate("world.camera===cam && world.scene===cityScene")
        p.screenshot(path=images / ("metro-" + name + ".jpg"))
        print(name, p.evaluate("rio.player.metro"), flush=True)

    assert p.evaluate("!g.metro")
    p.keyboard.down("w")
    p.evaluate("()=>{for(let i=0;i<32&&!g.metro;i++)skip(1); skip(9)}")
    p.keyboard.up("w")
    assert p.evaluate("g.metro.station===20 && g.metro.level===0")
    sample("stairs")
    p.locator("#metroRoute").tap()
    p.locator("#metroPlan section button").filter(has_text="Jardim de Alah").first.tap()
    p.locator("#metroMain").tap()
    p.evaluate("()=>{for(let i=0;i<2000&&g.metro.walk.length;i++)skip(1);skip(4)}")
    assert p.evaluate("g.metro.atPlatform && g.metro.y < .01")
    sample("platform")
    p.locator("#metroMain").tap()
    p.evaluate("()=>{for(let i=0;i<400&&!g.metro.trip;i++)skip(1);skip(80)}")
    assert p.evaluate("g.metro.onboard && g.metro.trip.distance>0")
    sample("train")
    p.locator("#metroMain").tap()
    assert p.evaluate("g.metro.fast")
    p.evaluate("()=>{for(let i=0;i<400&&(g.metro.onboard||g.metro.station===20);i++)skip(1)}")
    assert p.evaluate("!g.metro.onboard && g.metro.station===21")
    sample("arrival")
    p.locator("#metroExit").tap()
    p.evaluate("()=>{for(let i=0;i<2000&&g.metro?.walk.length;i++)skip(1)}")
    assert p.evaluate("!g.metro && g.mode==='walk'")
    p.evaluate("renderRio()")
    p.wait_for_function("!g.avenue.busy", polling=500)
    p.evaluate("()=>g.avenue.refresh(g.pos.x,g.pos.z)")
    p.evaluate("skip(2)")
    sample("exit")
    assert p.evaluate("!g.avenue.blocked(g.pos.x,g.pos.z,.35)")
    assert p.locator("#metroMain").is_hidden()
    p.keyboard.down("s")
    p.evaluate("skip(9)")
    p.keyboard.up("s")
    assert p.evaluate("g.metro.station===21 && g.metro.level===0")
    p.keyboard.down("w")
    p.evaluate("skip(16)")
    p.keyboard.up("w")
    assert p.evaluate("!g.metro && g.mode==='walk'")
    assert not errors, errors
    browser.close()
