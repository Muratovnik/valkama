/**
 * The shell's chrome on its first frames, while the module list, the projects and the
 * conversations are still on their way: every value it shows is the final one, or its place
 * stands empty, and neither a destination nor the heading of the spaces under them moves when
 * the rest comes.
 *
 * At launch the context bar said the module's id, `planning`, until the module list had been
 * read, and «Global» over a project's address until the projects had; the rail drew
 * «Analytics» under «Work» and dropped it by the height of the list when the first frame came.
 * Each read here is held for longer than a real one takes, and the page is sampled on every
 * frame and every mutation from its first script, so a value that stood for one frame is seen.
 *
 * The list's first frame came on the space's stream, which opens after the space's read: on a
 * large space «Analytics» stood hidden for two seconds. The shell now opens a stream of its own
 * as it starts, and the last two scenarios hold the space's read that long.
 */
import { expect } from '@playwright/test'
import type { Page } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { busyFrame } from '../support/liveFrame.ts'
import { installBackend } from './backend.ts'
import { installLiveStreams } from './liveWorkPage.ts'
import { globalScope, spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'
import { expectBoardOf } from './workspacePage.ts'

/** What the chrome showed at one moment; a place that paints nothing reads as ''. */
interface Sample {
  /** The context bar is on the page. */
  bar: boolean
  /** The space's board is drawn. */
  board: boolean
  /** Each entry of the rail that is drawn, by its kind and words, at its top-left corner. */
  rail: Record<string, [number, number]>
  /** The choice of a space, which only the bar that stands before a tab opens may show. */
  scope: string
  t: number
  /** The open tab, which names a board by its space. */
  tab: string
  title: string
}

/** Runs in the page from its first script: note the chrome whenever it changes. */
function sampleChrome() {
  const start = performance.now()
  const samples: Sample[] = []
  let last = ''
  // This runs in the page, where nothing from the module's scope is defined.
  // eslint-disable-next-line unicorn/consistent-function-scoping -- see above
  const drawn = (node: Element) =>
    node.checkVisibility({ opacityProperty: true, visibilityProperty: true })
  const words = (node: Element | null) =>
    node !== null && drawn(node) ? (node.textContent ?? '').replaceAll(/\s+/gu, ' ').trim() : ''
  const sample = () => {
    const rail: Record<string, [number, number]> = {}
    for (const node of document.querySelectorAll(
      '[data-navigation] nav :is(.work-action, .nav-item, [data-nav-spaces] [aria-controls][aria-keyshortcuts])',
    )) {
      if (!drawn(node)) continue
      const box = node.getBoundingClientRect()
      rail[`${node.className.split(' ')[0]}:${words(node)}`] = [box.left, box.top]
    }
    const next = {
      bar: document.querySelector('.context-bar') !== null,
      board: document.querySelector('.work-item-board') !== null,
      rail,
      scope: words(document.querySelector('.operating-scope [role="combobox"]')),
      tab: words(
        document.querySelector(
          '[data-workspace-tabs] [role="tab"][aria-selected="true"] [aria-hidden="true"]:not(svg)',
        ),
      ),
      title: words(document.querySelector(':is(.context-bar .module-title, [data-section-name])')),
    }
    const key = JSON.stringify(next)
    if (key === last) return
    last = key
    samples.push({ t: Math.round(performance.now() - start), ...next })
  }
  Object.defineProperty(window, '__chromeSamples', { value: samples })
  new MutationObserver(sample).observe(document, {
    attributes: true,
    characterData: true,
    childList: true,
    subtree: true,
  })
  const frame = () => {
    sample()
    requestAnimationFrame(frame)
  }
  requestAnimationFrame(frame)
}

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms))

/** Each read held this long: well past a frame, so the chrome stands without it for a while. */
interface Holds {
  context: number
  /** After the stream opens, before its first frame. */
  frame: number
  modules: number
  /** The space's own read, which the space's stream waits for. */
  board?: number
}

/** The space's read, which a large space takes seconds over. */
async function holdSpaceRead(page: Page, ms: number) {
  await page.route(
    (url) => url.pathname === '/api/planning',
    async (route) => {
      await pause(ms)
      await route.fallback()
    },
  )
}

const samplesOf = (page: Page) =>
  page.evaluate(() =>
    structuredClone((window as unknown as { __chromeSamples: Sample[] }).__chromeSamples),
  )

async function launch(
  page: Page,
  address: string,
  holds: Holds,
  scope: string | null = 'MAIN',
): Promise<Sample[]> {
  await page.setViewportSize({ width: 1500, height: 950 })
  await installBackend(page)
  const streams = await installLiveStreams(page)
  await page.route('**/api/modules', async (route) => {
    await pause(holds.modules)
    await route.fallback()
  })
  await page.route('**/api/platform/context?*', async (route) => {
    await pause(holds.context)
    await route.fallback()
  })
  await holdSpaceRead(page, holds.board ?? 0)
  await page.addInitScript(sampleChrome)
  await page.goto(address)
  await expect.poll(() => streams.open()).not.toHaveLength(0)
  await pause(holds.frame)
  await streams.live(busyFrame())
  await expect(page.locator('[data-nav-conversation]').first()).toBeVisible()
  if (scope === null) {
    await expect(page.locator('[data-section-name]')).toHaveText(/\S/u)
    await expect(page.locator('[data-scope-choice]')).toHaveCount(0)
  } else {
    await expectBoardOf(page, scope)
  }
  await page.evaluate(
    () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
  )
  return samplesOf(page)
}

