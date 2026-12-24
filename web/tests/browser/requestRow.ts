import { expect } from '@playwright/test'
import type { Locator } from '@playwright/test'

import { frames } from './frames.ts'

/*
 * The row of controls at the foot of a question or of a list under a comment
 * (`RequestActions`), read off the built page: what is drawn on each of its lines, where the two
 * answers stand, and what the step of declining does to it. Every consumer of the row is held to
 * the same rules, so they live here once.
 */

/** The gap a row keeps between its controls. */
const GAP = 8

/** The answers of a question of a kind, in order, without the sign before them. */
export const answersOf = (record: Locator) =>
  record.locator('[data-request-answers] .request-box').getByRole('button')

/** What the sign before those answers says comes of the first of them, once pressed. */
export async function expectFirstEffect(record: Locator, words: RegExp) {
  const sign = record.locator('[data-request-effects] .info-tip-trigger')
  await sign.click()
  await expect(record.page().locator('.request-effect').first()).toHaveText(words)
  await sign.click()
  await expect(record.page().locator('.request-effect')).toHaveCount(0)
}

type Edge = { bottom: number; left: number; right: number; top: number }

/**
 * Each control of the row as drawn: the comment's glyph by its `path`, the others by their box,
 * whether it stands before the two answers, and whether in the place before them. Only what can
 * be seen counts. `apart` says the row is as narrow as a phone's, where that place is the line
 * above the buttons (DESIGN.md).
 */
const membersOf = (row: Locator) =>
  row.evaluate((node) => {
    const members = [...node.querySelectorAll<HTMLElement>('button')]
      .filter((button) => getComputedStyle(button).visibility === 'visible')
      .filter((button) => button.getClientRects().length > 0)
      .map((button) => {
        const path = button.querySelector('svg path')
        const { bottom, left, right, top } = (path ?? button).getBoundingClientRect()
        const whole = button.getBoundingClientRect()
        return {
          bottom,
          left,
          right,
          top,
          lead: button.closest('.request-pair') === null,
          placed: button.closest('.request-lead') !== null,
          slotted: button.closest('.request-lead, .request-pair') === null,
          name: (button.getAttribute('aria-label') ?? button.textContent ?? '').trim(),
          box: { bottom: whole.bottom, left: whole.left, right: whole.right, top: whole.top },
        }
      })
    const { bottom, left, right, top } = node.getBoundingClientRect()
    const lead = node.querySelector('.request-lead')
    const apart = lead !== null && getComputedStyle(lead).order === '-1'
    // The place itself, whatever it holds.
    const box = lead?.getBoundingClientRect()
    const place = box
      ? { bottom: box.bottom, left: box.left, right: box.right, top: box.top }
      : null
    const row = { bottom, left, right, top }
    return { apart, row, members, place }
  })
type Row = Awaited<ReturnType<typeof membersOf>>

export const centre = (edge: Edge) => (edge.top + edge.bottom) / 2
export const near = (one: number, other: number) => Math.abs(one - other) <= 1
/** No line, including the first one, is kept empty for confirmation. */
function expectNoEmptyBand({ members, row }: Row, what: string) {
  const spans = members
    .map((member) => [member.box.top, member.box.bottom] as const)
    .sort((a, b) => a[0] - b[0])
  const top = (spans[0]?.[0] ?? row.top) - row.top
  expect(top, `${what}: the row starts with a control`).toBeLessThanOrEqual(1)
  let reached = spans[0]?.[1] ?? row.top
  for (const [start, end] of spans) {
    expect(start - reached, `${what}: no empty band between lines`).toBeLessThanOrEqual(GAP + 1)
    reached = Math.max(reached, end)
  }
  expect(near(row.bottom, reached), `${what}: the row ends with a control`).toBe(true)
}

/** The two answers on one line at the row's end, and what comes before them at its start, in
 *  order, one gap apart, so that none of it changes sides with the width. */
