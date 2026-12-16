import { element } from './element'
import { Menu } from './menu'
import './style.css'
import './menu.css'

const canvas = element<HTMLCanvasElement>('view')
const playLabel = element('play-label')
const message = element('pause-message')
const search = new URL(location.href).searchParams

async function start() {
  if (search.has('spies')) {
    const { startSpies } = await import('./spies')
    await startSpies(canvas, search.get('spies'))
    return
  }
  for (const mode of ['practice', 'host']) {
    element('ops-' + mode).onclick = () => {
      location.search = new URLSearchParams({
        spies: '', mode, role: element<HTMLSelectElement>('ops-role').value,
        difficulty: element<HTMLSelectElement>('ops-skill').value,
        ...(mode === 'host' && element<HTMLInputElement>('ops-radio').checked ? { radio: '1' } : {}),
      }).toString()
    }
  }
  if (search.has('editor')) {
    const { startWorldEditor } = await import('./world-editor/editor')
    await startWorldEditor(canvas)
    return
  }
  if (search.get('lookdev') === 'character') {
    const { startCharacterLookdev } = await import('./character/lookdev')
    await startCharacterLookdev(canvas, search)
    return
  }
  const menu = new Menu()
  element<HTMLButtonElement>('open-play').disabled = false
  const { startBedlock } = await import('./main')
  await startBedlock(menu)
}

start().catch(error => {
  console.error(error)
  if (['character', 'arc-shot'].includes(search.get('lookdev') ?? '')) {
    const status = document.createElement('p')
    status.className = 'character-controls'
    status.setAttribute('role', 'alert')
    status.textContent = 'Could not initialize look development. Check WebGL 2 support and reload.'
    canvas.parentElement!.append(status)
    return
  }
  playLabel.textContent = 'Unavailable'
  message.hidden = false
  message.textContent = 'Could not initialize the arena. Check WebGL 2 support and reload the game.'
})
