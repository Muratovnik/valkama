/**
 * The card's head in the built app, opened with the facts a test gives it, and the measures its
 * alignment is read by: each text's baseline and the middle of its capitals, each mark's middle,
 * and how far apart they stand (`production-card-alignment.spec.ts`,
 * `production-card-signs.spec.ts`). The icon and hint walks open it as the card no fixture
 * shows otherwise (`ASKING_HEAD`).
 */
import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import { planningWorkItemEntity } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { heldSessions, openPlanFor, shortHolderCard } from './openSessionFixtures.ts'
import { blockedWorkItem, spaceScope, workItem, workItemRef } from './planningFixtures.ts'
import { asked, installQuestions } from './questionBackend.ts'

const CARD = serializePlatformRoute({
  module_id: 'planning',
  scope: spaceScope,
  entity: planningWorkItemEntity(workItemRef),
})

/** The room two texts of one line may stand apart from one baseline. */
const TOLERANCE = 1
/** The room a sign may stand off the middle of the capitals of its line, on every surface. */
const MIDDLE_ROOM = 0.5
/** Under half a pixel, so that two words of one line never round to two rows of pixels. */
export const BASELINE_ROOM = 0.25

/** Where a laid out element stands, its far edges with it. */
export async function box(locator: Locator) {
  const bounds = await locator.boundingBox()
  if (!bounds) throw new Error('not laid out')
  return { ...bounds, bottom: bounds.y + bounds.height, right: bounds.x + bounds.width }
}

export async function bottomOf(target: Locator) {
  const { bottom } = await box(target)
  return bottom
}

/** Where the words of a holder's name stand, which a button's inset does not move. */
export const wordsOf = (name: Locator) =>
  name.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const { left, right, top, bottom } = range.getBoundingClientRect()
    return { left, right, top, bottom, middle: (top + bottom) / 2 }
  })

interface TextMeasure {
  /** The text's baseline, from the top of its own run plus the font's ascent. */
  baseline: number
  /** The middle of its capitals: the baseline less half the height of an `H`. */
  capCentre: number
  text: string
}

export interface Measured {
  /** Each mark's vertical middle. */
  marks: Record<string, number>
  texts: Record<string, TextMeasure>
}

export interface Spec {
  marks: Record<string, string>
  root: string
  texts: Record<string, string>
}

export function measure(page: Page, spec: Spec): Promise<Measured> {
  return page.evaluate((input) => {
    const root = document.querySelector(input.root)
    if (!root) throw new Error(`no ${input.root}`)
    const canvas = document.createElement('canvas').getContext('2d')
    if (!canvas) throw new Error('no canvas')
    const texts: Record<string, TextMeasure> = {}
    for (const [name, selector] of Object.entries(input.texts)) {
      const element = root.querySelector(selector)
      if (!element) throw new Error(`no text ${selector}`)
      // A text the line has stepped aside is not drawn, so it has no line to measure.
      if (element.getClientRects().length === 0) continue
      const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
      let node: Node | null = walker.nextNode()
      while (node && !node.textContent?.trim()) node = walker.nextNode()
      if (!node) throw new Error(`no words in ${selector}`)
      const range = document.createRange()
      range.selectNodeContents(node)
      const box = range.getBoundingClientRect()
      const style = getComputedStyle(element)
      canvas.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
      const baseline = box.top + canvas.measureText('H').fontBoundingBoxAscent
      const capCentre = baseline - canvas.measureText('H').actualBoundingBoxAscent / 2
      texts[name] = { baseline, capCentre, text: node.textContent?.trim() ?? '' }
    }
    const marks: Record<string, number> = {}
    for (const [name, selector] of Object.entries(input.marks)) {
      const element = root.querySelector(selector)
      if (!element) throw new Error(`no mark ${selector}`)
      const box = element.getBoundingClientRect()
      marks[name] = (box.top + box.bottom) / 2
    }
    return { texts, marks }
  }, spec)
}

/** What a head holds beyond the state: each fact that prints a word beside its glyph. */
export interface Head {
  asking?: boolean
  description?: string
  /** The reference of the item's parent, which is a link among the facts. */
  goal?: string
  /** A session of Claude's holds it, opening in VS Code: the holder is that session's name. How
   * the record is signed, where the card is about that. */
  held?: boolean | string
  kind?: string
  /** The parent's own kind, which its sign is drawn by; the fixture's is a plain task. */
  parentKind?: string
  /** The sessions at work under a goal, as the card's read lists them. */
  participants?: object[]
  /** The description holds a pasted picture, which is a button that opens it. */
  picture?: boolean
  priority?: string
  /** The name of the state the item stands in. */
  state?: string
  /** When it last moved, which its date in the head is drawn from. */
  timing?: { last_activity_at: string; state_since: string }
  /** Clear the incoming blocker on the shared card to exercise the ordinary fact order. */
  unblocked?: boolean
}

export const FULL_HEAD: Head = { asking: true, goal: 'MAIN-12', kind: 'goal', priority: 'high' }

