"""Capture a complete first frame without queuing many software GPU redraws."""


def manual_frames(page):
    page.set_default_timeout(240000)
    page.add_init_script("""(()=>{
        const timer=setInterval(()=>{
          const w=window.world
          if(!w)return
          clearInterval(timer)
          const draw=w.draw
          w.draw=now=>{
            if(w.frames)return
            draw(now)
            w.renderer.setAnimationLoop(null)
          }
          window.renderRio=()=>{
            w.dirty=true
            draw(performance.now()+2400)
          }
        },12)
    })()""")
