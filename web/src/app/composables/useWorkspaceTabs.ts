import { computed, ref, shallowReactive, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import type { TranscriptLink } from '@/app/composables/useTranscriptLinks.ts'
import { linkIdentity } from '@/app/composables/useTranscriptPanes.ts'
import { identifies, workspaceIcon, workspaceLabel } from '@/app/composables/workspaceEntry.ts'
import type { Content, Entry } from '@/app/composables/workspaceEntry.ts'

import { viewOf } from '@/pages/planning/composables/usePlanningChainScope.ts'

import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import { resolvePlanningRouteSelection } from '@/shared/api/platformPlanningRefs.ts'
import { sameScope } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { sessionStart } from '@/shared/lib/actor.ts'
import type { TranscriptSelection } from '@/shared/lib/sessionReading.ts'

type Card = {
  readonly dirty: boolean
  readonly selectedId: string | null
  readonly suspendedDialog?: boolean
  close: () => void
}

/**
 * The address names the last routed surface. Private conversations and document paths
 * stay in memory. Stable keys keep editors and scroll owners mounted across both panes.
 */
export function useWorkspaceTabs({
  route,
  manifest,
  moduleHoldsDialog,
  ready,
  onLocalSelection,
  write,
  translate,
}: {
  manifest: Readonly<Ref<ModuleManifest | undefined>>
  ready: Readonly<Ref<boolean>>
  route: Ref<PlatformRoute>
  moduleHoldsDialog?: (key: string) => boolean
  onLocalSelection?: () => void
  translate: (manifest: ModuleManifest) => string
  write: (route: PlatformRoute, mode?: 'push' | 'replace') => void
}) {
  const entries = shallowRef<Entry[]>([])
  const cards = shallowReactive(new Map<string, Card>())
  const active = ref('')
  const side = ref<string | null>(null)
  // Selection follows the address and the keyboard. Placement belongs to the reader.
  const activeOnRight = ref(false)
  const compact = ref(false)
  const find = (key: string) => entries.value.find((row) => row.key === key)
  const current = computed(() => find(active.value))
  const activeSession = computed(() =>
    current.value?.kind === 'conversation' ? current.value.target.session_id : null,
  )
  const selectedSpace = computed(() => {
    const tab = current.value
    if (tab?.kind !== 'module' && tab?.kind !== 'card') return null
    const { module_id, scope } = tab.route
    return module_id === 'planning' && scope.kind === 'space' ? scope.space_ref : null
  })
  const card = computed(() => cards.get(active.value))
  let serial = 0

  function boardKey(row: Entry) {
    return row.kind === 'card' && row.route.module_id === 'planning'
      ? entries.value.find(
          (other) =>
            other.kind === 'module' &&
            other.route.module_id === 'planning' &&
            sameScope(other.route.scope, row.route.scope),
        )?.key
      : undefined
  }
  const tabs = computed(() => {
    const labels = entries.value.map((row) => workspaceLabel(row, entries.value, translate))
    return entries.value.map((row, index) => {
      const title = labels[index] ?? workspaceLabel(row, entries.value, translate)
      const duplicate = labels.indexOf(title) !== labels.lastIndexOf(title)
      const board =
        row.kind === 'module' &&
        row.route.module_id === 'planning' &&
        row.route.scope.kind === 'space'
      return {
        ...row,
        label: duplicate ? `#${row.key} · ${title}` : title,
        typeName: board ? translate(row.manifest) : '',
        icon: workspaceIcon(row),
        boardKey: boardKey(row),
        cardKey: row.kind === 'card' ? row.key : undefined,
        linkKey: row.kind === 'link' ? row.key : undefined,
        dirty: cards.get(row.key)?.dirty ?? false,
      }
    })
  })

  function append(content: Content, address = route.value, after?: string) {
    const row = shallowReactive({ ...content, key: String(++serial), route: address })
    const index = entries.value.findIndex((tab) => tab.key === after)
    const updated = entries.value.slice()
    updated.splice(index < 0 ? updated.length : index + 1, 0, row)
    entries.value = updated
    return row
  }

  function reorder(key: string, index: number) {
    const order = entries.value.slice()
    const from = order.findIndex((tab) => tab.key === key)
    if (from < 0 || from === index || index < 0 || index >= order.length) return
    const [row] = order.splice(from, 1)
    if (row) order.splice(index, 0, row)
    entries.value = order
  }

  function openCard(source: string) {
    const visible = source === active.value || source === side.value
    const peer = source === active.value ? side.value : active.value
    const row =
      visible && !compact.value && side.value
        ? tabs.value.find((tab) => tab.key === peer)
        : undefined
    return row?.kind === 'card' && row.boardKey === source ? row.reference : undefined
  }

  // A direct link can add a board the reader has never visited. Return to the
  // last tab they actually used, even when it is on the other side of that board.
  const recent = new Set<string>()
  function show(key: string) {
    const row = find(key)
    if (row?.kind === 'conversation') row.openings += 1
    recent.delete(key)
    recent.add(key)
    if (side.value === key) {
      side.value = active.value
      activeOnRight.value = !activeOnRight.value
    }
    active.value = key
  }

  // If a reader has already paired the source with unrelated work, follow the
  // link in the source pane. On close, restore that place while the pair lasts.
  const displaced = new Map<string, { origin: string; peer: string }>()
  function showRelated(key: string, origin: string) {
    if (origin === key || (origin !== active.value && origin !== side.value)) {
      show(key)
      return
    }
    const peer = origin === active.value ? side.value : active.value
    const right = origin === active.value ? activeOnRight.value : !activeOnRight.value
    const beside = peer && find(peer)
    const replaceSource =
      beside && peer !== key && !(beside.kind === 'card' && boardKey(beside) === origin)
    show(key)
    if (replaceSource && peer) {
      displaced.set(key, { origin, peer })
      side.value = peer
      activeOnRight.value = right
    } else {
      displaced.delete(key)
      side.value = origin
      activeOnRight.value = !right
    }
  }

  // Keep the intent separate from the route. A refused navigation must not
  // insert a tab or move a pane, and history must not replay a drag or click.
  let opening: { address: PlatformRoute; source: string } | undefined
  function openFromBoard(source: string, address: PlatformRoute) {
    const owner = find(source)
    if (
      owner?.kind !== 'module' ||
      owner.route.module_id !== 'planning' ||
      address.module_id !== 'planning' ||
      address.entity?.kind !== 'work-item' ||
      !sameScope(owner.route.scope, address.scope)
    ) {
      write(address)
      return
    }
    const here = entries.value.find((row) => identifies(row, address))
    if (here && here.route === route.value) {
      onLocalSelection?.()
      showRelated(here.key, source)
      return
    }
    opening = { source, address }
    write(address)
  }

  // Only an accepted navigation can select a routed tab. Back and Forward take
  // the same path as a press and can reopen a tab which has since been closed.
  watch(
    [route, ready],
    ([next, usable]) => {
      const owner = manifest.value
      if (!usable || !owner) return
      const result = resolvePlanningRouteSelection(
        next.entity,
        next.module_id === 'planning' && next.scope.kind === 'space'
          ? next.scope.space_ref
          : undefined,
      )
      const item = result.status === 'ready' ? result.work_item_ref : null
      const source =
        item &&
        opening &&
        next.module_id === opening.address.module_id &&
        next.entity?.kind === 'work-item' &&
        opening.address.entity?.kind === 'work-item' &&
        next.entity.resource_id === opening.address.entity.resource_id &&
        sameScope(next.scope, opening.address.scope)
          ? opening.source
          : undefined
      opening = undefined
      // An item address can be the first navigation. Its board supplies live
      // data and queue actions even before the operator brings it to the front.
      if (item && next.module_id === 'planning' && next.scope.kind === 'space') {
        const board = { ...next, entity: undefined }
        if (!entries.value.some((entry) => identifies(entry, board)))
          append({ kind: 'module', manifest: owner }, board)
      }
      const row =
        entries.value.find((entry) => identifies(entry, next)) ??
        append(
          item ? { kind: 'card', reference: item.reference } : { kind: 'module', manifest: owner },
          next,
          source,
        )
      row.route = next
      if (row.kind === 'module') row.manifest = owner
      if (source && (side.value || viewOf(next.state) === 'kanban')) showRelated(row.key, source)
      else show(row.key)
    },
    { immediate: true },
  )

  function selectLocal(key: string) {
    opening = undefined
    onLocalSelection?.()
    show(key)
  }

  function select(key: string) {
    const row = find(key)
    if (!row || active.value === key) return
    if (row.kind === 'conversation' || row.kind === 'link' || row.route === route.value)
      selectLocal(key)
    else write(row.route)
  }

  function join(key?: string) {
    if (key && key !== active.value) select(key)
    side.value = null
    activeOnRight.value = false
    displaced.clear()
  }

  function swap() {
    if (side.value) activeOnRight.value = !activeOnRight.value
  }

  function split(key: string, edge: 'left' | 'right' = 'right') {
    if (!find(key)) return
    const chosen = key === active.value
    const neighbor = chosen
      ? (side.value ??
        [...recent].reverse().find((other) => other !== key) ??
        entries.value.find((other) => other.key !== key)?.key)
      : key
    if (!neighbor) return
    side.value = neighbor
    activeOnRight.value = chosen ? edge === 'right' : edge === 'left'
    displaced.clear()
  }

  function openTranscript(target: TranscriptSelection, source?: string) {
    const origin = source ? find(source) : undefined
    const scope = origin?.route.scope
    const label = target.sessionLabel ?? sessionStart(target.session_id)
    const title = [target.client, label, target.agent_id].filter(Boolean).join(' · ')
    openConversation(
      target,
      title,
      scope?.kind === 'space' ? scope.space_ref.space_key : '',
      origin?.kind === 'card' ? origin.key : undefined,
    )
  }

  function openConversation(target: TranscriptTarget, title: string, space = '', source?: string) {
    const row =
      entries.value.find(
        (entry) =>
          entry.kind === 'conversation' &&
          entry.target.session_id === target.session_id &&
          entry.target.agent_id === target.agent_id &&
          entry.target.via === target.via &&
          (!entry.target.client || !target.client || entry.target.client === target.client),
      ) ?? append({ kind: 'conversation', target, title, space, openings: 0 }, route.value, source)
    if (row.kind === 'conversation' && !source) {
      row.title = title
      row.space = space
    }
    if (source) {
      opening = undefined
      onLocalSelection?.()
      showRelated(row.key, source)
    } else selectLocal(row.key)
  }

  function navigateLink(key: string, link: TranscriptLink) {
    const row = find(key)
    if (row?.kind === 'link') row.link = link
  }

  function openLink(link: TranscriptLink, source?: string) {
    if (link.kind === 'item') {
      const next = planningTargetRoute({ ...link.item, writable: true })
      const existing = entries.value.find((entry) => identifies(entry, next))
      if (existing) select(existing.key)
      else write(next)
      return
    }
    const row =
      entries.value.find(
        (entry) => entry.kind === 'link' && linkIdentity(entry.link) === linkIdentity(link),
      ) ?? append({ kind: 'link', link, openings: 0 }, route.value, source)
    if (row.kind !== 'link') return
    row.openings += 1
    if (source) {
      onLocalSelection?.()
      showRelated(row.key, source)
      return
    }
    // Keep an editor and the document it cites within reach of each other.
    // On a narrow window select the document, retaining the editor for a wider one.
    if (current.value?.kind === 'card' && (!side.value || side.value === row.key)) {
      split(row.key)
      if (!compact.value) return
    }
    selectLocal(row.key)
  }

  /** The rail returns to a place as it was left. A new address with explicit
   * state (a search, graph or event link) always wins over a remembered view. */
  function resume(next: PlatformRoute) {
    const existing = entries.value.find((entry) => identifies(entry, next))
    if (existing && ready.value) select(existing.key)
    else write(next)
  }

  function returnTo(next: Entry) {
    show(next.key)
    if ((next.kind === 'module' || next.kind === 'card') && next.route !== route.value)
      write(next.route)
    else onLocalSelection?.()
  }

  function remove(key: string) {
    const row = find(key)
    if (!row) return
    const prior = displaced.get(key)
    const peer = active.value === key ? side.value : active.value
    const restore = prior && prior.peer === peer ? find(prior.origin) : undefined
    displaced.delete(key)
    recent.delete(key)
    entries.value = entries.value.filter((tab) => tab !== row)
    if (side.value === key) {
      if (restore) side.value = restore.key
      else join()
    }
    if (active.value !== key) return
    const previous = [...recent].at(-1)
    const next =
      restore ||
      (side.value && find(side.value)) ||
      (previous && find(previous)) ||
      entries.value[0]
    if (!restore) join()
    if (next) returnTo(next)
    else {
      active.value = ''
      const { module_id, scope, state } = row.route
      write({ module_id, scope, state }, 'replace')
    }
  }

  function close(key: string) {
    const view = cards.get(key)
    const held = view?.suspendedDialog || moduleHoldsDialog?.(key)
    if (!held && !view?.dirty) {
      remove(key)
      return
    }
    // Return to an open dialog before asking about the editor underneath it.
    select(key)
    if (!held) view?.close()
  }

  function registerCard(key: string, value: Card | null) {
    if (value) cards.set(key, value)
    else cards.delete(key)
  }

  function updateState(
    key: string,
    state: PlatformRoute['state'],
    mode: 'push' | 'replace' = 'replace',
  ) {
    const row = find(key)
    if (!row || row.kind !== 'module') return
    const next = { ...row.route, state: state && Object.keys(state).length ? state : undefined }
    if (active.value === key) write(next, mode)
    else row.route = next
  }

  return {
    active,
    activeOnRight,
    activeSession,
    selectedSpace,
    card,
    close,
    compact,
    current,
    join,
    navigateLink,
    openCard,
    openConversation,
    openTranscript,
    openFromBoard,
    openLink,
    registerCard,
    remove,
    reorder,
    resume,
    select,
    side,
    split,
    swap,
    tabs,
    updateState,
  }
}
