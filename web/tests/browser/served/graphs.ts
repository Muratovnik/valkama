/**
 * The graph specs' spaces, all of them the unit fixture's broad space: whole, with live
 * work on it, with references renamed long, or cut down to the work under no goal.
 */
import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import type { LiveWork } from '@/shared/api/liveWorkModel.ts'
import type { PlanningReadModel } from '@/shared/api/planningModel.ts'

import { finishedFrameSpace } from '../../fixtures/graphFinishedSpace.ts'
import { broadSpace, liveWorkFor } from '../../fixtures/graphSpaces.ts'
import { SPACE_READ, spaceModelWith } from '../servedAnswers.ts'
import type { Served } from '../servedContracts.ts'

/** The broad space's workflow, work and links, with this live work on it when given. */
export function broadRead(live?: Record<string, LiveWork>) {
  const { model } = broadSpace()
  return {
    workflow: model.workflow,
    work_items: model.work_items,
    links: model.links,
    ...(live ? { live_work: live } : {}),
  }
}

/** The full graph with a tall open component and many independent finished goals. */
export function finishedFrameRead() {
  const { model } = finishedFrameSpace()
  return { workflow: model.workflow, work_items: model.work_items, links: model.links }
}

/** The broad space's live work; with `holder`, every live claim is held under that name. */
export function liveSpace(holder = '') {
  const { model } = broadSpace()
  const live = liveWorkFor(model)
  const items = holder
    ? model.work_items.map((item) =>
        item.work_item_id in live ? { ...item, claim_ref: holder } : item,
      )
    : model.work_items
  return { workflow: model.workflow, work_items: items, links: model.links, live_work: live }
}

/** Every other filed open item working, three unfiled ones too, one goal renamed `longest`. */
export function workingSpace(longest: string) {
  const { model } = broadSpace()
  const filed = model.work_items.filter((item) => !item.state?.is_terminal && item.parent_id)
  const unfiled = model.work_items.filter(
    (item) => !item.state?.is_terminal && !item.parent_id && !WORK_ITEM_TREE.isContainer(item),
  )
  const working = [...filed.filter((_, index) => index % 2 === 0), ...unfiled.slice(0, 3)]
  const live = Object.fromEntries(working.map((item) => [item.work_item_id, { state: 'working' }]))
  // The goal of the first worked-on item takes the longest reference.
  const renamed = working[0]?.parent_id
  const items = model.work_items.map((item) =>
    item.work_item_id === renamed ? { ...item, reference: longest } : item,
  )
  return { workflow: model.workflow, work_items: items, links: model.links, live_work: live }
}

/** An item of the broad space by its reference. */
function itemOf(model: PlanningReadModel, reference: string) {
  const found = model.work_items.find((item) => item.reference === reference)
  if (!found) throw new Error(`the broad space holds ${reference}`)
  return found
}

/** Two cards the field draws at an overview's size, one working and one held, renamed long. */
export function overviewSpace(longest: readonly string[]) {
  const { model } = broadSpace()
  // Two the field draws as cards at this size, standing in an open frame.
  const [working, held] = [itemOf(model, 'MAIN-220'), itemOf(model, 'MAIN-221')]
  const live: Record<string, LiveWork> = {
    [working.work_item_id]: { state: 'working' },
    [held.work_item_id]: { state: 'held' },
  }
  const items = model.work_items.map((item) => {
    if (item === working) return { ...item, reference: longest[0], claim_ref: 'an-agent' }
    if (item === held) return { ...item, reference: longest[1], claim_ref: 'an-agent' }
    return item
  })
  return { workflow: model.workflow, work_items: items, links: model.links, live_work: live }
}

/**
 * Two cards of one open frame worked on, the first with its links and the second with every link
 * of it taken away but its place under its goal; no other item has live work. The read, and
 * the two items as the broad space holds them.
 */
export function blockLiveSpace() {
  const { model } = broadSpace()
  // Two the field draws as cards at an overview's size: the first blocks two open items under
  // no goal, so the field draws its lines.
  const [linked, unlinked] = [itemOf(model, 'MAIN-232'), itemOf(model, 'MAIN-221')]
  const live: Record<string, LiveWork> = {
    [linked.work_item_id]: { state: 'working' },
    [unlinked.work_item_id]: { state: 'working' },
  }
  const links = model.links.filter(
    (link) =>
      link.kind === 'parent' ||
      (link.from !== unlinked.work_item_id && link.to !== unlinked.work_item_id),
  )
  const items = model.work_items.map((item) =>
    item === linked || item === unlinked ? { ...item, claim_ref: 'an-agent' } : item,
  )
  return {
    read: { workflow: model.workflow, work_items: items, links, live_work: live },
    linked,
    unlinked,
  }
}

