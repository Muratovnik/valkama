import { linkLabel } from '@/app/composables/useTranscriptLinks.ts'
import type { TranscriptLink } from '@/app/composables/useTranscriptLinks.ts'
import { hidesScopes, requestsSection } from '@/app/moduleViews.ts'

import type { ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import { resolvePlanningRouteSelection } from '@/shared/api/platformPlanningRefs.ts'
import { sameScope } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { conversationLabels } from '@/shared/lib/actor.ts'
import { projectName, spaceKeyLabel } from '@/shared/lib/spaceNames.ts'
import type { SpaceName } from '@/shared/lib/spaceNames.ts'

type Space = Partial<SpaceName> & Pick<SpaceName, 'space_key' | 'data_scope_id'>

/** The project a scope is narrowed to, by its name in the list of spaces, or nothing. */
function narrowedTo(spaces: readonly Space[], { scope }: PlatformRoute) {
  return scope.kind === 'space' && scope.project_ref
    ? projectName(spaces, scope.space_ref, scope.project_ref.project_id)
    : undefined
}

export type Content =
  | { kind: 'module'; manifest: ModuleManifest }
  | { kind: 'card'; reference: string; openings?: number; title?: string }
  | {
      kind: 'conversation'
      openings: number
      space: string
      target: TranscriptTarget
      title: string
    }
  | { kind: 'link'; link: TranscriptLink; openings: number }
export type Entry = { key: string; route: PlatformRoute } & Content

/**
 * Each space's board is a tab of its own, since a reader works on several at once. Any other
 * section is one tab, whose scope changes inside it.
 */
export function identifies(tab: Entry, route: PlatformRoute) {
  const inScope = sameScope(tab.route.scope, route.scope)
  return tab.kind === 'card'
    ? inScope &&
        tab.route.entity?.kind === 'work-item' &&
        route.entity?.kind === 'work-item' &&
        tab.route.entity.resource_id === route.entity.resource_id
    : tab.kind === 'module' &&
        route.entity?.kind !== 'work-item' &&
        tab.route.module_id === route.module_id &&
        (inScope || route.module_id !== 'planning')
}

/** The conversation a tab reads, by its session, or null. */
export const sessionOf = (tab?: Entry) =>
  tab?.kind === 'conversation' ? tab.target.session_id : null

/** The task an address opens, or null. */
export function itemOf({ entity, module_id, scope }: PlatformRoute) {
  const space = module_id === 'planning' && scope.kind === 'space' ? scope.space_ref : undefined
  const result = resolvePlanningRouteSelection(entity, space)
  return result.status === 'ready' ? (result.work_item_ref ?? null) : null
}

/** The tabs with one moved to `index`; the same list for a move that leads nowhere. */
export function reordered(entries: Entry[], key: string, index: number) {
  const from = entries.findIndex((tab) => tab.key === key)
  if (from < 0 || from === index || index < 0 || index >= entries.length) return entries
  const order = entries.slice()
  const [row] = order.splice(from, 1)
  if (row) order.splice(index, 0, row)
  return order
}

/** The card on show beside its visible board, the active one first. */
export function cardBeside(
  tabs: readonly (Entry & { boardKey?: string })[],
  source: string,
  { active, visible }: { active: string; visible: readonly string[] },
) {
  const matches = tabs.filter((tab) => tab.boardKey === source && visible.includes(tab.key))
  const row = matches.find((tab) => tab.key === active) ?? matches[0]
  return row?.kind === 'card' && visible.includes(source) ? row.reference : undefined
}

/** A card's tab goes on to another card of its scope, and keeps its place in the strip. */
export function turnTo(tab: Entry | undefined, route: PlatformRoute, reference?: string) {
  if (tab?.kind !== 'card' || !reference || !sameScope(tab.route.scope, route.scope))
    return undefined
  tab.reference = reference
  tab.title = undefined
  return tab
}

/** A conversation's tab reads this one. A client is compared only where both name it. */
export function reads(tab: Entry, { session_id, agent_id, via, client }: TranscriptTarget) {
  return (
    tab.kind === 'conversation' &&
    tab.target.session_id === session_id &&
    tab.target.agent_id === agent_id &&
    tab.target.via === via &&
    (!tab.target.client || !client || tab.target.client === client)
  )
}

function workspaceLabel(
  row: Entry,
  entries: readonly Entry[],
  { spaces, conversation }: { spaces: readonly Space[]; conversation: (id: string) => string },
  translate: (manifest: ModuleManifest, board?: boolean) => string,
) {
  if (row.kind === 'card') {
    const { scope } = row.route
    const number =
      scope.kind === 'space'
        ? [spaceKeyLabel(spaces, scope.space_ref, row.reference), narrowedTo(spaces, row.route)]
        : [row.reference]
    return [...number, row.title].filter(Boolean).join(' · ')
  }
  if (row.kind === 'conversation') {
    // A retained conversation can outlive its row in the live directory.
    // Compare all open readers, including names no longer in that directory.
    const duplicate = entries.filter(
      (other) => other.kind === 'conversation' && other.title === row.title,
    )
    if (duplicate.length < 2) return row.title
    const sameSpace = duplicate.some(
      (other) => other !== row && other.kind === 'conversation' && other.space === row.space,
    )
    const qualifier = sameSpace || !row.space ? conversation(row.target.session_id) : row.space
    return [qualifier, row.title].join(' · ')
  }
  if (row.kind === 'link')
    return row.link.kind === 'item'
      ? spaceKeyLabel(spaces, row.link.item.space_ref, row.link.item.reference)
      : linkLabel(row.link)
  const { scope } = row.route
  // Settings names a space only where the values it shows are that space's.
  if (scope.kind === 'global' || hidesScopes(row.route)) return translate(row.manifest)
  return [
    row.route.module_id === 'planning' ? null : translate(row.manifest),
    spaceKeyLabel(spaces, scope.space_ref),
    narrowedTo(spaces, row.route),
  ]
    .filter(Boolean)
    .join(' · ')
}

// Keep the full label for reading, then decide which part can shrink. A directory can
// put different session keys before two otherwise similar titles.
function titleOf(label: string) {
  const offset = label.indexOf(' · ')
  return offset < 0 ? label : label.slice(offset + 3)
}

function commonStart(label: string, other: string) {
  let at = 0
  while (at < label.length && label[at] === other[at]) at++
  return at >= 8 && at < label.length ? at : 0
}

export function workspaceLabelParts(label: string, tabs: readonly { label: string }[]) {
  // A session opened on its own still needs the same identifying end as in the list.
  const tail = label.search(/…[\da-f]{4,}(?: · |$)/iu)
  if (tail > 0) return [label.slice(0, tail), label.slice(tail)]
  const title = titleOf(label)
  let shared = 0
  for (const other of tabs) {
    if (other.label === label) continue
    const words = commonStart(title, titleOf(other.label))
    shared = Math.max(
      shared,
      commonStart(label, other.label),
      words ? label.length - title.length + words : 0,
    )
  }
  if (!shared) return [label]
  const space = label.lastIndexOf(' ', shared - 1)
  const cut = space > shared - 8 ? space + 1 : shared - 1
  return [label.slice(0, cut), label.slice(cut)]
}

function workspaceIcon(row: Entry) {
  if (row.kind === 'module') {
    const { module_id, scope } = row.route
    return module_id === 'planning' && scope.kind === 'global' ? 'home' : row.manifest.icon_key
  }
  if (row.kind === 'conversation') return 'message-square'
  if (row.kind === 'card') return 'card'
  return row.link.kind === 'document' ? 'document' : 'link'
}

const isBoard = (row: Entry) =>
  row.kind === 'module' && row.route.module_id === 'planning' && row.route.scope.kind === 'space'

/** «Needs my answer» keeps the question on show while a document it names is read beside it. */
export const asks = (row?: Entry) => row?.kind === 'module' && requestsSection(row.route)

export function boardKey(row: Entry, entries: readonly Entry[]) {
  return row.kind === 'card' && row.route.module_id === 'planning'
    ? entries.find(
        (other) =>
          other.kind === 'module' &&
          other.route.module_id === 'planning' &&
          sameScope(other.route.scope, row.route.scope),
      )?.key
    : undefined
}
export function workspaceTabs(
  entries: readonly Entry[],
  translate: (manifest: ModuleManifest, board?: boolean) => string,
  directory: readonly Space[] = [],
) {
  const spaces = [...directory]
  const sessions = []
  for (const row of entries) {
    if (row.kind === 'conversation') sessions.push(row.target.session_id)
    else if (row.kind === 'link') {
      if (row.link.kind === 'item') spaces.push(row.link.item.space_ref)
    } else if (row.route.scope.kind === 'space') spaces.push(row.route.scope.space_ref)
  }
  const conversation = conversationLabels(sessions)
  const label = (row: Entry) => workspaceLabel(row, entries, { spaces, conversation }, translate)
  const labels = entries.map((row) => label(row))
  return entries.map((row, index) => {
    const title = labels[index] ?? label(row)
    const duplicate = labels.indexOf(title) !== labels.lastIndexOf(title)
    const board = isBoard(row)
    return {
      ...row,
      label: duplicate ? `#${row.key} · ${title}` : title,
      typeName: board && row.kind === 'module' ? translate(row.manifest, true) : '',
      board,
      icon: workspaceIcon(row),
      boardKey: boardKey(row, entries),
      cardKey: row.kind === 'card' ? row.key : undefined,
      linkKey: row.kind === 'link' ? row.key : undefined,
    }
  })
}
