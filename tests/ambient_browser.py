"""Same-frame A/B of baked ambient occlusion against the built Pages or root app."""
import base64
import json
import os
from pathlib import Path
from playwright.sync_api import sync_playwright
from frames import manual_frames

url = os.environ.get("RIO_TEST_URL", "http://127.0.0.1:3000/").rstrip("/")
out = os.environ.get("RIO_AO_OUT")
with sync_playwright() as p:
    browser = p.chromium.launch(
        executable_path=os.environ.get("CHROME", "/usr/bin/chromium"), headless=True,
        args=["--no-sandbox", "--use-angle=swiftshader", "--enable-unsafe-swiftshader",
              "--disable-dev-shm-usage"],
    )
    context = browser.new_context(viewport={"width": 670, "height": 440},
                                  device_scale_factor=3, is_mobile=True, has_touch=True,
                                  service_workers="block")
    page = context.new_page()
    errors = []
    page.on("pageerror", lambda error: errors.append(str(error)))
    page.on("console", lambda message: errors.append(message.text) if message.type == "error" else None)
    manual_frames(page)
    page.goto(url + "/?start=ipanema&time=12&weather=clear#walk", wait_until="domcontentloaded")
    page.wait_for_function("""window.rio && window.world?.frames > 0 && rio.player.loaded &&
                             world.uniforms.streetAoUV.value.z > 0 &&
                             !document.getElementById('loading')""", polling=60)
    assert page.locator("#gfxBloom, #gfxFxPreset, #gfxFxEnabled").count() == 0
    result = page.evaluate("""(images) => {
      const w = world, r = w.renderer, target = w.fsr.sceneTarget
      const ao = w.uniforms.streetAoMap.value, lamps = w.uniforms.cityLight.value
      const uv = w.uniforms.streetAoUV.value.toArray(), data = ao.image.data, saved = data.slice()
      const size = target.width * target.height
      function capture(imageWanted) {
        r.setRenderTarget(target)
        w.drawCity()
        r.setRenderTarget(null)
        const rgb = new Uint8Array(size * 4)
        r.readRenderTargetPixels(target, 0, 0, target.width, target.height, rgb)
        w.fsr.present(r)
        return { rgb, image: imageWanted ? r.domElement.toDataURL('image/png') : undefined }
      }
      // Only the new R8 obstruction field changes. Lamp/contact texture,
      // time, other uniforms, camera and pixel size do not change.
      const on = capture(images)
      let off
      try {
        data.fill(0)
        ao.needsUpdate = true
        off = capture(images)
      } finally {
        data.set(saved)
        ao.needsUpdate = true
      }
      const restored = capture(false)
      let changed = 0, darkened = 0, brighter = 0, sum = 0, unstable = 0, max = 0
      for (let i = 0; i < size * 4; i += 4) {
        const dr = off.rgb[i] - on.rgb[i], dg = off.rgb[i+1] - on.rgb[i+1],
          db = off.rgb[i+2] - on.rgb[i+2]
        const d = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db))
        if (d > 1) changed++
        if (dr + dg + db > 3) darkened++
        if (dr + dg + db < -3) brighter++
        sum += Math.abs(dr) + Math.abs(dg) + Math.abs(db)
        max = Math.max(max, d)
        if (Math.max(Math.abs(on.rgb[i] - restored.rgb[i]), Math.abs(on.rgb[i+1] - restored.rgb[i+1]), Math.abs(on.rgb[i+2] - restored.rgb[i+2])) > 1)
          unstable++
      }
      return { width:target.width, height:target.height, changed, darkened, brighter, max, unstable,
        meanRGB: sum / (3 * size), mapBytes:data.byteLength, uv,
        exactLamps: lamps === w.uniforms.cityLight.value,
        on: on.image, off: off.image }
    }""", bool(out))
    if out:
        path = Path(out)
        path.mkdir(parents=True, exist_ok=True)
        for key in ("on", "off"):
            (path / (key + ".png")).write_bytes(base64.b64decode(result.pop(key).split(",", 1)[1]))
    print(json.dumps(result), flush=True)
    assert (result["width"], result["height"]) == (670, 440), result
    assert result["mapBytes"] == 65536 and result["exactLamps"], result
    assert result["changed"] > 1000 and result["darkened"] > 1000, result
    assert result["brighter"] < max(5, result["changed"] // 1000), result
    assert result["unstable"] == 0, result
    assert not errors, errors
    browser.close()
