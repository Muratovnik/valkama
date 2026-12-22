/**
 * The open tabs as this window keeps them across a refresh.
 *
 * `sessionStorage`, like the drafts of this window: each window has tabs of its own, a second
 * one never overwrites them, and they go with the window. A conversation's session and a
 * document's path stand here because they may stand in no address. A routed tab is kept as its
 * address, so it is read back by the grammar every address is read by, and a record this build
 * cannot read costs that tab alone.
 */
import type { Entry } from '@/app/composables/workspaceEntry.ts'
import type { WorkspaceLayout } from '@/app/composables/workspaceGroups.ts'

import { strictObject, z } from '@/shared/api/contract.ts'
import { validateWorkItemRecord } from '@/shared/api/planningModel.ts'
import type { ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import { planningWorkItemEntity, planningWorkItemRef } from '@/shared/api/platformPlanningRefs.ts'
import {
  parsePlatformRoute,
  resolveManifestRouteAuthority,
  serializePlatformRoute,
} from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'

const STORAGE_KEY = 'valkama-workspace'
const text = z.string()
const key = text.min(1)

const linkSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('document'),
    document: z.object({
      project: text,
      path: text,
      suffix: text,
      line: z.number().nullable(),
    }),
  }),
  z.object({ kind: z.literal('item'), address: key }),
  z.object({ kind: z.literal('commit'), hash: key, item: z.unknown(), space: text }),
])
const contentSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('module') }),
  z.object({ kind: z.literal('card'), title: text.optional() }),
  z.object({
    kind: z.literal('conversation'),
    target: strictObject({
      session_id: key,
      client: key.optional(),
      agent_id: key.optional(),
      via: key.optional(),
    }),
    title: text,
    space: text,
  }),
  z.object({ kind: z.literal('link'), link: linkSchema }),
])
/** The list numbers its tabs, and the next number follows the highest kept. */
const tabSchema = z.object({ key: text.regex(/^\d+$/u), address: key, content: contentSchema })

const layoutSchema: z.ZodType<WorkspaceLayout> = z.lazy(() =>
  z.union([
    z.object({
      kind: z.literal('group'),
      id: key,
      keys: z.array(key),
      selected: key.nullable(),
    }),
    z.object({
      kind: z.literal('split'),
      id: key,
      axis: z.enum(['x', 'y']),
      first: layoutSchema,
      second: layoutSchema,
    }),
  ]),
)
const workspaceSchema = z.object({
  /** Names this list of tabs, so a step of the history another list left never picks one here. */
  id: key,
  tabs: z.array(z.unknown()),
  /** Private tabs already closed, which Back can still open again. */
  closed: z.array(z.unknown()),
  layout: layoutSchema,
  activeGroup: text,
})

export interface SavedWorkspace {
  activeGroup: string
  closed: readonly Entry[]
  id: string
  layout: WorkspaceLayout
  tabs: readonly Entry[]
}

type Link = Extract<Entry, { kind: 'link' }>['link']

function linkRecord(link: Link) {
  if (link.kind === 'document') return { kind: link.kind, document: link.document }
  if (link.kind === 'commit')
    return { kind: link.kind, hash: link.commit.hash, item: link.item, space: link.space }
  return {
    kind: link.kind,
    address: serializePlatformRoute({
      module_id: 'planning',
      scope: { kind: 'space', space_ref: link.item.space_ref },
      entity: planningWorkItemEntity(link.item),
    }),
  }
}

function contentRecord(entry: Entry) {
  if (entry.kind === 'module') return { kind: entry.kind }
  if (entry.kind === 'card') return { kind: entry.kind, title: entry.title }
  if (entry.kind === 'link') return { kind: entry.kind, link: linkRecord(entry.link) }
  // An opener's display hints ride the target in memory and are no part of what it reads.
  const { session_id, client, agent_id, via } = entry.target
  return {
    kind: entry.kind,
    target: { session_id, client, agent_id, via },
    title: entry.title,
    space: entry.space,
  }
}

const tabRecord = (entry: Entry) => ({
  key: entry.key,
  address: serializePlatformRoute(entry.route),
  content: contentRecord(entry),
})

function readLink(saved: z.infer<typeof linkSchema>): Link | null {
  if (saved.kind === 'document') return saved
  if (saved.kind === 'item') {
    const item = planningWorkItemRef(parsePlatformRoute(saved.address).entity)
    return item ? { kind: 'item', item } : null
  }
  const item = validateWorkItemRecord(saved.item)
  const commit = item.commits?.find(({ hash }) => hash === saved.hash)
  return commit ? { kind: 'commit', commit, item, space: saved.space } : null
}

function readContent(
  saved: z.infer<typeof contentSchema>,
  route: PlatformRoute,
  manifest: ModuleManifest,
) {
  if (saved.kind === 'module') return { kind: saved.kind, manifest }
  if (saved.kind === 'conversation') return { ...saved, openings: 0 }
  if (saved.kind === 'card') {
    const item = planningWorkItemRef(route.entity)
    return item && { kind: saved.kind, reference: item.reference, title: saved.title }
  }
  const link = readLink(saved.link)
  return link && { kind: saved.kind, link, openings: 0 }
}

/** No tab where this build has no such section, or cannot read what was kept of it. */
function readTab(value: unknown, manifests: readonly ModuleManifest[]): Entry[] {
  try {
    const saved = tabSchema.parse(value)
    const route = parsePlatformRoute(saved.address)
    const manifest = manifests.find(({ module_id }) => module_id === route.module_id)
    if (!manifest || resolveManifestRouteAuthority(manifest, route).status !== 'ready') return []
    const content = readContent(saved.content, route, manifest)
    return content ? [{ ...content, key: saved.key, route }] : []
  } catch {
    return []
  }
}

export function readWorkspace(manifests: readonly ModuleManifest[]): SavedWorkspace | null {
  try {
    const source = sessionStorage.getItem(STORAGE_KEY)
    if (source === null) return null
    const saved = workspaceSchema.parse(JSON.parse(source))
    return {
      ...saved,
      tabs: saved.tabs.flatMap((tab) => readTab(tab, manifests)),
      closed: saved.closed.flatMap((tab) => readTab(tab, manifests)),
    }
  } catch {
    // Storage is missing or holds what no build wrote. The address still opens its own tab.
    return null
  }
}

export function writeWorkspace({ tabs, closed, ...rest }: SavedWorkspace) {
  try {
    const record = {
      ...rest,
      tabs: tabs.map((entry) => tabRecord(entry)),
      closed: closed.map((entry) => tabRecord(entry)),
    }
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(record))
  } catch {
    // Storage that refuses the write keeps the tabs for as long as the page.
  }
}
