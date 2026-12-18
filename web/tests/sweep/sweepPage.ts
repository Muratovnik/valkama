/**
 * The Analytics sweep's readings of a page, each one call into the helpers `sweepInPage.ts`
 * installs there (`installHelpers`), so every reading names an element the same way.
 */
import { fileURLToPath } from 'node:url'

import { errors } from '@playwright/test'
import type { BrowserContext, Page } from '@playwright/test'
import { build } from 'vite'

import type { Hinted, MarkAround, Surface } from './sweepInPage.ts'
import { helperScript } from './sweepInPage.ts'
import type { CoreHeading, Occurrence, Overflowing } from './sweepInPageLayout.ts'
import { namesIn } from './sweepRules.ts'
import type { Point } from './sweepRules.ts'

/** A sweep records what it sees at the deadline. Other page failures must stop the run. */
export function onTimeout(error: unknown): null {
  if (error instanceof errors.TimeoutError) return null
  throw error
}

/** The product's module that decides whether a text is cut, which the sweep judges a hint by. */
const CLIP_RULE = fileURLToPath(new URL('../../src/shared/ui/textClip.ts', import.meta.url))

/** The product's rule of a cut text as a script, bundled once a run (`bundleClipRule`). */
let clipScript: Promise<string> | null = null

/**
 * The product's rule of a cut text (`textClip.ts`) as a script that installs it as
 * `window.sweepClip`: the module bundled from its source as it stands, so the sweep expects a hint
 * exactly where the product's own rule raises one.
 */
async function bundleClipRule(): Promise<string> {
  const built = await build({
    configFile: false,
    logLevel: 'silent',
    publicDir: false,
    root: fileURLToPath(new URL('../..', import.meta.url)),
    build: {
      write: false,
      minify: false,
      lib: { entry: CLIP_RULE, formats: ['iife'], name: 'sweepClip', fileName: () => 'clip.js' },
    },
  })
  const [output] = Array.isArray(built) ? built : [built]
  const chunk = output && 'output' in output ? output.output[0] : undefined
  if (chunk?.type !== 'chunk') throw new Error(`${CLIP_RULE} gave no script to install`)
  // The bundle declares its module as a `var`, which an init script keeps to itself.
  return `window.sweepClip = (() => {\n${chunk.code};\nreturn sweepClip\n})()`
}

/**
 * Installs the helpers into every page of `context`, before the page's own scripts: the product's
 * rule of a cut text (`bundleClipRule`), then the sweep's own (`helperScript`).
 */
export async function installHelpers(context: BrowserContext) {
  clipScript ??= bundleClipRule()
  await context.addInitScript({ content: `${await clipScript};\n${helperScript()}` })
}

/** How long the names wait for an answer's body, in ms: one a page never takes is never read. */
const READ_PATIENCE = 3000

/**
 * The names of the data the pages of `context` were shown, as the API gave them (`namesIn`), so
 * a forbidden text a task's title quotes is told from the product's own words: every JSON answer
 * under `/api/` is read, and the names are told once each answer that came is, or once
 * `READ_PATIENCE` ran out, as it does for a body the browser never hands over; `unread` counts
 * the answers so left out, which the run notes.
 */
export function watchNames(context: BrowserContext) {
  const names = new Set<string>()
  const reading = new Set<Promise<unknown>>()
  const late = new Set<Promise<unknown>>()
  context.on('response', (response) => {
    const json = (response.headers()['content-type'] ?? '').includes('json')
    if (!json || !new URL(response.url()).pathname.startsWith('/api/')) return
    const one: Promise<unknown> = response
      .json()
      .then(
        (answer: unknown) => {
          for (const name of namesIn(answer)) names.add(name)
        },
        // An answer that went with its page has no names left to read.
        () => null,
      )
      .finally(() => reading.delete(one))
    reading.add(one)
  })
  return {
    names: async () => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const patience = new Promise((resolve) => {
        timer = setTimeout(resolve, READ_PATIENCE)
      })
      await Promise.race([Promise.all(reading), patience])
      clearTimeout(timer)
      for (const one of reading) late.add(one)
      return [...names]
    },
    unread: () => late.size,
  }
}

/**
 * Every element of `scope`, or of the page and its panel, with a hint the pointer could raise
 * there now, each given a `data-sweep` id the later readings name it by. A hint of words the
 * element shows counts only while they are cut, since it shows only then.
 */
export function readHinted(page: Page, scope: string | null): Promise<Hinted[]> {
  return page.evaluate((scope) => window.sweepHelpers.readHinted(scope), scope)
}

/**
 * Brings the mark `id` into view and reads where to point at it: its centre and `nudge` off it
 * on each axis, a sector also a quarter and three quarters along its band, and at each point
 * every hinted element near enough to answer.
 */
export function readAround(page: Page, id: string, nudge: number): Promise<MarkAround | null> {
  return page.evaluate(([id, nudge]) => window.sweepHelpers.readAround(id, nudge), [
    id,
    nudge,
  ] as const)
}

/** The shown hint, if any, and the marks of the chart around `aimed` painted as pointed at. */
export function readSurface(page: Page, aimed: string): Promise<Surface | null> {
  return page.evaluate((aimed) => window.sweepHelpers.readSurface(aimed), aimed)
}

/**
 * Every box of the page and the panel, and the document, that scrolls sideways and is wider
 * inside than out, each said to be in `scope` where it, or what widens it, stands there.
 */
export function readOverflow(page: Page, scope: string | null): Promise<Overflowing[]> {
  return page.evaluate((scope) => window.sweepHelpers.readOverflow(scope), scope)
}

/** Every shown core heading of a section table in `scope`, against its frame (`readCore`). */
export function readCore(page: Page, scope: string | null): Promise<CoreHeading[]> {
  return page.evaluate((scope) => window.sweepHelpers.readCore(scope), scope)
}

/** Every visible text of `scope`, or of the page and its panel, that holds one of `texts`. */
export function readForbidden(
  page: Page,
  texts: readonly string[],
  scope: string | null,
): Promise<Occurrence[]> {
  return page.evaluate(([texts, scope]) => window.sweepHelpers.readForbidden(texts, scope), [
    texts,
    scope,
  ] as const)
}

/**
 * Marks what a reader may press to open a value (`data-sweep-press`) and answers their paths, and
 * how many of them are marks of a chart that act.
 */
export function markPressables(page: Page): Promise<{ acting: number; paths: string[] }> {
  return page.evaluate(() => window.sweepHelpers.markPressables())
}

/** Brings the pressable `index` into view and answers a point where the pointer reaches it. */
export function pressPoint(page: Page, index: number): Promise<Point | null> {
  return page.evaluate((index) => window.sweepHelpers.pressPoint(index), index)
}
