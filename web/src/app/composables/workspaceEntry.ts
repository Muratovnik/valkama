import type { TranscriptLink } from '@/app/composables/useTranscriptLinks.ts'
import { linkLabel } from '@/app/composables/useTranscriptPanes.ts'

import type { ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import { sameScope } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'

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
  translate: (manifest: ModuleManifest, board?: boolean) => string,
) {
  if (row.kind === 'card') {
    const project = row.route.scope.kind === 'space' && row.route.scope.project_ref
    return project ? [row.reference, project.project_id].join(' · ') : row.reference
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
) {
  const labels = entries.map((row) => workspaceLabel(row, entries, translate))
  return entries.map((row, index) => {
    const title = labels[index] ?? workspaceLabel(row, entries, translate)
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
