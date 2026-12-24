/**
 * Which frames a space's graph draws, what each counts, and which lines run
 * between what is drawn. The small space below names each rule's case by hand;
 * the broad space checks the same rules hold over a space of real size.
 */
import { describe, expect, it } from 'vitest'

import { countedGroups, frameProjection } from '@/widgets/work-item-graph/utils/graphFrames.ts'
import type { FrameProjectionInput } from '@/widgets/work-item-graph/utils/graphFrames.ts'
import { NO_PARENT_FRAME } from '@/widgets/work-item-graph/utils/graphGeometry.ts'

import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import type { PlanningEdge, WorkItemBrief } from '@/shared/api/planningModel.ts'
import { FOLD_ABOVE } from '@/shared/lib/treeRows.ts'

import { item, lines, link, STATES } from './fixtures/graphFrameItems.ts'
import { broadSpace } from './fixtures/graphSpaces.ts'

const ids = {
  E1: 'e1', // open goal: a1, a2, and the nested goal E4
  E2: 'e2', // open goal: b1, b2 (finished), b3
  E3: 'e3', // finished goal still holding c1
  E4: 'e4', // goal inside E1, holding d1
}

function space(): WorkItemBrief[] {
  const items = [
    item(ids.E1, 1, { goal: true }),
    item(ids.E2, 2, { goal: true }),
    item(ids.E3, 3, { goal: true, state: 'done' }),
    item(ids.E4, 4, { goal: true, parent: ids.E1 }),
    item('a1', 11, { parent: ids.E1 }),
    item('a2', 12, { parent: ids.E1, state: 'dev' }),
    item('b1', 21, { parent: ids.E2 }),
    item('b2', 22, { parent: ids.E2, state: 'done' }),
    item('b3', 23, { parent: ids.E2 }),
    item('c1', 31, { parent: ids.E3 }),
    item('d1', 41, { parent: ids.E4 }),
    item('l1', 51),
  ]
  const parents = new Set(items.map((entry) => entry.parent_id))
  return items.map((entry) => ({ ...entry, container: parents.has(entry.work_item_id) }))
}

function project(links: PlanningEdge[], options: Partial<FrameProjectionInput> = {}) {
  return frameProjection({ items: space(), links, showDone: false, ...options })
}

describe('lines between what is drawn', () => {
  it.each([
    [
      'to another goal ends on its frame, drawn from the goal to the work found in it',
      [link('a1', ids.E2)],
      {},
      [[ids.E2, 'a1', 'discovered-from', 1]],
    ],
    [
      'that blocks runs from the blocker',
      [link('a1', 'b1', 'blocks')],
      {},
      [['a1', 'b1', 'blocks', 1]],
    ],
    ['to its own goal draws nothing', [link('a1', ids.E1)], {}, []],
    ['to the goal round its own goal draws nothing', [link('d1', ids.E1)], {}, []],
    ['to hidden finished work draws nothing', [link('a1', 'b2')], {}, []],
    [
      'to finished work in «All» is drawn',
      [link('a1', 'b2')],
      { showDone: true },
      [['b2', 'a1', 'discovered-from', 1]],
    ],
    [
      'to an end the read could not read draws nothing',
      [link('a1', 'elsewhere', 'blocks')],
      {},
      [],
    ],
    ['a parent edge is never a line', [link(ids.E2, 'b1', 'parent')], {}, []],
    [
      'into a folded frame lands on it, two links one solid line',
      [link('b1', 'a1'), link('a1', 'b3', 'blocks')],
      { choices: { [ids.E2]: true } },
      [['a1', ids.E2, 'blocks', 2]],
    ],
    [
      'two links into a folded frame that do not block stay one dashed line',
      [link('b1', 'a1'), link('a1', 'b3', 'relates-to')],
      { choices: { [ids.E2]: true } },
      [['a1', ids.E2, 'discovered-from', 2]],
    ],
    [
      'inside one folded frame draws nothing',
      [link('b1', 'b3', 'blocks')],
      { choices: { [ids.E2]: true } },
      [],
    ],
    [
      'a nested card in a folded frame lands on the outer frame',
      [link('d1', 'b1')],
      { choices: { [ids.E1]: true } },
      [['b1', ids.E1, 'discovered-from', 1]],
    ],
    [
      'each way round keeps its own arrow',
      [link('a1', 'b1', 'blocks'), link('a1', 'b1')],
      {},
      [
        ['a1', 'b1', 'blocks', 1],
        ['b1', 'a1', 'discovered-from', 1],
      ],
    ],
  ] as const)('a link %s', (_, links, options, expected) => {
    const projected = project([...links], options)
    expect(lines(projected)).toEqual(expected)
  })
})