function expectSides({ members, place, row }: Row, what: string) {
  const pair = members.filter((member) => !member.lead)
  const lead = members.filter((member) => member.lead)
  const [wayOut, onward] = pair
  if (wayOut && onward) {
    expect(near(wayOut.top, onward.top), `${what}: the pair shares a line`).toBe(true)
    expect(near(onward.right, row.right), `${what}: the pair ends the row`).toBe(true)
  }
  const [first, ...rest] = lead
  if (!first) return
  expect(
    first.box.left - row.left,
    `${what}: the first control starts the row`,
  ).toBeLessThanOrEqual(GAP)
  let before = first.box
  for (const { box, placed } of rest) {
    const sameLine = near(centre(before), centre(box))
    // The comment's glyph is moved onto the axis of the radios, so the gap after it is not
    // quite the row's; what follows still stands right after it, not across the line. A control
    // of the place wraps inside the place, so its new line starts where the place does.
    const start = placed && place ? place.left : row.left
    if (sameLine)
      expect(box.left - before.right, `${what}: right after`).toBeLessThanOrEqual(2 * GAP)
    else expect(box.left - start, `${what}: a new line starts at its start`).toBeLessThan(GAP)
    before = box
  }
}

function expectOnOneLine(members: Row['members'], what: string) {
  const [first, ...rest] = members.map((member) => centre(member.box))
  for (const other of rest) expect(near(other, first ?? other), what).toBe(true)
}

const pairOf = (measured: Row) => measured.members.filter((member) => !member.lead)

/** How wide these controls are side by side. */
const across = (members: Row['members']) =>
  members.reduce((sum, { box }) => sum + box.right - box.left, GAP * (members.length - 1))

/** Whether these controls fit side by side across the row. */
const fitAcross = (members: Row['members'], { row }: Row) => across(members) <= row.right - row.left

/**
 * On a phone's row the comment's glyph stands on the buttons' line where it fits beside them, and
 * only where it does not, first on the place's line, before what the place holds: never on a line
 * of its own, nor over the buttons where their line would hold it. The buttons stand under the
 * place, one line where they fit across, the pair one line wherever.
 */
function expectGlyphPlaced(measured: Row, place: Edge, what: string) {
  const slotted = measured.members.filter((member) => member.slotted)
  const rest = measured.members.filter((member) => !member.lead)
  const beside = fitAcross([...slotted, ...rest], measured)
  const firstPlaced = measured.members.find((member) => member.placed)
  for (const glyph of slotted) {
    const { box } = glyph
    const onPlace = box.top < place.bottom - 1 && place.top < box.bottom - 1
    const withButtons = rest.some((member) => near(centre(member.box), centre(box)))
    expect(onPlace || withButtons, `${what}: ${glyph.name} on no line of its own`).toBe(true)
    expect(withButtons, `${what}: ${glyph.name} beside the buttons where it fits there`).toBe(
      beside,
    )
    if (beside) continue
    expect(box.right, `${what}: ${glyph.name} before the place`).toBeLessThanOrEqual(place.left + 1)
    // On the axis of the first line of controls in the place, where it holds any.
    if (firstPlaced)
      expect(
        Math.abs(centre(glyph) - centre(firstPlaced.box)),
        `${what}: ${glyph.name} on the line of ${firstPlaced.name}`,
      ).toBeLessThanOrEqual(3)
  }
  if (fitAcross(rest, measured)) expectOnOneLine(rest, `${what}: the buttons are one line`)
  else expectOnOneLine(pairOf(measured), `${what}: the pair is one line`)
  for (const member of rest)
    expect(member.box.top, `${what}: ${member.name} under the place`).toBeGreaterThanOrEqual(
      place.bottom - 1,
    )
}

function expectOneLineWhereItFits(measured: Row, what: string) {
  const fits = fitAcross(measured.members, measured)
  if (!measured.apart || !measured.place) {
    if (fits) expectOnOneLine(measured.members, `${what}: one line, as everything fits`)
    return
  }
  // As narrow as a phone's, the place before the buttons is the line above theirs, and the whole
  // row, the place with it, one line only where all of it fits.
  const place = measured.place
  const [first, ...others] = measured.members.map((member) => member.box)
  const placeAlong = first !== undefined && place.top < first.bottom && first.top < place.bottom
  if (placeAlong && others.every((other) => near(centre(other), centre(first)))) {
    expect(fits, `${what}: one line only where all of it fits`).toBe(true)
    return
  }
  expectGlyphPlaced(measured, place, what)
}

/**
 * A question's row of answers stands inside its record, whole: the row is no wider than the
 * question's foot, every button stands inside the record's frame, and none cuts its words to keep
 * a line; a button of a sign alone has none, and its press reaches past its box. Measured against the frame, not the row, since a row that cannot wrap widens itself
 * past the foot with what it holds: at 390px in Russian the four answers of a task an agent moves
 * into a goal ran 121px past the record, «Не делать» out of the window.
 */
