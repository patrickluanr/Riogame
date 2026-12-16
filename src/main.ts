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