describe('frames and what they count', () => {
  it('counts filtered matches separately from the whole group and what unfolding can reveal', () => {
    const filtered = project([], {
      shown: new Set(['b1', 'b2', ids.E2]),
      choices: { [ids.E2]: true },
    })
    const held = filtered.frames.find((frame) => frame.id === ids.E2)
    expect(held).toMatchObject({
      matches: 3,
      visible: { total: 1, done: 0 },
      progress: { total: 3, done: 1 },
    })
    const all = project([], {
      shown: new Set(['b1', 'b2', ids.E2]),
      showDone: true,
      choices: { [ids.E2]: false },
    })
    const shown = all.frames.find((frame) => frame.id === ids.E2)
    expect(shown).toMatchObject({
      matches: 3,
      visible: { total: 2, done: 1 },
      progress: { total: 3, done: 1 },
    })
    expect(shown?.cards.map((card) => card.work_item_id)).toEqual(['b1', 'b2'])
    expect(project([]).frames.find((frame) => frame.id === ids.E2)?.matches).toBeUndefined()
  })

  it('counts a matching nested container once in each containing frame without calling it a task', () => {
    const filtered = project([], { shown: new Set([ids.E4, 'd1']) })
    expect(filtered.frames.find((frame) => frame.id === ids.E1)).toMatchObject({
      matches: 2,
      progress: { total: 3 },
    })
    expect(filtered.frames.find((frame) => frame.id === ids.E4)).toMatchObject({
      matches: 2,
      progress: { total: 1 },
    })
  })

  it('counts every item under a goal, nested work included, whatever a filter lets through', () => {
    const whole = project([])
    const filtered = project([], { shown: new Set(['a1']) })
    const progress = (projected: ReturnType<typeof project>, id: string) =>
      projected.frames.find((frame) => frame.id === id)?.progress
    expect(progress(whole, ids.E1)).toEqual({
      active: 1,
      ahead: 2,
      blocked: 0,
      done: 0,
      review: 0,
      total: 3,
      waiting: 0,
    })
    expect(progress(filtered, ids.E1)).toEqual(progress(whole, ids.E1))
    expect(progress(whole, ids.E2)).toMatchObject({ done: 1, ahead: 2, total: 3 })
  })

  it('counts a task taken with nobody on it as ahead, and apart from the work under way', () => {
    const work = { working: false, waits: 'idle' as const }
    const items = space().map((entry) => (entry.number === 12 ? { ...entry, work } : entry))
    const [frame] = project([], { items }).frames
    expect(frame.progress).toMatchObject({ active: 0, ahead: 3, waiting: 1, total: 3 })
    expect(countedGroups(frame.progress)).toEqual([{ group: 'waiting', count: 1 }])
  })

  it('draws a finished goal that still holds open work, and a nested goal inside its own', () => {
    const projected = project([])
    const frame = (id: string) => projected.frames.find((entry) => entry.id === id)
    expect(frame(ids.E3)?.cards.map((entry) => entry.work_item_id)).toEqual(['c1'])
    expect(frame(ids.E4)?.parentId).toBe(ids.E1)
    expect(frame(ids.E1)?.members).toEqual(['a1', 'a2', 'd1'])
    // A frame comes after the frame it stands in.
    const order = projected.frames.map((entry) => entry.id)
    expect(order.indexOf(ids.E4)).toBeGreaterThan(order.indexOf(ids.E1))
    expect(order.at(-1)).toBe(NO_PARENT_FRAME)
  })

  it('under a filter draws only the frames it found something in', () => {
    const projected = project([], { shown: new Set(['b1', 'd1']) })
    expect(projected.frames.map((frame) => frame.id)).toEqual([ids.E1, ids.E2, ids.E4])
    expect(projected.cards.map((entry) => entry.work_item_id)).toEqual(['b1', 'd1'])
  })

  it('folds a frame above the threshold and one with nothing open; a choice overrides', () => {
    const many = Array.from({ length: FOLD_ABOVE + 1 }, (_, index) =>
      item(`m${index}`, 100 + index, { parent: ids.E2 }),
    )
    const items = [...space(), ...many]
    const folded = (choices = {}) =>
      frameProjection({ items, links: [], showDone: false, choices }).frames.map((frame) => [
        frame.id,
        frame.folded,
      ])
    expect(folded()).toEqual([
      [ids.E1, false],
      [ids.E2, true],
      [ids.E3, false],
      [ids.E4, false],
      [NO_PARENT_FRAME, false],
    ])
    expect(folded({ [ids.E2]: false, [ids.E1]: true })).toEqual([
      [ids.E1, true],
      [ids.E2, false],
      [ids.E3, false],
      [NO_PARENT_FRAME, false],
    ])
  })
})

