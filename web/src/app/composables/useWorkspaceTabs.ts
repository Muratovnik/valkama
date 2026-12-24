import { computed, shallowReactive, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import { tabOpening } from '@/app/composables/tabOpening.ts'
import { useKeptTabs } from '@/app/composables/useKeptTabs.ts'
import { useRecentlyOpened } from '@/app/composables/useRecentlyOpened.ts'
import type { TranscriptLink } from '@/app/composables/useTranscriptLinks.ts'
import { linkIdentity } from '@/app/composables/useTranscriptLinks.ts'
import type { WorkspaceHistory } from '@/app/composables/useWorkspaceHistory.ts'
import {
  asks,
  boardKey,
  cardBeside,
  identifies,
  itemOf,
  reads,
  reordered,
  sessionOf,
  turnTo,
  workspaceTabs,
} from '@/app/composables/workspaceEntry.ts'
import type { Content, Entry } from '@/app/composables/workspaceEntry.ts'
import { useWorkspaceGroups } from '@/app/composables/workspaceGroups.ts'
import type { GroupAction } from '@/app/composables/workspaceGroups.ts'

import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import { sameScope } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { knownSession } from '@/shared/lib/sessionNames.ts'
import type { TranscriptSelection } from '@/shared/lib/sessionReading.ts'
import type { SpaceName } from '@/shared/lib/spaceNames.ts'

type Card = {
  readonly dirty: boolean
  readonly selectedId: string | null
  readonly suspendedDialog?: boolean
  close: () => void
}

/**
 * The address names the last routed surface. Private conversations and document paths stay out
 * of it: a step of the history names their tab by its key alone, and what each one reads is kept
 * with the list of tabs in this window's storage. Stable keys keep editors and scroll owners
 * mounted across groups.
 */
export function useWorkspaceTabs({
  spaces,
  route,
  manifest,
  manifests = () => [],
  moduleDirty = () => false,
  moduleHoldsDialog,
  ready,
  history,
  write,
  translate,
}: {
  manifest: Readonly<Ref<ModuleManifest | undefined>>
  ready: Readonly<Ref<boolean>>
  route: Ref<PlatformRoute>
  history?: WorkspaceHistory
  /** Every section the server lists. The kept tabs are read back once there are any. */
  manifests?: () => readonly ModuleManifest[]
  /** Something written in a section is not sent; closing its tab loses none of it. */
  moduleDirty?: (route: PlatformRoute) => boolean
  moduleHoldsDialog?: (key: string) => boolean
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
  useRecentlyOpened(current)
  const addressedItem = computed(() => itemOf(route.value))
  const activeSession = computed(() => sessionOf(current.value))
  const selectedSpace = computed(() => {
    const tab = current.value
    if (tab?.kind !== 'module' && tab?.kind !== 'card') return null
    const { module_id, scope } = tab.route
    return module_id === 'planning' && scope.kind === 'space' ? scope.space_ref : null
  })
  const card = computed(() => cards.get(active.value))
  const kept = useKeptTabs(entries, workspace, manifests)
  const { markOf } = kept
  const opening = tabOpening(write)
  const tabs = computed(() =>
    workspaceTabs(entries.value, translate, spaces?.()).map((tab) => ({
      ...tab,
      asleep: kept.asleep.has(tab.key),
      dirty: tab.kind === 'module' ? moduleDirty(tab.route) : (cards.get(tab.key)?.dirty ?? false),
    })),
  )

  function append(content: Content, address = route.value, after?: string) {
    const row = shallowReactive({ ...content, key: kept.nextKey(), route: address })
    const index = entries.value.findIndex((tab) => tab.key === after)
    const updated = entries.value.slice()
    updated.splice(index < 0 ? updated.length : index + 1, 0, row)
    entries.value = updated
    workspace.insert(row.key, after)
    return row
  }

  function reorder(key: string, index: number) {
    entries.value = reordered(entries.value, key, index)
  }
  const openCard = (source: string) =>
    cardBeside(tabs.value, source, { active: active.value, visible: visibleKeys.value })

  function show(key: string, from?: string) {
    const row = find(key)
    if (row?.kind === 'conversation') row.openings += 1
    if (row?.kind === 'card' && from && key === active.value) row.openings = (row.openings ?? 0) + 1
    workspace.show(key)
  }

  /** A tab chosen without the address is a step of the history all the same. */
  function showHere(key: string, from?: string) {
    show(key, from)
    history?.step(markOf(key))
  }

  function showRelated(key: string, origin: string, reader = false) {
    const source = containing(origin)
    if (origin === key || source?.selected !== origin) {
      showHere(key)
      return
    }
    const paired = groups.value.find(({ id, selected }) => {
      if (!selected) return false
      if (asks(find(origin))) return id !== source.id
      if (reader) return selected === boardKeyFor(origin)
      return boardKeyFor(selected) === origin
    })
    const beside = workspace.placeRelated(key, origin, paired, reader)
    if (reader && beside && !compact.value) {
      const card = find(origin)
      if (card && active.value !== origin) returnTo(card)
      else history?.step(markOf(active.value))
      return
    }
    showHere(key)
  }

  function boardKeyFor(key: string) {
    const row = find(key)
    return row && boardKey(row, entries.value)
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
    if (here && here.route === route.value) showHere(here.key, source)
    else opening.navigate({ after: source, address })
  }

  /** A view read card by card stays in one tab, and its end leads back to that view. */
  const turnCard = (key: string, address?: PlatformRoute) =>
    address ? opening.navigate({ address, into: key }) : remove(key, boardKeyFor(key))

  // Only an accepted navigation can select a routed tab. Back and Forward take
  // the same path as a press and can reopen a tab which has since been closed.
  let followed: PlatformRoute | undefined
  watch(
    [route, ready, () => history?.returns.value],
    ([next, usable]) => {
      const owner = manifest.value
      if (!usable || !owner) return
      kept.take()
      const returned = kept.tabOf(history?.reached())
      // The module list can be read again under an open conversation without any move.
      if (!returned && next === followed && active.value) return
      followed = next
      if (returned?.kind === 'conversation' || returned?.kind === 'link') {
        const under = entries.value.find((entry) => identifies(entry, next))
        if (under) under.route = next
        opening.drop()
        show(returned.key)
        history?.note(markOf(returned.key))
        return
      }
      const item = addressedItem.value
      const intent = opening.take(next)
      // An item address can be the first navigation. Its board supplies live
      // data and queue actions even before the operator brings it to the front.
      if (item && next.module_id === 'planning' && next.scope.kind === 'space') {
        const board = { ...next, entity: undefined }
        if (!entries.value.some((entry) => identifies(entry, board)))
          append({ kind: 'module', manifest: owner }, board)
      }
      // Back and Forward walk the cards a tab went through in that tab, unless a draft is there.
      const kin = returned && !cards.get(returned.key)?.dirty ? returned.key : undefined
      const row =
        entries.value.find((entry) => identifies(entry, next)) ??
        turnTo(find(intent?.into ?? kin ?? ''), next, item?.reference) ??
        append(
          item ? { kind: 'card', reference: item.reference } : { kind: 'module', manifest: owner },
          next,
          intent?.after,
        )
      row.route = next
      if (row.kind === 'module') row.manifest = owner
      if (intent?.move?.key === row.key) workspace.move(intent.move)
      show(row.key, intent?.after)
      history?.note(markOf(row.key))
    },
    { immediate: true },
  )

  function selectLocal(key: string) {
    opening.drop()
    showHere(key)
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
    opening.drop()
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
      opening.navigate({ address: row.route, move: action })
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
    kept.take()
    // The reader names its tab as soon as it is drawn (`nameConversation`).
    const fallback = knownSession(target.session_id)?.title ?? ''
    const row =
      entries.value.find((entry) => reads(entry, target)) ??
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
      opening.drop()
      showRelated(row.key, source)
    } else selectLocal(row.key)
  }

  function followReader(address: PlatformRoute) {
    const key = workspace.byId(activeGroup.value)?.selected
    if (address.entity?.kind === 'work-item' && key && find(key)?.kind === 'link')
      opening.navigate({ address, after: key })
    else write(address)
  }

  /** A plain word for a conversation nothing names never takes the place of a name its opener gave. */
  function nameConversation(key: string, name: string, known: boolean) {
    const row = find(key)
    if (row?.kind === 'conversation' && (known || !row.title)) row.title = name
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
    opening.drop()
    if (origin) showRelated(key, origin.key, origin.kind === 'card' || asks(origin))
    else showHere(key)
  }

  /** The rail returns to a place as it was left. A new address with explicit
   * state (a search, graph or event link) always wins over a remembered view. */
  function resume(next: PlatformRoute, onNew?: (route: PlatformRoute) => PlatformRoute) {
    const existing = entries.value.find((entry) => identifies(entry, next))
    if (existing && ready.value) select(existing.key)
    else write(onNew ? onNew(next) : next)
  }

  /** A report shows another scope in place. Each space's board is a tab of its own. */
  function rescope(next: PlatformRoute, onNew: (route: PlatformRoute) => PlatformRoute) {
    if (next.module_id === 'planning') resume(next, onNew)
    else write(next)
  }

  function returnTo(next: Entry) {
    show(next.key)
    if (needsAddress(next)) write(next.route)
    else history?.step(markOf(next.key))
  }

  function remove(key: string, to?: string) {
    const row = find(key)
    if (!row) return
    const wasActive = active.value === key
    const nextKey = [to, workspace.remove(key)].find(Boolean)
    entries.value = entries.value.filter((tab) => tab !== row)
    kept.left(row)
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
    // Return to an open dialog before asking about the editor underneath it.
    if (held || view?.dirty) select(key)
    else remove(key)
    if (!held && view?.dirty) view.close()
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
    entries,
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
    rescope,
    resume,
    returns: computed(() => history?.returns.value ?? 0),
    select,
    tabs,
    turnCard,
    updateState,
  }
}
