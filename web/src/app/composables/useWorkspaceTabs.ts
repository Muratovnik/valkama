import { computed, ref, shallowReactive, shallowRef, watch } from 'vue'
import type { Ref } from 'vue'

import type { TranscriptLink } from '@/app/composables/useTranscriptLinks.ts'
import { linkIdentity, linkLabel } from '@/app/composables/useTranscriptPanes.ts'

import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import { resolvePlanningRouteSelection } from '@/shared/api/platformPlanningRefs.ts'
import { sameScope } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'

type Content =
  | { kind: 'module'; manifest: ModuleManifest }
  | { kind: 'card'; reference: string }
  | {
      kind: 'conversation'
      openings: number
      space: string
      target: TranscriptTarget
      title: string
    }
  | { kind: 'link'; link: TranscriptLink; openings: number }
type Entry = { key: string; route: PlatformRoute } & Content
type Card = { readonly dirty: boolean; readonly selectedId: string | null; close: () => void }

function identifies(tab: Entry, route: PlatformRoute) {
  if (!sameScope(tab.route.scope, route.scope)) return false
  return tab.kind === 'card'
    ? tab.route.entity?.kind === 'work-item' &&
        route.entity?.kind === 'work-item' &&
        tab.route.entity.resource_id === route.entity.resource_id
    : tab.kind === 'module' &&
        route.entity?.kind !== 'work-item' &&
        tab.route.module_id === route.module_id
}

/**
 * The address names the last routed surface. Private conversations and document paths
 * stay in memory. Stable keys keep editors and scroll owners mounted across both panes.
 */
export function useWorkspaceTabs({
  route,
  manifest,
  ready,
  onLocalSelection,
  write,
  translate,
}: {
  manifest: Readonly<Ref<ModuleManifest | undefined>>
  ready: Readonly<Ref<boolean>>
  route: Ref<PlatformRoute>
  onLocalSelection?: () => void
  translate: (manifest: ModuleManifest) => string
  write: (route: PlatformRoute, mode?: 'push' | 'replace') => void
}) {
  const entries = shallowRef<Entry[]>([])
  const cards = shallowReactive(new Map<string, Card>())
  const active = ref('')
  const side = ref<string | null>(null)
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

  function label(row: Entry) {
    if (row.kind === 'card') {
      const project = row.route.scope.kind === 'space' && row.route.scope.project_ref
      return project ? [row.reference, project.project_id].join(' · ') : row.reference
    }
    if (row.kind === 'conversation') {
      // A retained conversation can outlive its row in the live directory.
      // Compare all open readers, including names no longer in that directory.
      const duplicate = entries.value.filter(
        (other) => other.kind === 'conversation' && other.title === row.title,
      )
      if (duplicate.length < 2) return row.title
      const sameSpace = duplicate.some(
        (other) => other !== row && other.kind === 'conversation' && other.space === row.space,
      )
      const qualifier = sameSpace || !row.space ? `#${row.key}` : row.space
      return [qualifier, row.title].join(' · ')
    }
    if (row.kind === 'link') return linkLabel(row.link)
    const { scope } = row.route
    if (scope.kind === 'global') return translate(row.manifest)
    return [
      row.route.module_id === 'planning' ? null : translate(row.manifest),
      scope.space_ref.space_key,
      scope.project_ref?.project_id,
    ]
      .filter(Boolean)
      .join(' · ')
  }

  function icon(row: Entry) {
    if (row.kind === 'module') return row.manifest.icon_key
    if (row.kind === 'conversation') return 'message-square'
    if (row.kind === 'card') return 'card'
    return row.link.kind === 'document' ? 'document' : 'link'
  }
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
    const labels = entries.value.map((row) => label(row))
    return entries.value.map((row, index) => {
      const title = labels[index] ?? label(row)
      const duplicate = labels.indexOf(title) !== labels.lastIndexOf(title)
      const board =
        row.kind === 'module' &&
        row.route.module_id === 'planning' &&
        row.route.scope.kind === 'space'
      return {
        ...row,
        label: duplicate ? `#${row.key} · ${title}` : title,
        typeName: board ? translate(row.manifest) : '',
        icon: icon(row),
        boardKey: boardKey(row),
        dirty: cards.get(row.key)?.dirty ?? false,
      }
    })
  })

  function append(content: Content, address = route.value) {
    const row = shallowReactive({ ...content, key: String(++serial), route: address })
    entries.value = [...entries.value, row]
    return row
  }

  // A direct link can add a board the reader has never visited. Return to the
  // last tab they actually used, even when it is on the other side of that board.
  const recent = new Set<string>()
  function show(key: string) {
    const row = find(key)
    if (row?.kind === 'conversation') row.openings += 1
    recent.delete(key)
    recent.add(key)
    if (side.value === key) side.value = active.value
    active.value = key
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
        )
      row.route = next
      if (row.kind === 'module') row.manifest = owner
      show(row.key)
    },
    { immediate: true },
  )

  function selectLocal(key: string) {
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

  function split(key: string) {
    if (key !== active.value && find(key)) side.value = key
  }

  function openConversation(target: TranscriptTarget, title: string, space = '') {
    const row =
      entries.value.find(
        (entry) =>
          entry.kind === 'conversation' &&
          entry.target.session_id === target.session_id &&
          entry.target.agent_id === target.agent_id &&
          entry.target.via === target.via &&
          (!entry.target.client || !target.client || entry.target.client === target.client),
      ) ?? append({ kind: 'conversation', target, title, space, openings: 0 })
    if (row.kind === 'conversation') {
      row.title = title
      row.space = space
    }
    selectLocal(row.key)
  }

  function navigateLink(key: string, link: TranscriptLink) {
    const row = find(key)
    if (row?.kind === 'link') row.link = link
  }

  function openLink(link: TranscriptLink) {
    if (link.kind === 'item') {
      write(planningTargetRoute({ ...link.item, writable: true }))
      return
    }
    const row =
      entries.value.find(
        (entry) => entry.kind === 'link' && linkIdentity(entry.link) === linkIdentity(link),
      ) ?? append({ kind: 'link', link, openings: 0 })
    if (row.kind !== 'link') return
    row.openings += 1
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

  function remove(key: string) {
    const row = find(key)
    if (!row) return
    recent.delete(key)
    entries.value = entries.value.filter((tab) => tab !== row)
    if (side.value === key) side.value = null
    if (active.value !== key) return
    const previous = [...recent].at(-1)
    const next =
      (side.value && find(side.value)) || (previous && find(previous)) || entries.value[0]
    side.value = null
    if (next) {
      show(next.key)
      if (next.kind === 'module' || next.kind === 'card') write(next.route)
    } else {
      active.value = ''
      const { module_id, scope, state } = row.route
      write({ module_id, scope, state }, 'replace')
    }
  }

  function close(key: string) {
    const view = cards.get(key)
    if (!view?.dirty) {
      remove(key)
      return
    }
    // A hidden editor cannot answer the discard question.
    select(key)
    view.close()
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
    activeSession,
    selectedSpace,
    card,
    close,
    compact,
    current,
    navigateLink,
    openConversation,
    openLink,
    registerCard,
    remove,
    resume,
    select,
    side,
    split,
    tabs,
    updateState,
  }
}
