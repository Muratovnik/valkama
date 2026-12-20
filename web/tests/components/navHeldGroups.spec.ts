/**
 * The module destinations stay above the independent queue before and after the
 * queue's first frame. At a narrow width, the same labelled destinations open
 * from the top bar.
 */
import { createPinia, setActivePinia } from 'pinia'

import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { planningSpaceRoute } from '@/shared/api/planningTarget.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'

import { busyFrame, liveFrame, liveRow, liveSession, liveSpace } from '../support/liveFrame.ts'
import {
  drawn,
  foldRail,
  kept,
  menuEntries,
  mountRail,
  rail,
  SCOPE,
  unmountRails,
} from '../support/navRail.ts'

const modulesBeforeQueue = (wrapper: ReturnType<typeof mountRail>) => {
  const queue = wrapper.get('section[aria-label="Live queue"]').element
  const modules = wrapper.findAll('nav button').filter((item) => item.text() === 'Analytics')
  expect(modules).toHaveLength(1)
  const [analytics] = modules
  if (!analytics) throw new Error('No Analytics destination')
  return analytics.element.compareDocumentPosition(queue) & Node.DOCUMENT_POSITION_FOLLOWING
}

const startDrag = async (preferred: number, x = preferred) => {
  const width = 'valkama-navigation-width'
  localStorage.setItem(width, String(preferred))
  const edge = mountRail('live').get('[role="separator"]')
  const down = { button: 0, pointerId: 3, clientX: x }
  await edge.trigger('pointerdown', down)
  return { down, edge, width }
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
})

afterEach(() => {
  unmountRails()
  vi.unstubAllGlobals()
})