/** `count` finished items under no goal. */
const finished = (count: number) =>
  Array.from({ length: count }, (_, index) => item(`f${index}`, 200 + index, { state: 'done' }))

/** Whether the frame of the work under none is folded; undefined when it is not drawn. */
const noneFolded = (count: number, showDone: boolean) =>
  frameProjection({
    items: [...space(), ...finished(count)].filter((entry) => entry.work_item_id !== 'l1'),
    links: [],
    showDone,
  }).frames.find((frame) => frame.id === NO_PARENT_FRAME)?.folded

describe('the work under none with nothing open', () => {
  it('is drawn open in «All» while its finished work is small, and folds past the threshold', () => {
    expect(noneFolded(3, true)).toBe(false)
    expect(noneFolded(FOLD_ABOVE + 1, true)).toBe(true)
  })

  it('is not drawn in «Open» at all', () => {
    expect(noneFolded(3, false)).toBeUndefined()
  })
})

describe('the structural key', () => {
  const base = () => frameProjection({ items: space(), links: [link('a1', 'b1')], showDone: false })
  const change = (
    edit: (items: WorkItemBrief[]) => WorkItemBrief[],
    extra: Partial<FrameProjectionInput> = {},
  ) =>
    frameProjection({ items: edit(space()), links: [link('a1', 'b1')], showDone: false, ...extra })
      .key

  it.each([
    [
      'a state within the open work',
      (items: WorkItemBrief[]) =>
        items.map((entry) =>
          entry.work_item_id === 'a1' ? { ...entry, state: STATES.dev } : entry,
        ),
    ],
    [
      'a holder and its claim',
      (items: WorkItemBrief[]) =>
        items.map((entry) =>
          entry.work_item_id === 'a1'
            ? { ...entry, claim_ref: 'agent', claim_state: 'live' as const }
            : entry,
        ),
    ],
    [
      'a title',
      (items: WorkItemBrief[]) => items.map((entry) => ({ ...entry, title: `${entry.title}!` })),
    ],
  ])('does not move for %s', (_, edit) => {
    expect(change(edit)).toBe(base().key)
  })

  it.each([
    ['a fold', { choices: { [ids.E1]: true } }],
    ['«All»', { showDone: true }],
    ['a new link', { links: [link('a1', 'b1'), link('a2', 'b3', 'blocks')] }],
    ['a link that starts blocking', { links: [link('a1', 'b1', 'blocks')] }],
  ] as const)('moves for %s', (_, extra) => {
    expect(change((items) => items, extra)).not.toBe(base().key)
  })
})

