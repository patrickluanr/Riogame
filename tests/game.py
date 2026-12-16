"""Exercise the built app's driving, walking and collision state. Browser rendering is software-only on CI."""

import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from frames import manual_frames

out = Path("/tmp/rio-check")
out.mkdir(exist_ok=True)
with sync_playwright() as p:
    b = p.chromium.launch(
        executable_path=os.environ.get("CHROME", "/usr/bin/chromium"),
        args=[
            "--no-sandbox",
            "--enable-unsafe-swiftshader",
            "--use-angle=swiftshader",
            "--disable-dev-shm-usage",
        ],
    )
    page = b.new_page(viewport={"width": 968, "height": 664})
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    manual_frames(page)
    page.goto("http://127.0.0.1:3000/#drive")
    page.wait_for_function(
        "window.world && world.frames>0 && world.pilot.ground.avenue.ready", polling=60
    )
    page.screenshot(path=out / "drive.jpg", quality=95)
    assert page.locator("#drive").get_attribute("aria-pressed") == "true"
    print("Driving screenshot", errors, flush=True)
    # Step a deterministic 5-second simulation so the result is independent of GPU speed.
    test = page.evaluate("""()=>{
 const g=world.pilot.ground,b=g.pos.clone()
 g.keys.add("KeyW")
 for(let i=0;i<180;i++)g.update(1/60,i*1000/60)
 const dist=g.pos.distanceTo(b),speed=g.speed,road=g.street,offset=g.avenue.locate(g.pos.x,g.pos.z,true).off
 g.keys.clear()
 g.keys.add("Space")
 for(let i=0;i<120;i++)g.update(1/60,i*1000/60)
 g.keys.clear()
 return {dist,speed,road,offset,stopped:g.speed,features:g.avenue.obstacles.length,trees:g.avenue.trees.children.reduce((a,b)=>a+b.count,0)}
 }""")
    print(test, flush=True)
    assert (
        test["speed"] > 5
        and test["dist"] > 16
        and test["stopped"] == 0
        and test["offset"] < 0
    )
    page.locator("#walk").click()
    assert page.locator("#walk").get_attribute("aria-pressed") == "true"
    assert page.evaluate("world.pilot.ground.car.group.visible")
    page.evaluate("""async()=>{
      const g=world.pilot.ground
      await g.avenue.refresh(g.pos.x,g.pos.z)
      renderRio()
    }""")
    page.wait_for_function(
        'world.pilot.ground.mode==="walk" && world.pilot.ground.avenue.ready'
    )
    walk = page.evaluate("""()=>{
 const g=world.pilot.ground,b=g.pos.clone()
 g.keys.add("KeyW")
 for(let i=0;i<90;i++)g.update(1/60,i*1000/60)
 g.keys.clear()
 return {dist:g.pos.distanceTo(b),mode:g.mode,x:g.pos.x,z:g.pos.z,road:g.street}
 }""")
    print(walk, errors, flush=True)
    assert walk["dist"] > 2
    page.screenshot(path=out / "walk.jpg", quality=94)
    assert not errors, errors
    b.close()