describe('spaces and conversations', () => {
  it('shows a session once, prioritises its request and keeps the other tasks reachable', async () => {
    const { executor } = liveSession('chat-2')
    const { wrapper } = rail(
      liveFrame([
        liveSpace('MAIN', [
          liveRow('MAIN-1', { executor, state: 'working' }),
          liveRow('MAIN-2', { executor, state: 'waiting', asks: true }),
          liveRow('MAIN-3', { state: 'working' }),
        ]),
      ]),
    )
    expect(drawn(wrapper).slice(0, 2)).toEqual(['MAIN-2', 'MAIN-3'])
    expect(wrapper.get('.nav-entry-fold').attributes('aria-label')).toBe('Live queue: 2')
    const other = wrapper.get('[data-nav-node="related:MAIN"] button[aria-expanded]')
    await other.trigger('click')
    expect(drawn(wrapper, '[data-nav-node="related:MAIN"]')).toEqual(['MAIN-1'])
    await other.trigger('click')
    await wrapper.get('button[aria-label="Filter the live queue"]').trigger('click')
    await wrapper.get('.nav-work-list input[type="search"]').setValue('MAIN-1')
    expect(drawn(wrapper)).toEqual(['MAIN-1'])
    expect(other.attributes('aria-expanded')).toBe('true')
  })

  it('opens the board separately from its fold and finds a session by either task', async () => {
    const { executor } = liveSession('chat-1')
    useLiveWorkStore().accept(
      liveFrame([
        liveSpace('MAIN', [
          liveRow('MAIN-1', { executor, title: 'Release notes', state: 'held', pinned: true }),
          liveRow('MAIN-2', { executor, title: 'Build preview', state: 'working' }),
        ]),
      ]),
    )
    const wrapper = mountRail('live')
    const rows = () => wrapper.findAll('[data-nav-session]')
    expect(rows()).toHaveLength(1)
    expect(rows()[0].text()).toBe('Build preview')
    expect(rows()[0].attributes('aria-description')).toContain('Pinned')
    const fold = wrapper.get('[data-nav-space="MAIN"] header button')
    await fold.trigger('click')
    expect(rows()[0].isVisible()).toBe(false)
    expect(wrapper.emitted('go')).toBeUndefined()
    await wrapper.get('[data-nav-space="MAIN"] header a').trigger('click')
    expect(wrapper.emitted('go')).toEqual([
      [
        {
          module_id: 'planning',
          scope: { kind: 'space', space_ref: { data_scope_id: SCOPE, space_key: 'MAIN' } },
        },
      ],
    ])
    await wrapper.get('button[aria-label="Find a conversation"]').trigger('click')
    const search = wrapper.get('.nav-spaces input[type="search"]')
    await search.setValue('Release')
    expect(rows()[0].isVisible()).toBe(true)
    await rows()[0].trigger('click')
    expect(wrapper.emitted('open-session')).toEqual([
      [{ session_id: 'chat-1', client: 'claude' }, 'Build preview', 'MAIN'],
    ])
    await wrapper.setProps({ activeSession: 'chat-1' })
    expect(rows()[0].attributes('aria-current')).toBe('page')
    await search.setValue('')
    expect(fold.attributes('aria-expanded')).toBe('false')
  })

  it('keeps an empty board reachable and clears stale activity on disconnect', async () => {
    const store = useLiveWorkStore()
    const frame = liveFrame([liveSpace('EMPTY', [])], [liveSession('free', { state: 'working' })])
    store.accept(frame)
    const wrapper = mountRail('live')
    const empty = wrapper.get('[data-nav-space="EMPTY"]')
    expect(empty.text()).toBe('EMPTY space')
    const fold = 'button[aria-expanded]:not([aria-haspopup="menu"])'
    expect(empty.find(fold).exists()).toBe(false)
    expect(wrapper.find(`[data-nav-space=""] ${fold}`).exists()).toBe(true)
    await wrapper.setProps({ currentSpace: { data_scope_id: SCOPE, space_key: 'EMPTY' } })
    expect(empty.get('header a').attributes('aria-current')).toBe('location')
    expect(empty.get('header a').text()).toBe('EMPTY space')
    const activity = () => wrapper.get('[data-nav-session="free"]').attributes('aria-description')
    expect(activity()).toBe('working')
    store.disconnect()
    await flushPromises()
    expect(activity()).toBe('Activity unavailable')
    store.accept(frame)
    await flushPromises()
    expect(activity()).toBe('working')
  })

  it('passes the visible conversation name to the tab even for matching session tails', async () => {
    const title = 'Return to the report on Tuesday'
    const sessions = [
      liveSession('history-00112233', { title }),
      liveSession('recent-00112233', { title: 'Return to the report on Friday' }),
    ]
    useLiveWorkStore().accept(liveFrame([liveSpace('MAIN', [], { sessions })]))
    const wrapper = mountRail('live')
    const entry = wrapper.get('[data-nav-session="history-00112233"]')
    expect(entry.text()).toContain(`histor…2233 · ${title}`)
    expect(wrapper.get('[data-nav-session="recent-00112233"]').text()).toContain('recent…2233')
    await entry.trigger('click')
    expect(wrapper.emitted('open-session')).toEqual([
      [{ session_id: 'history-00112233', client: 'claude' }, `histor…2233 · ${title}`, 'MAIN'],
    ])
  })

  it('finds conversations beyond the preview independently of the visible queue', async () => {
    const sessions = Array.from({ length: 7 }, (_, i) =>
      liveSession(`chat-${i}`, { title: `Topic ${i}` }),
    )
    useLiveWorkStore().accept(liveFrame([liveSpace('MAIN', [], { sessions })]))
    const wrapper = mountRail('live')
    const rows = () => wrapper.findAll('[data-nav-session]')
    expect(rows()).toHaveLength(5)
    const more = wrapper.get('.conversation-more')
    await more.trigger('click')
    expect(rows()).toHaveLength(7)
    expect(more.text()).toBe('Hide 2 conversations')
    await more.trigger('click')
    const trigger = wrapper.get('button[aria-label="Find a conversation"]')
    await trigger.trigger('click')
    await flushPromises()
    const search = wrapper.get('.nav-spaces input[type="search"]')
    expect(document.activeElement).toBe(search.element)
    await search.setValue('topic 6')
    expect(rows().map((row) => row.text())).toEqual(['Topic 6'])
    await search.setValue('missing')
    expect(wrapper.text()).toContain('No matches')
    await search.setValue('')
    expect(rows()).toHaveLength(5)
    await search.trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(document.activeElement).toBe(trigger.element)
    expect(search.isVisible()).toBe(false)
    expect(wrapper.get('.nav-work-list').text()).toContain('Topic 6')
    await wrapper.get('.nav-entry-fold').trigger('click')
    expect(wrapper.get('.nav-work-list').isVisible()).toBe(false)
    expect(rows()[0].isVisible()).toBe(true)
  })

  it('keeps the preferred width when the window clamps a stationary grip', async () => {
    vi.stubGlobal('innerWidth', 800)
    const { down, edge, width } = await startDrag(480, 300)
    expect(edge.attributes('aria-valuenow')).toBe('300')
    await edge.trigger('pointerup', down)
    expect(localStorage.getItem(width)).toBe('480')
    vi.stubGlobal('innerWidth', 1280)
    window.dispatchEvent(new Event('resize'))
    await flushPromises()
    expect(edge.attributes('aria-valuenow')).toBe('480')
  })

  it('does not save a preview when a key is pressed during a cancelled drag', async () => {
    const { down, edge, width } = await startDrag(260)
    await edge.trigger('pointermove', { ...down, clientX: 302 })
    await edge.trigger('keydown', { key: 'ArrowRight' })
    await edge.trigger('keydown', { key: 'Escape' })
    expect(edge.attributes('aria-valuenow')).toBe('260')
    expect(localStorage.getItem(width)).toBe('260')
  })

  it('commits the final pointer position even when the last move was elsewhere', async () => {
    const { down, edge, width } = await startDrag(260)
    await edge.trigger('pointermove', { ...down, clientX: 302 })
    expect(edge.attributes('aria-valuenow')).toBe('302')
    expect(localStorage.getItem(width)).toBe('260')
    await edge.trigger('pointerup', { ...down, clientX: 320 })
    expect(edge.attributes('aria-valuenow')).toBe('320')
    expect(localStorage.getItem(width)).toBe('320')
  })

  it('restores a folded rail at its previous width and cancels an unfinished gesture', async () => {
    const width = 'valkama-navigation-width'
    localStorage.setItem(width, '348')
    let wrapper = mountRail('live')
    const edge = () => wrapper.get('[role="separator"]')
    const now = () => edge().attributes('aria-valuenow')
    const down = { button: 0, pointerId: 3, clientX: 348 }
    const pull = async () => {
      await edge().trigger('pointerdown', down)
      await edge().trigger('pointermove', { ...down, clientX: 102 })
      expect(now()).toBe('64')
    }
    await pull()
    await edge().trigger('pointercancel', down)
    expect(now()).toBe('348')
    expect(localStorage.getItem(width)).toBe('348')
    await pull()
    await edge().trigger('pointerup', { ...down, clientX: 102 })
    expect(localStorage.getItem(width)).toBe('64')
    unmountRails()
    wrapper = mountRail('live')
    expect(now()).toBe('64')
    await edge().trigger('keydown', { key: 'Enter' })
    expect(now()).toBe('348')
    await wrapper.get('[aria-label="Collapse navigation"]').trigger('click')
    expect(now()).toBe('64')
    await wrapper.get('[aria-label="Expand navigation"]').trigger('click')
    expect(now()).toBe('348')
  })

  // 900px: two 360px panes, the 12px divider and the 64px strip fit (796px); the 260px open
  // rail does not (992px), so opening it would move navigation to the top.
  it('opens the spaces in a menu at a folded rail beside a pair, and leaves the rail as it is', async () => {
    vi.stubGlobal('innerWidth', 900)
    foldRail()
    useLiveWorkStore().accept(
      liveFrame([
        liveSpace('MAIN', [liveRow('MAIN-1', { state: 'working' })]),
        liveSpace('OPS', [liveRow('OPS-1', { state: 'working' })]),
      ]),
    )
    const wrapper = mountRail('live', true)
    const before = kept()
    const placement = () => wrapper.get('[data-navigation]').attributes('data-navigation')
    const now = () => wrapper.get('[role="separator"]').attributes('aria-valuenow')
    const stillFolded = () => {
      expect(placement()).toBe('side')
      expect(now()).toBe('64')
      expect(wrapper.find('button[aria-label="Expand navigation"]').exists()).toBe(true)
      expect(kept()).toEqual(before)
    }
    stillFolded()
    const button = wrapper.get('button[aria-label="Show spaces"]')
    expect(button.attributes('aria-haspopup')).toBe('menu')
    expect(menuEntries()).toHaveLength(0)
    await button.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(menuEntries().map((entry) => entry.textContent?.trim())).toEqual([
      'MAIN space',
      'OPS space',
    ])
    expect(document.activeElement).toBe(menuEntries()[0])
    stillFolded()
    document.activeElement?.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }),
    )
    await flushPromises()
    expect(menuEntries()).toHaveLength(0)
    expect(document.activeElement).toBe(button.element)
    await button.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(menuEntries()).toHaveLength(2)
    menuEntries()[1]?.click()
    await flushPromises()
    expect(wrapper.emitted('go')).toEqual([
      [planningSpaceRoute({ data_scope_id: SCOPE, space_key: 'OPS' })],
    ])
    expect(menuEntries()).toHaveLength(0)
    stillFolded()
  })

  it('keeps focus on the available action as a pair comes and goes and the rail moves to the top', async () => {
    vi.stubGlobal('innerWidth', 800)
    foldRail()
    useLiveWorkStore().accept(liveFrame([liveSpace('MAIN', [liveRow('MAIN-1')])]))
    const wrapper = mountRail('live', true)
    const menu = wrapper.get('button[aria-label="Show spaces"]')
    const unfold = wrapper.get('button[aria-label="Show spaces and conversations"]')
    expect(unfold.isVisible()).toBe(false)
    await menu.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(menuEntries()).toHaveLength(1)
    await wrapper.setProps({ paired: false })
    await flushPromises()
    expect(menuEntries()).toHaveLength(0)
    expect(menu.isVisible()).toBe(false)
    expect(unfold.isVisible()).toBe(true)
    expect(document.activeElement).toBe(unfold.element)
    await wrapper.setProps({ paired: true })
    await flushPromises()
    expect(unfold.isVisible()).toBe(false)
    expect(menu.isVisible()).toBe(true)
    expect(document.activeElement).toBe(menu.element)

    await menu.trigger('keydown', { key: 'Enter' })
    await flushPromises()
    expect(document.activeElement).toBe(menuEntries()[0])
    vi.stubGlobal('innerWidth', 780)
    window.dispatchEvent(new Event('resize'))
    await flushPromises()
    expect(menuEntries()).toHaveLength(0)
    const destinations = wrapper.get('button[aria-label="Sections"]')
    expect(document.activeElement).toBe(destinations.element)
  })

  // With no pair, or with room for the open rail beside one, the strip opens on its spaces.
  it.each([
    { paired: false, width: 900 },
    { paired: true, width: 1200 },
  ])('unfolds the rail on its spaces where it fits: %o', async ({ paired, width }) => {
    vi.stubGlobal('innerWidth', width)
    foldRail()
    useLiveWorkStore().accept(liveFrame([liveSpace('MAIN', [liveRow('MAIN-1')])]))
    const wrapper = mountRail('live', paired)
    expect(wrapper.get('button[aria-label="Show spaces"]').isVisible()).toBe(false)
    const button = wrapper.get('button[aria-label="Show spaces and conversations"]')
    expect(button.attributes('aria-haspopup')).toBeUndefined()
    await button.trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-navigation]').attributes('data-navigation')).toBe('side')
    expect(wrapper.get('[role="separator"]').attributes('aria-valuenow')).toBe('260')
    expect(localStorage.getItem('valkama-navigation-width')).toBe('260')
    expect(menuEntries()).toHaveLength(0)
  })
})