describe('the broad space', () => {
  const { model, lone, goals } = broadSpace()
  const projected = frameProjection({
    items: model.work_items,
    links: model.links,
    showDone: false,
  })

  it('loses no open work: drawn cards and the open work of folded frames add up to all of it', () => {
    const folded = projected.frames.filter((frame) => frame.folded)
    const hidden = folded.reduce((sum, frame) => sum + frame.open, 0)
    expect(projected.cards.length + hidden).toBe(311)
    expect(projected.cards).toHaveLength(132)
  })

  it('folds the work under none, the largest goal and the open goals with nothing open', () => {
    const folded = projected.frames.filter((frame) => frame.folded).map((frame) => frame.id)
    expect(folded.toSorted()).toEqual(
      [
        NO_PARENT_FRAME,
        goals[0].work_item_id,
        ...goals
          .filter((goal) => goal.title.startsWith('An open stream'))
          .map((goal) => goal.work_item_id),
      ].toSorted(),
    )
    expect(projected.frames).toHaveLength(46)
  })

  it('shows the item whose only link is to its own goal, inside that goal, open', () => {
    const frame = projected.frames.find((entry) => entry.id === lone?.goal.work_item_id)
    expect(frame?.folded).toBe(false)
    expect(frame?.cards.map((entry) => entry.work_item_id)).toContain(lone?.item.work_item_id)
    const touching = projected.edges.filter((edge) =>
      edge.links.some(
        (entry) => entry.from === lone?.item.work_item_id || entry.to === lone?.item.work_item_id,
      ),
    )
    expect(touching).toHaveLength(0)
  })

  it('draws every link from open work to another drawn goal as a line to its frame', () => {
    const drawn = new Set(projected.frames.map((frame) => frame.id))
    const goalIds = new Set(goals.map((goal) => goal.work_item_id))
    const byId = new Map(model.work_items.map((entry) => [entry.work_item_id, entry]))
    const foreign = model.links.filter((entry) => {
      const [work, goal] = goalIds.has(entry.to) ? [entry.from, entry.to] : [entry.to, entry.from]
      const card = byId.get(work)
      return (
        goalIds.has(goal) &&
        drawn.has(goal) &&
        card !== undefined &&
        !WORK_ITEM_TREE.isContainer(card) &&
        card.open &&
        card.parent_id !== goal
      )
    })
    expect(foreign.length).toBeGreaterThan(0)
    for (const entry of foreign) {
      const line = projected.edges.find((edge) =>
        edge.links.some((one) => one.from === entry.from && one.to === entry.to),
      )
      expect(line, `${entry.from} → ${entry.to}`).toBeDefined()
      expect([line?.source, line?.target]).toContain(goalIds.has(entry.to) ? entry.to : entry.from)
    }
  })
})

const frameIn =
  (items: WorkItemBrief[], extra: Partial<FrameProjectionInput> = {}) =>
  (id: string) => {
    const found = frameProjection({ items, links: [], showDone: false, ...extra }).frames.find(
      (entry) => entry.id === id,
    )
    if (!found) throw new Error(`${id} is not drawn`)
    return found
  }

/** The key of a field that holds the frame «held» folded by choice. */
const heldKey = (items: WorkItemBrief[]) =>
  frameProjection({ items, links: [], showDone: false, choices: { held: true } }).key

describe('whether a frame has anything to unfold', () => {
  it('a goal nothing was filed under has not, and stays folded whatever was stored', () => {
    const items = [...space(), item('empty', 50, { goal: true })]
    const stored: Record<string, boolean>[] = [{}, { empty: false }]
    for (const choices of stored) {
      const frame = frameIn(items, { choices })('empty')
      expect(frame.foldable).toBe(false)
      expect(frame.folded).toBe(true)
      expect(frame.progress.total).toBe(0)
    }
  })

  it('a goal whose work the view hides has not until the view draws it, and counts it all along', () => {
    const items = [
      ...space(),
      item('finished', 60, { goal: true }),
      item('f1', 61, { parent: 'finished', state: 'done' }),
    ]
    const hidden = frameIn(items, { choices: { finished: false } })('finished')
    expect(hidden).toMatchObject({ foldable: false, folded: true })
    expect(hidden.progress).toMatchObject({ done: 1, total: 1 })
    const drawn = frameIn(items, { showDone: true, choices: { finished: false } })('finished')
    expect(drawn).toMatchObject({ foldable: true, folded: false })
  })

  it('a goal holding only another goal has it to unfold, though it holds no tasks', () => {
    const items = [
      ...space(),
      item('outer', 70, { goal: true }),
      item('inner', 71, { goal: true, parent: 'outer' }),
    ]
    const outer = frameIn(items, { choices: { outer: false } })('outer')
    expect(outer).toMatchObject({ foldable: true, folded: false })
    expect(outer.progress.total).toBe(0)
    expect(frameIn(items, { choices: { outer: false } })('inner').foldable).toBe(false)
  })

  it('a frame a filter found work in has it to unfold; an empty goal is not drawn under one', () => {
    const items = [...space(), item('empty', 50, { goal: true })]
    const shown = new Set(['b1'])
    const projected = frameProjection({ items, links: [], showDone: false, shown })
    expect(projected.frames.map((frame) => frame.id)).toEqual([ids.E2])
    expect(projected.frames[0].foldable).toBe(true)
    // The count stays the goal's own, not the filter's.
    expect(projected.frames[0].progress.total).toBeGreaterThan(1)
  })

  it('changes the field’s key, because the keyboard walks what the layout placed', () => {
    const before = [...space(), item('held', 80, { goal: true })]
    const after = [...before, item('h1', 81, { parent: 'held' })]
    expect(heldKey(before)).not.toBe(heldKey(after))
  })
})
