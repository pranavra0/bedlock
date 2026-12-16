import { element } from './element'

export type Page = 'home' | 'play' | 'spies' | 'pilot' | 'session' | 'settings' | 'developer'
type Context = 'home' | 'pause' | 'lobby' | 'results'

export class Menu {
  private readonly panel = element('pause')
  private readonly title = element('pause-title')
  private readonly sections = new Map(
    Array.from(this.panel.querySelectorAll<HTMLElement>('[data-menu-page]'))
      .map(section => [section.dataset.menuPage, section] as const),
  )
  private readonly history: { page: Page; focus: HTMLElement | null }[] = []
  private page: Page = 'home'
  private context: Context = 'home'
  /** Told whenever the visible page or context changes. */
  onChange?: (page: Page, context: Context) => void

  constructor() {
    for (const [id, page] of [
      ['spies', 'spies'], ['open-play', 'play'], ['open-pilot', 'pilot'], ['home-settings', 'settings'], ['pause-settings', 'settings'],
      ['match-config', 'developer'], ['open-developer', 'developer'],
    ] as const) element(id).onclick = () => this.open(page)
    element('menu-back').onclick = () => this.back()
  }

  session(context: Context, reset = false) {
    if (!reset && context === this.context) return
    this.context = context
    this.history.length = 0
    this.show(context === 'home' ? 'home' : 'session')
  }

  open(page: Page) {
    if (this.page === page) return
    this.history.push({ page: this.page, focus: document.activeElement as HTMLElement | null })
    this.show(page)
    this.focus()
  }

  toggleDeveloper() {
    if (this.page === 'developer') this.back()
    else this.open('developer')
  }

  back() {
    const previous = this.history.pop()
    if (!previous) return false
    this.show(previous.page)
    previous.focus?.focus()
    if (document.activeElement !== previous.focus) this.focus()
    return true
  }

  get developerOpen() { return this.page === 'developer' }
  get current() { return { page: this.page, context: this.context } }

  focus() {
    const controls = this.sections.get(this.page)?.querySelectorAll<HTMLElement>(
      'button:not(:disabled), input:not(:disabled), select:not(:disabled)',
    )
    if (controls) Array.from(controls).find(control => control.offsetParent)?.focus()
  }

  private show(page: Page) {
    this.page = page
    this.panel.dataset.page = page
    this.panel.dataset.context = this.context
    for (const [name, section] of this.sections) section.hidden = name !== page
    if (page === 'play' || page === 'session') this.sections.get(page)?.prepend(element('primary-action'))
    this.title.textContent = {
      home: 'Bedlock', play: 'Play', spies: 'Spies vs. Mercs', pilot: 'Pilot', settings: 'Settings', developer: 'Developer',
      session: { home: 'Bedlock', pause: 'Paused', lobby: 'Multiplayer', results: 'Results' }[this.context],
    }[page]
    element('menu-back').hidden = this.history.length === 0
    element('open-developer').hidden = page === 'developer'
    this.panel.scrollTop = 0
    this.onChange?.(page, this.context)
  }
}