/** The values a place took, in order, each once, leaving out the frames it stood empty. */
function shown(samples: Sample[], place: 'scope' | 'tab' | 'title'): string[] {
  const values: string[] = []
  for (const sample of samples) {
    const value = sample[place]
    if (value !== '' && values.at(-1) !== value) values.push(value)
  }
  return values
}

/** Every entry of the rail that stood in more than one place while it was drawn, and where. */
function moved(samples: Sample[]): Record<string, [number, number][]> {
  const places = new Map<string, [number, number][]>()
  for (const sample of samples)
    for (const [entry, at] of Object.entries(sample.rail)) {
      const seen = places.get(entry) ?? []
      if (!seen.some(([x, y]) => Math.abs(x - at[0]) <= 0.5 && Math.abs(y - at[1]) <= 0.5))
        seen.push(at)
      places.set(entry, seen)
    }
  return Object.fromEntries([...places].filter(([, seen]) => seen.length > 1))
}

const BOARD = serializePlatformRoute({ module_id: 'planning', scope: spaceScope })
const SETTINGS = serializePlatformRoute({ module_id: 'settings', scope: globalScope })

const launches = [
  {
    name: 'a launch that comes back to a space, its module list read first',
    address: '/',
    holds: { modules: 300, context: 600, frame: 400 },
    title: 'Work',
    scope: 'MAIN',
  },
  {
    name: 'a launch that comes back to a space, its spaces read first',
    address: '/',
    holds: { modules: 600, context: 300, frame: 400 },
    title: 'Work',
    scope: 'MAIN',
  },
  {
    name: "a space's board opened by its address",
    address: BOARD,
    holds: { modules: 500, context: 300, frame: 400 },
    title: 'Work',
    scope: 'MAIN',
  },
  {
    name: 'Settings opened by its address',
    address: SETTINGS,
    holds: { modules: 500, context: 300, frame: 400 },
    title: 'Settings',
    scope: null,
  },
] as const

for (const { name, address, holds, title, scope } of launches) {
  test(`${name} shows only final values in its chrome, and moves nothing on the rail`, async ({
    page,
  }) => {
    const samples = await launch(page, address, holds, scope)
    const record = JSON.stringify(samples)
    // The holds did open the window: the bar stood a while before the module list put its
    // entries on the rail.
    const barAt = samples.find((sample) => sample.bar)?.t ?? Infinity
    const listedAt =
      samples.find((sample) => Object.keys(sample.rail).some((entry) => entry.startsWith('nav-')))
        ?.t ?? -Infinity
    expect(listedAt - barAt, record).toBeGreaterThan(150)
    // Each is its own finding, so a run reports every one that fails.
    const titles = shown(samples, 'title')
    expect.soft(titles, 'the title').toEqual(scope === null || titles.length ? [title] : [])
    expect.soft(shown(samples, 'tab'), 'the tab').toEqual([scope ?? title])
    const scopes = shown(samples, 'scope')
    expect
      .soft(
        scopes.every((value) => value.startsWith(scope ?? '')),
        'the scope',
      )
      .toBe(true)
    expect.soft(moved(samples), 'the rail').toEqual({})
    // The destination is available after the module catalogue loads.
    expect(Object.keys(samples.at(-1)?.rail ?? {}), record).toContain('nav-item:Analytics')
  })
}

test('a space read late: the destinations are drawn long before the board and stay put', async ({
  page,
}) => {
  await launch(page, BOARD, { board: 2000, context: 300, frame: 400, modules: 300 })
  await expect(page.locator('.work-item-board')).toBeVisible()
  const samples = await samplesOf(page)
  const record = JSON.stringify(samples)
  const destinationsAt =
    samples.find((sample) => 'nav-item:Analytics' in sample.rail)?.t ?? Number.POSITIVE_INFINITY
  const boardAt = samples.find((sample) => sample.board)?.t ?? Number.NEGATIVE_INFINITY
  expect(boardAt - destinationsAt, record).toBeGreaterThan(1000)
  expect(moved(samples), 'the rail').toEqual({})
})

test('the stream the shell starts with closes once the space’s stream has delivered', async ({
  page,
}) => {
  await installBackend(page)
  // The space's stream gets its frame only when this test sends it, so the moment between
  // its opening and its frame can be looked at.
  const streams = await installLiveStreams(page, { sendOnOpen: false })
  await holdSpaceRead(page, 1000)
  await page.goto(BOARD)
  await expect.poll(() => streams.open()).toEqual(['/api/events?view=live&turns=1'])
  await streams.live(busyFrame())
  await expect(page.locator('[data-nav-conversation]').first()).toBeVisible()
  // The space's stream opens after the read; until it delivers, the start's stream stays.
  await expect.poll(() => streams.open()).toHaveLength(2)
  await streams.live(busyFrame())
  await expect.poll(() => streams.open()).toEqual([expect.stringContaining('view=planning')])
  await expect(page.locator('[data-nav-conversation]').first()).toBeVisible()
  expect(await streams.made()).toEqual([
    '/api/events?view=live&turns=1',
    expect.stringContaining('view=planning'),
  ])
})
