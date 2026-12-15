/**
 * What a frame's header says in words: what its buttons are called, what a fold
 * hides, and the name of a frame no goal heads — the work under no goal, a chain's
 * found work, or another space's work, named as the list's group and the board's lane
 * of that space are. The buttons' names say what the header shows, so the keyboard and
 * the eye are told one thing at every zoom.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { countedGroups } from '@/widgets/work-item-graph/utils/graphFrames.ts'
import { FOUND_FRAME, NO_PARENT_FRAME } from '@/widgets/work-item-graph/utils/graphGeometry.ts'
import type { FrameHead } from '@/widgets/work-item-graph/utils/graphGeometry.ts'

interface FrameWordsInput {
  far: () => boolean
  frame: () => FrameHead
  overview: () => boolean
  /** Its goal is the root of the chain the field is narrowed to. */
  root?: () => boolean
  working: () => number
}

export function useGraphFrameWords(input: FrameWordsInput) {
  const { t } = useI18n()

  /** The goal to open; the work under no goal and a chain's found work have none. */
  const goal = computed(() => {
    const { goal: head, id } = input.frame()
    return id === NO_PARENT_FRAME || id === FOUND_FRAME ? null : head
  })
  /** The frame holds a chain's work whose parent the chain does not hold. */
  const found = computed(() => input.frame().id === FOUND_FRAME)
  /** A frame says which it is: a stage stands under a parent, a goal under none. */
  const isStage = computed(() => goal.value?.kind === 'stage')
  const named = computed(() =>
    goal.value ? { reference: goal.value.reference, title: goal.value.title } : null,
  )
  /** The frame's name: its goal's title, another space's key and name, found work, or no goal. */
  const name = computed(() => {
    const { space } = input.frame()
    if (goal.value) return goal.value.title
    if (space) return t('workItem.grouped.space', space)
    return found.value ? t('graph.frame.found') : t('graph.frame.noGoal')
  })

  /**
   * What unfolding reveals in this view. The whole group's progress is separate;
   * neither a filter nor hidden closed work may inflate the promise of the fold.
   */
  const inside = computed(() => {
    const frame = input.frame()
    if (!frame.folded || !frame.foldable) return null
    const drawn = frame.visible ?? frame.progress
    const open = drawn.total - drawn.done
    // In All, even the shortest label (+N) must cover both kinds. A header
    // without a projection only knows the group's progress, not what was drawn.
    if (frame.visible && open > 0 && drawn.done > 0)
      return { count: drawn.total, words: t('graph.frame.inside') }
    if (open > 0) return { count: open, words: t('graph.frame.openInside', open) }
    if (drawn.done === 0) return null
    return { count: drawn.done, words: t('graph.frame.closedInside', drawn.done) }
  })
  /** The fold said whole, as a reader hears it at every zoom. */
  const insideWhole = computed(() => {
    const hidden = inside.value
    return hidden ? [`${hidden.count} ${hidden.words}`] : []
  })

  /** The fold as this zoom can show it; far out the words could not be read. */
  const insideShown = computed(() => {
    const hidden = inside.value
    if (!hidden) return ''
    if (input.far()) return `+${hidden.count}`
    if (input.overview()) return `${hidden.count} ${t('graph.frame.inside')}`
    return insideWhole.value.join('')
  })

  /** The work moving under it, said whole. */
  const live = computed(() => {
    const working = input.working()
    return working > 0 ? [`${working} ${t('graph.frame.working', working)}`] : []
  })

  /**
   * What the fold does and what it hides. Over the work under no goal the fold is the
   * header's one button, so it says the work moving under it too, as the goal's does.
   */
  const foldLabel = computed(() => {
    const verb = input.frame().folded ? 'unfold' : 'fold'
    const kind = isStage.value ? 'Stage' : 'Goal'
    const { space } = input.frame()
    let action = t(`graph.frame.${verb}None`)
    if (named.value) action = t(`graph.frame.${verb}${kind}`, named.value)
    else if (space) action = t(`graph.frame.${verb}Space`, space)
    else if (found.value) action = t(`graph.frame.${verb}Found`)
    return [action, ...insideWhole.value, ...(named.value ? [] : live.value)].join(' · ')
  })

  /** What a reader hears for the open target: the same facts the header shows. */
  const openLabel = computed(() => {
    const { progress, matches, space } = input.frame()
    const kind = isStage.value ? 'stage' : 'goal'
    const head = named.value ? t(`graph.frame.${kind}`, named.value) : name.value
    const root = named.value && input.root?.() ? [t('graph.rootLabel')] : []
    const { done, total } = progress
    const progressLabel = space ? 'graph.frame.cardsDoneOf' : 'graph.frame.doneOf'
    const standing = total ? t(progressLabel, { done, total }) : t('graph.frame.noTasks')
    const matched = matches === undefined ? [] : [t('graph.frame.matches', { count: matches })]
    const groups = countedGroups(progress).map(({ group, count }) => {
      const word = t(`graph.frame.${group}`, count)
      return `${count} ${word}`
    })
    return [
      head,
      ...root,
      ...matched,
      standing,
      ...groups,
      ...insideWhole.value,
      ...live.value,
    ].join(' · ')
  })

  return { goal, foldLabel, inside, insideShown, name, openLabel }
}