describe('destinations and the separate live queue', () => {
  it('keeps destinations above the queue before and after the first frame', async () => {
    const wrapper = mountRail('connecting')
    expect(modulesBeforeQueue(wrapper)).toBeTruthy()
    useLiveWorkStore().accept(busyFrame())
    await flushPromises()
    expect(modulesBeforeQueue(wrapper)).toBeTruthy()
  })

  it('leaves navigation available when the queue loses its connection', async () => {
    const wrapper = mountRail('connecting')
    await wrapper.setProps({ connection: 'reconnecting' })
    expect(modulesBeforeQueue(wrapper)).toBeTruthy()
  })

  it('leaves navigation available with the queue folded', () => {
    localStorage.setItem('valkama-nav-open', JSON.stringify({ work: false }))
    const wrapper = mountRail('connecting')
    expect(modulesBeforeQueue(wrapper)).toBeTruthy()
  })

  it('distinguishes unnamed sessions from the same folder without using their age', async () => {
    const wrapper = mountRail('live')
    useLiveWorkStore().accept(
      liveFrame(
        [],
        [
          liveSession('00000000-0000-4000-8000-000000000845', { title: null, folder: 'Atlas' }),
          liveSession('00000000-0000-4000-8000-000000000846', {
            title: null,
            folder: 'Atlas',
            asks: true,
          }),
        ],
      ),
    )
    await flushPromises()
    const links = wrapper.findAll('.nav-row-link')
    const names = () => links.map((row) => row.attributes('aria-label'))
    const labels = names()
    expect(labels).toHaveLength(2)
    expect(links[0]?.text()).toContain('00000846 · Atlas')
    expect(labels[0]).toContain('00000846, Atlas')
    expect(labels[0]).toContain('needs input')
    expect(labels[0]).toContain('a request interrupted the turn')
    expect(labels[1]).toContain('00000845, Atlas')
    expect(labels[1]).not.toContain('needs input')
    useLiveWorkStore().disconnect()
    await flushPromises()
    expect(names()).toEqual([
      expect.stringContaining('Session “00000846, Atlas”: Activity unavailable'),
      expect.stringContaining('Session “00000845, Atlas”: Activity unavailable'),
    ])
  })

  it('shows a labelled menu on a phone and closes it when a destination is chosen', async () => {
    vi.stubGlobal('innerWidth', 390)
    const wrapper = mountRail('connecting')
    expect(wrapper.get('[data-navigation]').attributes('data-navigation')).toBe('top')
    const menu = wrapper.get('button[aria-label="Sections"]')
    expect(menu.text()).toBe('Sections')
    await menu.trigger('click')
    await flushPromises()
    const analytics = [...document.querySelectorAll<HTMLButtonElement>('nav button')].find(
      (item) => item.textContent?.trim() === 'Analytics',
    )
    expect(analytics).toBeDefined()
    analytics?.click()
    await flushPromises()
    expect(wrapper.emitted('navigate')).toEqual([['analytics']])
    expect(menu.attributes('aria-expanded')).toBe('false')
  })
})