/**
 * `read` with a chain of blocks through its folded work under no goal: the first task there
 * that `chosen` blocks is what every link from that work comes from, and each of those blocks. A
 * card lights past its own lines only along blocks, and the lines stand where they stood.
 */
export function chainedThrough(read: ReturnType<typeof blockLiveSpace>['read'], chosen: string) {
  const { links, work_items: items } = read
  const loose = new Set(
    items
      .filter((item) => item.parent_id === null && !WORK_ITEM_TREE.isContainer(item))
      .map((item) => item.work_item_id),
  )
  const held = links.find((link) => link.from === chosen && loose.has(link.to))
  if (!held) throw new Error('the chosen card blocks a task under no goal')
  return {
    ...read,
    links: links.map((link) => {
      const [source, target] =
        link.kind === 'discovered-from' ? [link.to, link.from] : [link.from, link.to]
      return loose.has(source) && !loose.has(target) ? { ...held, from: held.to, to: target } : link
    }),
  }
}

/**
 * Every open task of the broad space worked on and held by an agent, so every two
 * neighbouring cards the field draws carry the ring and the sign, wherever the layout set
 * them: one over another, side by side, and under a frame's header.
 */
export function allWorkingSpace() {
  const { model } = broadSpace()
  const working = model.work_items.filter(
    (item) => !item.state?.is_terminal && !WORK_ITEM_TREE.isContainer(item),
  )
  const ids = new Set(working.map((item) => item.work_item_id))
  const live: Record<string, LiveWork> = Object.fromEntries(
    working.map((item) => [item.work_item_id, { state: 'working' }]),
  )
  const items = model.work_items.map((item) =>
    ids.has(item.work_item_id) ? { ...item, claim_ref: 'an-agent' } : item,
  )
  return { workflow: model.workflow, work_items: items, links: model.links, live_work: live }
}

/** Only open work under no goal, too much of it to start open. */
export function looseSpace() {
  const { model } = broadSpace()
  const loose = model.work_items
    .filter((item) => item.parent_id === null && !WORK_ITEM_TREE.isContainer(item))
    .filter((item) => !item.state?.is_terminal)
    .slice(0, 25)
  return { workflow: model.workflow, work_items: loose, links: [] }
}

/** The broad space's item linked only to its goal, and a working item under another goal. */
export function twoItems() {
  const { lone, model } = broadSpace()
  if (!lone) throw new Error('the broad space holds a lone item')
  const elsewhere = model.work_items.find(
    (item) =>
      !item.state?.is_terminal &&
      item.kind !== 'goal' &&
      item.parent_id !== null &&
      item.parent_id !== lone.goal.work_item_id,
  )
  if (!elsewhere) throw new Error('the broad space holds work under another goal')
  return { lone: lone.item, elsewhere }
}

const read = (name: string, change: object): Served => ({
  name: `served/graphs.ts ${name}`,
  url: SPACE_READ,
  body: spaceModelWith(change),
})

export const served: Served[] = [
  read('broadRead()', broadRead()),
  read('finishedFrameRead()', finishedFrameRead()),
  read('broadRead({})', broadRead({})),
  read('broadRead(liveWorkFor())', broadRead(liveWorkFor(broadSpace().model))),
  read(
    'broadRead(twoItems() working)',
    broadRead({
      [twoItems().elsewhere.work_item_id]: { state: 'working' },
    }),
  ),
  read('liveSpace()', liveSpace()),
  read('liveSpace(holder)', liveSpace('claude (session 3f2a9c1e-5b7d-4e2a-9c1f-0a1b2c3d4e5f)')),
  read('workingSpace()', workingSpace('WWWWWWWW-888888888')),
  read('overviewSpace()', overviewSpace(['WWWWWWWW-888888888', 'ABCDEFGH-123456789'])),
  read('blockLiveSpace()', blockLiveSpace().read),
  read('allWorkingSpace()', allWorkingSpace()),
  read('looseSpace()', looseSpace()),
]
