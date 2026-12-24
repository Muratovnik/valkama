import { computed, onBeforeUnmount, reactive, ref, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import { fetchWorkItemChain } from '@/shared/api/planningChainApi.ts'
import type { ChainScope, WorkItemChain } from '@/shared/api/planningChainApi.ts'
import type { WorkItemBrief } from '@/shared/api/planningModel.ts'

type ChainRoot = Pick<WorkItemBrief, 'kind' | 'planning_space_id' | 'work_item_id'>

/** What the card says of itself: whether it reads the primary store, and its refreshes. */
interface ChainCard {
  readonly refreshToken: number
  readonly writable: boolean
}

/** One scope of the chain as last read, and whether that read runs or failed. */
export interface ChainReading {
  readonly chain: WorkItemChain | null
  readonly failed: boolean
  readonly loading: boolean
  readonly load: () => Promise<void>
}

/**
 * One scope of a root's chain, read while `root` names an item and again as `again` moves. A
 * refresh keeps the last answer on screen; another root, or none, drops it.
 */
function useScopeRead(scope: ChainScope, root: () => string, again: () => unknown): ChainReading {
  const answer = shallowRef<WorkItemChain | null>(null)
  const loading = ref(false)
  const failed = ref(false)
  let identity = ''
  let controller: AbortController | undefined

  async function load() {
    const id = root()
    controller?.abort()
    if (id !== identity) {
      identity = id
      answer.value = null
      failed.value = false
    }
    loading.value = id !== ''
    if (!id) return
    const current = new AbortController()
    controller = current
    try {
      const next = await fetchWorkItemChain(id, scope, current.signal)
      if (current.signal.aborted) return
      answer.value = next
      failed.value = false
    } catch {
      if (!current.signal.aborted) failed.value = true
    } finally {
      if (!current.signal.aborted) loading.value = false
    }
  }

  watch([root, again], () => void load(), { immediate: true })
  onBeforeUnmount(() => controller?.abort())
  return reactive({ chain: answer, failed, load, loading })
}

/**
 * The chain an open item heads, read once per open and again on every refresh
 * the inspector itself takes (`refreshToken`), so the card's composition is never
 * older than the card.
 *
 * A refresh keeps the last answer for the requested item and scope on screen.
 * The last root's totals also keep the scope control available across a scope change.
 *
 * The chain is keyed by the item's own id, which only the loaded record carries,
 * so the root is empty until the card has its item, and stays empty for an item
 * of an attached store, whose chain the endpoint cannot read: a card that is not
 * `writable`. Each scope is read once per root and once per refresh, never twice for one
 * answer.
 *
 * A goal or a stage is read first as its contents, the work under it, and a task as its
 * chain, what grew from it: a task holds no work, so its contents are always empty. The
 * reader's choice, or the one Back or an address brings, holds over that. The contents of a
 * goal or a stage are read whichever scope the reader chose, since the card's head says from
 * them how much is left (`contents`).
 */
export function useWorkItemChain(record: Readonly<Ref<ChainRoot | null>>, card: ChainCard) {
  const item = () => (card.writable ? record.value : null)
  const root = () => item()?.work_item_id ?? ''
  const isContainer = () => {
    const read = item()
    return read !== null && WORK_ITEM_TREE.isContainer(read)
  }
  const chosen = ref<ChainScope | null>(null)
  const scope = computed<ChainScope>({
    get: () => chosen.value ?? (isContainer() ? 'tree' : 'chain'),
    set: (next) => {
      chosen.value = next
    },
  })
  const again = () => card.refreshToken
  const reads = {
    tree: useScopeRead(
      'tree',
      () => (isContainer() || scope.value === 'tree' ? root() : ''),
      again,
    ),
    chain: useScopeRead('chain', () => (scope.value === 'chain' ? root() : ''), again),
  }
  const shown = computed(() => reads[scope.value])
  /** The space the root stands in, which the reader's folds of its contents are kept by. */
  const space = computed(() => item()?.planning_space_id ?? '')
  const loading = computed(() => shown.value.loading)
  const failed = computed(() => shown.value.failed)
  const chain = computed(() => shown.value.chain)

  /** The root as the latest answer of either scope gave it, for the item now open. */
  const seen = shallowRef<{ id: string; root: WorkItemChain['root'] } | null>(null)
  watch(
    [() => reads.tree.chain, () => reads.chain.chain],
    (next, previous) => {
      const latest = next.find((one, index) => one && one !== previous[index])
      if (latest) seen.value = { id: root(), root: latest.root }
    },
    { flush: 'sync' },
  )
  const lastRoot = computed(() => (seen.value?.id === root() ? seen.value.root : null))

  /**
   * The work beside the item: the contents of the goal or stage right over it, read from the time
   * the reader first asks where the item stands (`placed`), and with every refresh after that.
   */
  const placed = ref(false)
  const beside = useScopeRead(
    'tree',
    () => (placed.value && lastRoot.value?.above.at(-1)?.work_item_id) || '',
    again,
  )

  /** Nothing more is coming: the card stands as tall as it will. */
  const answered = computed(
    () =>
      ![...Object.values(reads), beside].some((read) => read.loading) &&
      (root() === '' || chain.value !== null || failed.value),
  )
  /**
   * Show the chain for known work or a failure the reader can retry.
   * A refresh keeps the last answer, so the list stays in place during the read.
   */
  const grown = computed(() => {
    if (failed.value) return true
    if (lastRoot.value) return lastRoot.value.totals.chain > 0
    return answered.value ? false : null
  })

  /**
   * Another reading of the same root, which is a different question to the server: the contents
   * kept for the head are asked again as they are shown.
   */
  function setScope(next: ChainScope) {
    if (next === scope.value) return
    scope.value = next
    if (next === 'tree' && isContainer()) void reads.tree.load()
  }

  const load = () => shown.value.load()
  /** The work under a goal or a stage, whichever scope is shown; null for a task. */
  const contents = computed(() => (root() && isContainer() ? reads.tree : null))

  return {
    answered,
    beside,
    chain,
    contents,
    failed,
    grown,
    lastRoot,
    load,
    loading,
    placed,
    scope,
    setScope,
    space,
  }
}