/**
 * What no fixture card shows: a question waiting, a parent and a pasted picture. A session
 * holds it, as the hint walk's card is held; the walk opens it with a plain holder too.
 */
export const ASKING_HEAD: Head = { asking: true, goal: 'MAIN-12', held: true, picture: true }

/** The picture's name, which its button says. */
export const PICTURE = 'screen.png'
const PICTURE_SHA = '5f'.repeat(32)
/** The picture as a paste writes it into a text. */
const PICTURED = `![${PICTURE}](</api/images/${PICTURE_SHA}>)`
/** A plain 160×60 PNG, wider and taller than a hint's anchor must be to be pointed at. */
const PICTURE_PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAKAAAAA8CAIAAABuCSZCAAAAdklEQVR42u3RAQ0AAAjDsOtEE8KQhQ9oMgVrqkeHiwWABViABViABViAAQuwAAuwAAuwAAMWYAEWYAEWYAEWYMACLMACLMACLMCABViABViABViAAQuwAAuwAAuwAAswYAEWYAEWYAEWYMACLMACLMACLMDfgRdOEwCyJDO//wAAAABJRU5ErkJggg=='

/**
 * The item under its parent: the card's read says the id, the space's whose reference and kind
 * that is.
 */
function inGoal(model: Record<string, unknown>, reference: string, kind?: string) {
  const items = model.work_items as { reference: string; work_item_id: string }[]
  return {
    ...model,
    work_items: items.map((item) => {
      if (item.work_item_id === workItem.work_item_id)
        return { ...item, parent_id: blockedWorkItem.work_item_id }
      return item.work_item_id === blockedWorkItem.work_item_id
        ? { ...item, reference, ...(kind ? { kind } : {}) }
        : item
    }),
  }
}

/** The space's items with the opened one's own times. */
const timed = (model: Record<string, unknown>, timing: object) =>
  (model.work_items as { reference: string }[]).map((item) =>
    item.reference === workItem.reference ? { ...item, timing } : item,
  )

/** The head of a card in the built app, on a state that moves, with the facts it is given. */
export async function openCard(page: Page, locale: 'ru' | 'en', width: number, head: Head = {}) {
  await page.addInitScript((chosen) => localStorage.setItem('valkama-locale', chosen), locale)
  await page.setViewportSize({ width, height: 900 })
  return openHead(page, head)
}

/** The same card, at the language and the width the page already has. */
export async function openHead(page: Page, head: Head = {}) {
  const { asking, goal, held, kind, parentKind, picture, priority, state = 'Review' } = head
  const { description, participants, timing } = head
  const holder = typeof held === 'string' ? held : undefined
  await installBackend(page, {
    openPlan: openPlanFor,
    sessionNames: held ? heldSessions() : [],
    card: (read) => ({
      ...(held ? shortHolderCard(read, holder) : read),
      ...(head.unblocked ? { links: [] } : {}),
      state: { ...(read.state as object), key: 'review', name: state, category: 'review' },
      ...(kind ? { kind } : {}),
      ...(priority ? { priority } : {}),
      ...(goal ? { parent_id: blockedWorkItem.work_item_id } : {}),
      ...(description ? { description } : {}),
      ...(participants ? { participants } : {}),
      ...(picture ? { description: `${String(read.description)}\n\n${PICTURED}` } : {}),
    }),
    space: (model) => {
      const space = goal ? inGoal(model, goal, parentKind) : model
      return timing ? { ...space, work_items: timed(space, timing) } : space
    },
  })
  if (asking) await installQuestions(page, [asked()])
  if (picture)
    await page.route(`**/api/images/${PICTURE_SHA}`, (route) =>
      route.fulfill({ contentType: 'image/png', body: Buffer.from(PICTURE_PNG, 'base64') }),
    )
  await page.goto(CARD)
  const drawer = page.locator('.drawer')
  await expect(drawer.locator('.card-facts')).toBeVisible()
  await expect(drawer.locator('.card-identity')).toBeVisible()
  await expect(drawer).toHaveCSS('transform', 'none')
  if (asking) await expect(drawer.locator('.card-question')).toBeVisible()
  if (goal) await expect(drawer.getByText(goal, { exact: true }).first()).toBeVisible()
  if (picture)
    await expect(drawer.locator('button.rich-image img')).toHaveJSProperty('complete', true)
  return drawer
}

/**
 * Every text of the line shares the first one's baseline, and each mark stands on the middle of
 * the capitals of the text it is paired with.
 */
export function alignmentGaps(measured: Measured, pairs: [string, string][]) {
  const [first, ...rest] = Object.values(measured.texts)
  const baselines = rest.map((other) => ({
    gap: Math.abs(other.baseline - first.baseline),
    label: `baseline of “${other.text}” against “${first.text}”`,
    room: TOLERANCE,
  }))
  const marks = pairs.map(([mark, text]) => {
    const target = measured.texts[text]
    return {
      gap: Math.abs(measured.marks[mark] - target.capCentre),
      label: `${mark} against the middle of “${target.text}”`,
      room: MIDDLE_ROOM,
    }
  })
  return [...baselines, ...marks]
}
