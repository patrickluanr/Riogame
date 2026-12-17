// Entry point (main thread). Creates the World on #view, exposes it and the
// game API as window.world / window.rio, mounts the UI, and fades #loading
// once the first frame is ready. Keep onReady assigned before init(); an
// init failure swaps the overlay to an error message instead of a spinner.
import { game } from './game'
import './style.css'
import { World } from './world'
import { interfaceFor } from './ui'
const loader = document.querySelector<HTMLElement>('#loading')!
async function main() {
  const world = new World(document.querySelector('#view')!)
  Object.assign(window, { world, rio: game(world) })
  interfaceFor(world)
  world.onReady = () => {
    loader.style.opacity = '0'
    setTimeout(() => loader.remove(), 450)
  }
  await world.init()
}
main().catch((err) => {
  console.error(err)
  loader.querySelector('span')!.innerText = 'Rio needs WebGL 2 and a connection to its map files.'
  loader.querySelector('i')!.remove()
})
