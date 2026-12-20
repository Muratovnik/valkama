import type { TranscriptLink } from '@/app/composables/useTranscriptLinks.ts'
import { linkLabel } from '@/app/composables/useTranscriptPanes.ts'

import type { ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import { sameScope } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { conversationLabels } from '@/shared/lib/actor.ts'
import { spaceKeyLabel } from '@/shared/lib/spaceNames.ts'
import type { SpaceName } from '@/shared/lib/spaceNames.ts'

type Space = Pick<SpaceName, 'space_key' | 'data_scope_id'>

export type Content =
  | { kind: 'module'; manifest: ModuleManifest }
  | { kind: 'card'; reference: string; openings?: number }
  | {
      kind: 'conversation'
      openings: number
      space: string
      target: TranscriptTarget
      title: string
    }
  | { kind: 'link'; link: TranscriptLink; openings: number }
export type Entry = { key: string; route: PlatformRoute } & Content

export function identifies(tab: Entry, route: PlatformRoute) {
  if (!sameScope(tab.route.scope, route.scope)) return false
  return tab.kind === 'card'
    ? tab.route.entity?.kind === 'work-item' &&
        route.entity?.kind === 'work-item' &&
        tab.route.entity.resource_id === route.entity.resource_id
    : tab.kind === 'module' &&
        route.entity?.kind !== 'work-item' &&
        tab.route.module_id === route.module_id
}

function workspaceLabel(
  row: Entry,
  entries: readonly Entry[],
  { spaces, conversation }: { spaces: readonly Space[]; conversation: (id: string) => string },
  translate: (manifest: ModuleManifest, board?: boolean) => string,
) {
  if (row.kind === 'card') {
    const { scope } = row.route
    return scope.kind === 'space'
      ? [spaceKeyLabel(spaces, scope.space_ref, row.reference), scope.project_ref?.project_id]
          .filter(Boolean)
          .join(' · ')
      : row.reference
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
  if (scope.kind === 'global') return translate(row.manifest)
  return [
    row.route.module_id === 'planning' ? null : translate(row.manifest),
    spaceKeyLabel(spaces, scope.space_ref),
    scope.project_ref?.project_id,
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
  if (row.kind === 'module') return row.manifest.icon_key
  if (row.kind === 'conversation') return 'message-square'
  if (row.kind === 'card') return 'card'
  return row.link.kind === 'document' ? 'document' : 'link'
}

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
  dirty: (key: string) => boolean,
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
    const board =
      row.kind === 'module' &&
      row.route.module_id === 'planning' &&
      row.route.scope.kind === 'space'
    return {
      ...row,
      label: duplicate ? `#${row.key} · ${title}` : title,
      typeName: board ? translate(row.manifest, true) : '',
      icon: workspaceIcon(row),
      boardKey: boardKey(row, entries),
      cardKey: row.kind === 'card' ? row.key : undefined,
      linkKey: row.kind === 'link' ? row.key : undefined,
      dirty: dirty(row.key),
    }
  })
}
