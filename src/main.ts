// Entry point (main thread). Creates the World on #view, exposes it and the
// game API as window.world / window.rio, mounts the UI, and fades #loading
// once the first frame is ready. Keep onReady assigned before init(); an
// init or lazy-chunk failure swaps the overlay to a classified error
// with a retry button (a failed UI/API chunk must not leave a running
// game with no interface and no explanation).
// Production builds also register the runtime-caching service worker
// (public/sw.js) so revisited map tiles load from disk instead of the
// network; registration is fire-and-forget and must never block or break
// startup (unsupported browser, file://, private mode, …).
import './style.css'
import { World } from './world'
const loader = document.querySelector<HTMLElement>('#loading')!
let failureShown = false
async function main() {
  // UI (lucide icons) and the public API (proj4) are sizeable chunks the
  // first frame does not need: fetch/parse them in parallel with world
  // construction + init instead of serialising them ahead of it. The
  // loading overlay covers the gap; window.rio lands as soon as its
  // chunk arrives, before init() resolves in practice.
  const uiReady = import('./ui')
  const gameReady = import('./game')
  const world = new World(document.querySelector('#view')!)
  Object.assign(window, { world })
  void gameReady
    .then(({ game }) => Object.assign(window, { rio: game(world) }))
    .catch(showFailure)
  void uiReady.then(({ interfaceFor }) => interfaceFor(world)).catch(showFailure)
  world.onReady = () => {
    // A lazy chunk may have failed first and turned the overlay into
    // the error/retry card; the first frame must not fade that away.
    if (failureShown) return
    loader.style.opacity = '0'
    setTimeout(() => loader.remove(), 450)
  }
  await world.init()
}
function failureMessage(err: unknown) {
  // Probe WebGL 2 directly: a missing context is the one failure retrying
  // the network cannot fix, so it gets its own message.
  let webgl = false
  try {
    const probe = document.createElement('canvas').getContext('webgl2')
    webgl = !!probe
    // Release the probe context immediately: browsers cap live WebGL
    // contexts, and a leaked one can evict the game's.
    probe?.getExtension('WEBGL_lose_context')?.loseContext()
  } catch {
    webgl = false
  }
  if (!webgl) return 'Rio needs WebGL 2 with hardware acceleration enabled.'
  const text = err instanceof Error ? err.name + ' ' + err.message : String(err)
  if (/dynamically imported|chunk|module script/i.test(text))
    return 'Rio could not download part of the game. Check your connection and retry.'
  if (/cannot load|fetch|network|timeout|abort|load failed/i.test(text))
    return 'Rio could not download its map files. Check your connection and retry.'
  return 'Rio failed to start. Retry, and if it persists try another browser.'
}
function registerServiceWorker() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return
  const base = import.meta.env.BASE_URL
  const register = () => {
    try {
      navigator.serviceWorker.register(base + 'sw.js', { scope: base }).catch((err) => {
        console.warn('Service worker registration failed; continuing without offline cache', err)
      })
    } catch (err) {
      // Synchronous throw (insecure context, bad scope) must not kill
      // startup either; registration is strictly optional.
      console.warn('Service worker registration failed; continuing without offline cache', err)
    }
  }
  // After load, so registration never competes with first-frame downloads.
  if (document.readyState === 'complete') void register()
  else window.addEventListener('load', () => void register(), { once: true })
}
registerServiceWorker()
function showFailure(err: unknown) {
  console.error(err)
  // Init and both lazy chunks can fail together; one error card only.
  if (failureShown) return
  failureShown = true
  // #loading may already be removed if init failed after the first
  // frame; the error handler itself must never throw.
  if (!loader.isConnected) document.body.append(loader)
  const label = loader.querySelector('span')
  if (label) label.innerText = failureMessage(err)
  loader.querySelector('i')?.remove()
  loader.style.pointerEvents = 'auto'
  loader.style.opacity = '1'
  const retry = document.createElement('button')
  retry.type = 'button'
  retry.textContent = 'Retry'
  retry.onclick = () => location.reload()
  ;(loader.querySelector('.titlecard') ?? loader).append(retry)
  retry.focus({ preventScroll: true })
}
main().catch(showFailure)