export async function expectInside(row: Locator, what: string) {
  const { cut, foot, frame, members, rowRight } = await row.evaluate((node) => {
    const box = (element: Element | null) => {
      const { left, right } = element?.getBoundingClientRect() ?? node.getBoundingClientRect()
      return { left, right }
    }
    const shown = [...node.querySelectorAll<HTMLElement>('button')].filter(
      (button) => button.getClientRects().length > 0,
    )
    return {
      cut: shown
        .filter((button) => button.scrollWidth > button.clientWidth + 0.5)
        .map((button) => (button.textContent ?? '').trim())
        .filter((words) => words !== ''),
      foot: box(node.closest('.request-foot')),
      frame: box(node.closest('.request-card')),
      members: shown.map((button) => ({ ...box(button), name: (button.textContent ?? '').trim() })),
      rowRight: box(node).right,
    }
  })
  expect(rowRight - foot.right, `${what}: the row is no wider than the foot`).toBeLessThanOrEqual(
    0.5,
  )
  for (const { left, name, right } of members) {
    expect(right - frame.right, `${what}: ${name} ends inside the record`).toBeLessThanOrEqual(0.5)
    expect(frame.left - left, `${what}: ${name} starts inside the record`).toBeLessThanOrEqual(0.5)
  }
  expect(cut, `${what}: no button cuts its words`).toEqual([])
}

/**
 * The rules of the row, every one: no empty band, the pair at the end and what comes before it
 * at the start, one line where it all fits. A row that declines nothing (`declinable` false, a
 * list under a comment) also keeps no place for the asking.
 */
export async function expectRow(row: Locator, what: string, { declinable = true } = {}) {
  const measured = await membersOf(row)
  expect(measured.members.length, `${what}: has controls`).toBeGreaterThan(0)
  expectNoEmptyBand(measured, what)
  // Nor inside its buttons: one keeps room only for a word it can show, and a row that declines
  // nothing has no "Don't answer" to show.
  if (!declinable)
    for (const { name, room } of await heldRoom(row))
      expect(room, `${what}: ${name} as wide as its words`).toBeLessThanOrEqual(1)
  expectSides(measured, what)
  expectOneLineWhereItFits(measured, what)
  return measured
}

/**
 * How much wider each button that holds room for its other word (`request-held`) is than its
 * own words and its padding: the room it keeps for a word it may show instead.
 */
const heldRoom = (row: Locator) =>
  row.evaluate((node) =>
    [...node.querySelectorAll<HTMLElement>('.request-held')]
      .filter((button) => button.getClientRects().length > 0)
      .map((button) => {
        const text = document
          .createTreeWalker(button, NodeFilter.SHOW_TEXT, {
            acceptNode: (found) =>
              found.textContent?.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT,
          })
          .nextNode()
        const range = document.createRange()
        if (text) range.selectNodeContents(text)
        const words = text ? range.getBoundingClientRect().width : 0
        const style = getComputedStyle(button)
        const padding = Number.parseFloat(style.paddingLeft) + Number.parseFloat(style.paddingRight)
        const name = (button.textContent ?? '').trim()
        return { name, room: button.getBoundingClientRect().width - words - padding }
      }),
  )

const nextFrames = (scope: Locator) => frames(scope)

/** Both presses stay put. A second press on the first button only goes back. */
export async function expectStep(card: Locator, what: string) {
  const row = card.locator('.request-actions')
  await row.evaluate((node) => node.scrollIntoView({ behavior: 'instant', block: 'nearest' }))
  const before = await membersOf(row)
  const first = card.locator('.request-way-out')
  await first.click()
  await expect(first).toHaveAccessibleName(/^(?:Back|Назад)$/u)
  await expect(first).toBeFocused()
  await expect(card.getByRole('alert')).toHaveCount(0)
  await expect(card.locator('.request-onward')).toBeInViewport({ ratio: 1 })
  await nextFrames(card)
  const during = await membersOf(row)
  expect(during.row, `${what}: the row stays`).toEqual(before.row)
  expect(
    pairOf(during).map(({ box }) => box),
    `${what}: the pair stays`,
  ).toEqual(pairOf(before).map(({ box }) => box))
  await first.click()
  await expect(first).toHaveAccessibleName(/^(?:Don't answer|Не отвечать)$/u)
  await expect(first).toBeFocused()
}
