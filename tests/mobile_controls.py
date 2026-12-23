"""Exercise multi-touch input and fixed timesteps in a real WebGL 2 context."""

from playwright.sync_api import sync_playwright
from frames import manual_frames
from pathlib import Path
import os

images = Path("/tmp/rio-check")
images.mkdir(exist_ok=True)
with sync_playwright() as p:
    b = p.chromium.launch(
        executable_path=os.environ.get("CHROME", "/usr/bin/chromium"),
        headless=True,
        args=[
            "--no-sandbox",
            "--use-angle=swiftshader",
            "--enable-unsafe-swiftshader",
            "--disable-dev-shm-usage",
        ],
    )
    page = b.new_page(
        viewport={"width": 390, "height": 844},
        is_mobile=True,
        has_touch=True,
        device_scale_factor=1,
    )
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda a: errors.append(a.text) if a.type == "error" else None)
    manual_frames(page)
    page.goto("http://127.0.0.1:3000/#drive")
    page.wait_for_function(
        "window.rio && world.frames>0 && rio.player.loaded", polling=60
    )
    page.evaluate(
        """()=>{world.renderer.setAnimationLoop(null);window.g=world.pilot.ground;window.av=g.avenue}"""
    )
    page.screenshot(path=images / "mobile-drive.jpg", quality=95)
    print(
        "Mobile",
        page.evaluate(
            """()=>{world.drawCity();return [world.renderer.info.render,rio.player]}"""
        ),
        flush=True,
    )
    page.locator("#cameraView").tap()
    assert page.evaluate("g.hood")
    page.locator("#cameraView").tap()
    assert not page.evaluate("g.hood")
    client = page.context.new_cdp_session(page)

    def touch(kind, *names):
        points = []
        for i, name in enumerate(names):
            box = page.locator("#" + name).bounding_box()
            assert box, name
            points.append(
                dict(
                    x=box["x"] + box["width"] * 0.5,
                    y=box["y"] + 0.5 * box["height"],
                    id=i + 1,
                )
            )
        client.send(
            "Input.dispatchTouchEvent", dict(type="touch" + kind, touchPoints=points)
        )

    touch("Start", "gas", "rightTurn")
    data = page.evaluate("""()=>{
 const yaw=g.yaw,keys=[...g.keys]
 for(let i=0;i<60;i++)g.update(1/60,i*16.6667)
 return {keys,yaw:g.yaw-yaw,speed:g.speed}
 }""")
    print("Touch", data, flush=True)
    assert data["yaw"] > 0.12 and data["speed"] > 3
    touch("End")
    page.wait_for_function("!g.keys.size")
    touch("Start", "reverse")
    reverse = page.evaluate("""()=>{
 for(let i=0;i<100;i++)g.update(1/60,i*16.6667)
 return [g.speed,g.gear]
 }""")
    print("Reverse", reverse, flush=True)
    assert reverse[0] < 0 and reverse[1] == -1
    touch("End")
    check = page.evaluate("""()=>{
 const f=av.obstacles.find(v=>v.h>4&&Math.hypot(v.x-g.pos.x,v.z-g.pos.z)<100)
 const hitBuilding=av.blocked(f.v[0],f.v[1],.27)
 const hitPost=av.fixed.some(([x,z])=>av.blocked(x,z,.27))
 const {x,y,z}=g.pos,p=rio.toGeographic(x,z),q=rio.toWorld(p.latitude,p.longitude)
 const agents=av.traffic.agents,old=agents.map(a=>a.distance)
 av.traffic.update(.1,x,z)
 const moved=agents.some((a,i)=>old[i]<a.distance)
 const hitCar=agents.some(a=>av.traffic.blocked(a.x,a.z,.3))
 return {hitBuilding,hitPost,hitCar,moved,agents:agents.length,error:Math.hypot(x-q.x,z-q.z),surface:rio.surface(x,z,true),unloaded:rio.blocked(x-4000,z-1900)}
 }""")
    print("Contacts", check, flush=True)
    assert all(check[k] for k in ["hitBuilding", "hitPost", "hitCar", "moved"])
    assert check["error"] < 0.0001 and check["unloaded"] is None
    await_mode = page.evaluate("""async()=>{
 await g.enter("walk")
 await g.enter("drive")
 return [g.mode,document.getElementById('drive').getAttribute('aria-pressed'),g.pos.x,g.pos.z]
 }""")
    print("Re-entry", await_mode, errors, flush=True)
    assert await_mode[:2] == ["drive", "true"]
    # Portrait walking knob must start at the centre, not at flex-end.
    page.locator("#walk").tap()
    page.wait_for_function("g.mode === 'walk' && av.ready")
    stick = page.locator("#stick")
    knob = stick.locator("i")

    def centre(locator):
        box = locator.bounding_box()
        assert box
        return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

    def centred():
        sx, sy = centre(stick)
        kx, ky = centre(knob)
        assert abs(sx - kx) < 1 and abs(sy - ky) < 1, (sx, sy, kx, ky)
        return sx, sy

    def drag(kind, x, y):
        client.send(
            "Input.dispatchTouchEvent",
            dict(type="touch" + kind, touchPoints=[dict(x=x, y=y, id=1)]),
        )

    def neutral():
        page.wait_for_function("world.pilot.move.lengthSq() === 0 && !g.keys.has('ShiftLeft')")
        centred()

    sx, sy = centred()
    drag("Start", sx, sy)
    page.wait_for_function("world.pilot.move.lengthSq() < .001")
    drag("Move", sx, sy + 50)
    page.wait_for_function("world.pilot.move.z < -.99 && g.keys.has('ShiftLeft')")
    kx, ky = centre(knob)
    assert abs(kx - sx) < 1 and abs(ky - sy - 34) < 1
    outer, inner = stick.bounding_box(), knob.bounding_box()
    assert inner["y"] + inner["height"] <= outer["y"] + outer["height"] + 1
    drag("Move", sx + 18, sy)
    page.wait_for_function("world.pilot.move.x > .45 && world.pilot.move.x < .55 && !g.keys.has('ShiftLeft')")
    touch("End")
    neutral()

    # Launch from the walking position and combine two independent touches.
    launch = page.evaluate("[g.pos.x, g.pos.z]")
    page.tap("#pause")
    page.wait_for_function("world.pilot.paused", timeout=5000)
    page.screenshot(path=images / "mobile-aircraft.jpg", quality=90)
    page.tap("#rotorcraft")
    assert page.evaluate("g.helicopter && [g.pos.x, g.pos.z]") == launch
    assert abs(centre(page.locator("#brake"))[0] - centre(page.locator("#rear"))[0]) >= 46
    sx, sy = centred()
    gx, gy = centre(page.locator("#gas"))
    drag("Start", sx + 12, sy - 32)
    client.send("Input.dispatchTouchEvent", dict(type="touchStart", touchPoints=[
        dict(x=sx + 12, y=sy - 32, id=1), dict(x=gx, y=gy, id=2)
    ]))
    page.wait_for_function("world.pilot.move.z > .7 && g.keys.has('KeyW')")
    page.evaluate("for(let i=0;i<60;i++)g.update(1/60,i*16.6667)")
    assert page.evaluate("g.speed>10 && g.flight.vspeed>10")
    touch("End")
    neutral()
    page.evaluate("for(let i=0;i<240;i++)g.update(1/60,i*16.6667)")
    assert page.evaluate("g.speed<.01 && Math.abs(g.flight.vspeed)<.01")
    print("Helicopter local launch, multi-touch climb and hover OK", flush=True)

    # An active touch cannot retain an obsolete portrait anchor on rotation.
    drag("Start", sx, sy)
    drag("Move", sx, sy - 50)
    page.wait_for_function("world.pilot.move.z > .99 && g.keys.has('ShiftLeft')")
    page.set_viewport_size({"width": 844, "height": 390})
    neutral()
    touch("End")
    sx, sy = centred()
    drag("Start", sx, sy)
    drag("Move", sx + 50, sy)
    page.wait_for_function("world.pilot.move.x > .99")
    touch("End")
    neutral()
    page.set_viewport_size({"width": 360, "height": 780})
    centred()
    print("Portrait/landscape helicopter joystick centred, clamped and released", flush=True)
    assert not errors, errors
    b.close()
