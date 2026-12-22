import { computed, shallowReactive, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import type { TranscriptLink } from '@/app/composables/useTranscriptLinks.ts'
import { linkIdentity } from '@/app/composables/useTranscriptPanes.ts'
import { boardKey, identifies, workspaceTabs } from '@/app/composables/workspaceEntry.ts'
import type { Content, Entry } from '@/app/composables/workspaceEntry.ts'
import { useWorkspaceGroups } from '@/app/composables/workspaceGroups.ts'
import type { GroupAction } from '@/app/composables/workspaceGroups.ts'

import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import { resolvePlanningRouteSelection } from '@/shared/api/platformPlanningRefs.ts'
import { sameScope, serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { sessionStart } from '@/shared/lib/actor.ts'
import type { TranscriptSelection } from '@/shared/lib/sessionReading.ts'
import type { SpaceName } from '@/shared/lib/spaceNames.ts'

type Card = {
  readonly dirty: boolean
  readonly selectedId: string | null
  readonly suspendedDialog?: boolean
  close: () => void
}

/**
 * The address names the last routed surface. Private conversations and document paths
 * stay in memory. Stable keys keep editors and scroll owners mounted across groups.
 */
export function useWorkspaceTabs({
  spaces,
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
  spaces?: () => readonly SpaceName[]
  translate: (manifest: ModuleManifest, board?: boolean) => string
  write: (route: PlatformRoute, mode?: 'push' | 'replace', onRefused?: () => void) => void
}) {
  const entries = shallowRef<Entry[]>([])
  const cards = shallowReactive(new Map<string, Card>())
  const workspace = useWorkspaceGroups()
  const { active, activeGroup, compact, containing, groups, layout, visibleKeys } = workspace
  const find = (key: string) => entries.value.find((row) => row.key === key)
  const current = computed(() => find(active.value))
  const addressedItem = computed(() => {
    const { entity, module_id, scope } = route.value
    const space = module_id === 'planning' && scope.kind === 'space' ? scope.space_ref : undefined
    const result = resolvePlanningRouteSelection(entity, space)
    return result.status === 'ready' ? (result.work_item_ref ?? null) : null
  })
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

  const tabs = computed(() =>
    workspaceTabs(entries.value, translate, (key) => cards.get(key)?.dirty ?? false, spaces?.()),
  )

  function append(content: Content, address = route.value, after?: string) {
    const row = shallowReactive({ ...content, key: String(++serial), route: address })
    const index = entries.value.findIndex((tab) => tab.key === after)
    const updated = entries.value.slice()
    updated.splice(index < 0 ? updated.length : index + 1, 0, row)
    entries.value = updated
    workspace.insert(row.key, after)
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
    const matches = tabs.value.filter(
      (tab) => tab.boardKey === source && visibleKeys.value.includes(tab.key),
    )
    const row = matches.find((tab) => tab.key === active.value) ?? matches[0]
    return row?.kind === 'card' && visibleKeys.value.includes(source) ? row.reference : undefined
  }

  function show(key: string, from?: string) {
    const row = find(key)
    if (row?.kind === 'conversation') row.openings += 1
    if (row?.kind === 'card' && from && key === active.value) row.openings = (row.openings ?? 0) + 1
    workspace.show(key)
  }

  function showRelated(key: string, origin: string, reader = false) {
    const source = containing(origin)
    if (origin === key || source?.selected !== origin) {
      show(key)
      return
    }
    const paired = groups.value.find(({ selected }) => {
      if (!selected) return false
      if (reader) return selected === boardKeyFor(origin)
      return boardKeyFor(selected) === origin
    })
    const beside = workspace.placeRelated(key, origin, paired, reader)
    if (reader && beside && !compact.value) {
      const card = find(origin)
      if (card && active.value !== origin) returnTo(card)
      return
    }
    show(key)
  }

  function boardKeyFor(key: string) {
    const row = find(key)
    return row && boardKey(row, entries.value)
  }

  // Keep the intent separate from the route. A refused navigation must not
  // insert a tab or move a pane, and history must not replay a drag or click.
  type Opening = {
    address: PlatformRoute
    after?: string
    move?: Extract<GroupAction, { kind: 'move' }>
  }
  let opening: Opening | undefined
  function navigate(intent: Opening) {
    opening = intent
    write(intent.address, 'push', () => {
      if (opening === intent) opening = undefined
    })
  }
  // The router can publish the parsed URL before the original write resolves.
  // Match by canonical address and consume the move only once.
  function takeOpening(next: PlatformRoute) {
    const intent = opening
    opening = undefined
    return intent && serializePlatformRoute(intent.address) === serializePlatformRoute(next)
      ? intent
      : undefined
  }

  function openFromWorkspace(source: string, address: PlatformRoute) {
    const owner = find(source)
    if (
      (owner?.kind !== 'module' && owner?.kind !== 'card') ||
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
      show(here.key, source)
      return
    }
    navigate({ after: source, address })
  }

  // Only an accepted navigation can select a routed tab. Back and Forward take
  // the same path as a press and can reopen a tab which has since been closed.
  watch(
    [route, ready],
    ([next, usable]) => {
      const owner = manifest.value
      if (!usable || !owner) return
      const item = addressedItem.value
      const intent = takeOpening(next)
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
          intent?.after,
        )
      row.route = next
      if (row.kind === 'module') row.manifest = owner
      if (intent?.move?.key === row.key) workspace.move(intent.move)
      show(row.key, intent?.after)
    },
    { immediate: true },
  )

  function selectLocal(key: string) {
    opening = undefined
    onLocalSelection?.()
    show(key)
  }

  function needsAddress(row: Entry) {
    return row.kind !== 'conversation' && row.kind !== 'link' && row.route !== route.value
  }

  // Folding a split is not another opening of the reader. A routed pane
  // becomes active only once its address is accepted, as with a tab press.
  function keepFocusedTab(key: string | undefined) {
    const row = key ? find(key) : undefined
    if (!row || active.value === row.key || containing(row.key)?.selected !== row.key)
      return undefined
    if (needsAddress(row)) return row.route
    workspace.show(row.key)
    return undefined
  }

  function select(key: string) {
    const row = find(key)
    if (!row) return
    if (active.value === key) {
      workspace.show(key)
      return
    }
    opening = undefined
    if (needsAddress(row)) write(row.route)
    else selectLocal(key)
  }

  function groupAction(action: GroupAction) {
    if (action.kind !== 'move') {
      workspace.arrange(action)
      return
    }
    const row = find(action.key)
    const target = workspace.byId(action.group)
    if (!row || !target) return
    if (!action.edge && target.keys.includes(row.key)) {
      workspace.move(action)
      return
    }
    if (row.key !== active.value && needsAddress(row)) {
      navigate({ address: row.route, move: action })
      return
    }
    workspace.move(action)
    select(row.key)
  }

  function openTranscript(target: TranscriptSelection, source?: string) {
    const origin = source ? find(source) : undefined
    const scope = origin?.route.scope
    openConversation(
      target,
      target.sessionTitle,
      scope?.kind === 'space' ? scope.space_ref.space_key : '',
      origin?.kind === 'card' ? origin.key : undefined,
    )
  }

  function openConversation(
    target: TranscriptSelection,
    title?: string,
    space = '',
    source?: string,
  ) {
    const label = target.sessionLabel ?? sessionStart(target.session_id)
    const fallback = [target.client, label, target.agent_id].filter(Boolean).join(' · ')
    const row =
      entries.value.find(
        (entry) =>
          entry.kind === 'conversation' &&
          entry.target.session_id === target.session_id &&
          entry.target.agent_id === target.agent_id &&
          entry.target.via === target.via &&
          (!entry.target.client || !target.client || entry.target.client === target.client),
      ) ??
      append(
        { kind: 'conversation', target, title: title ?? fallback, space, openings: 0 },
        route.value,
        source,
      )
    // An ID-only link must not erase the name or space supplied by the live directory.
    if (row.kind === 'conversation') {
      // Reusing the tab for an explicit link returns to its root. Selecting a tab leaves its path alone.
      row.target = { ...row.target, ...target }
      if (title) row.title = title
      if (space && !source) row.space = space
    }
    if (source) {
      opening = undefined
      onLocalSelection?.()
      showRelated(row.key, source)
    } else selectLocal(row.key)
  }

  function followReader(address: PlatformRoute) {
    const key = workspace.byId(activeGroup.value)?.selected
    if (address.entity?.kind === 'work-item' && key && find(key)?.kind === 'link')
      navigate({ address, after: key })
    else write(address)
  }

  function nameConversation(key: string, name: string) {
    const row = find(key)
    if (row?.kind === 'conversation') row.title = name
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
    openReader(row.key, source)
  }

  function openReader(key: string, source?: string) {
    const origin = source ? find(source) : current.value
    if (!source && (origin?.kind !== 'card' || containing(origin.key)?.id !== activeGroup.value)) {
      selectLocal(key)
      return
    }
    opening = undefined
    onLocalSelection?.()
    if (origin) showRelated(key, origin.key, origin.kind === 'card')
    else show(key)
  }

  /** The rail returns to a place as it was left. A new address with explicit
   * state (a search, graph or event link) always wins over a remembered view. */
  function resume(next: PlatformRoute, onNew?: (route: PlatformRoute) => PlatformRoute) {
    const existing = entries.value.find((entry) => identifies(entry, next))
    if (existing && ready.value) select(existing.key)
    else write(onNew ? onNew(next) : next)
  }

  function returnTo(next: Entry) {
    show(next.key)
    if (needsAddress(next)) write(next.route)
    else onLocalSelection?.()
  }

  function remove(key: string) {
    const row = find(key)
    if (!row) return
    const wasActive = active.value === key
    const nextKey = workspace.remove(key)
    entries.value = entries.value.filter((tab) => tab !== row)
    if (!wasActive) return
    const next = nextKey && find(nextKey)
    if (next) returnTo(next)
    else {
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
    activeGroup,
    addressedItem,
    layout,
    visibleKeys,
    groupAction,
    keepFocusedTab,
    activeSession,
    selectedSpace,
    card,
    close,
    compact,
    current,
    followReader,
    nameConversation,
    navigateLink,
    openCard,
    openConversation,
    openTranscript,
    openFromWorkspace,
    openLink,
    registerCard,
    remove,
    reorder,
    resume,
    select,
    tabs,
    updateState,
  }
}
