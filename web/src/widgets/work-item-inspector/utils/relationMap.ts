import { isSymmetricLink } from '@/entities/work-item/utils/linkDirection.ts'

import type { WorkItemChain } from '@/shared/api/planningChainApi.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'

type Link = WorkItem['links'][number]
type Relation = 'contains' | 'partOf' | `${Link['kind']}.${Link['direction']}`
type Branch = { children: RelationNode[]; key: string; relations: Relation[] }
const MAX_DEPTH = 4
export const BRANCH_PREVIEW = 6
export interface RelationNode {
  branches: Branch[]
  reference: string
  title?: string
}

function endpoints(item: WorkItem, chain?: WorkItemChain | null) {
  const refs = new Map<string, string>()
  const titles = new Map<string, string>()
  for (const origin of chain?.origins ?? []) {
    if (origin.parent_reference && origin.parent_title) {
      titles.set(origin.parent_reference, origin.parent_title)
    }
  }
  for (const edge of chain?.edges ?? []) {
    if (!edge.reference) continue
    refs.set(edge.from, edge.reference)
    if (edge.title) titles.set(edge.reference, edge.title)
  }
  for (const work of [...item.links, ...(chain?.members ?? []), item]) {
    refs.set(work.work_item_id, work.reference)
    titles.set(work.reference, work.title)
  }
  return { refs, titles }
}

/**
 * Read each branch from the item above it. A blocker points into the work it holds up,
 * a discovery points back to its origin, and a child stands under its parent. A direct
 * link and a chain edge can name the same relation. Keep the other kinds between those
 * two items, but draw one path to their common endpoint.
 */
function collectPaths(item: WorkItem, chain?: WorkItemChain | null) {
  const root = item.reference
  const { refs, titles } = endpoints(item, chain)
  const children = new Set<string>()
  const paths = new Map<string, Map<string, Set<Relation>>>()
  let count = 0

  function connect(source: string, relation: Relation, target: string) {
    const adjacent = paths.get(source) ?? new Map<string, Set<Relation>>()
    const labels = adjacent.get(target) ?? new Set<Relation>()
    if (labels.has(relation)) return
    labels.add(relation)
    adjacent.set(target, labels)
    paths.set(source, adjacent)
    count++
  }

  if (item.parent) connect(root, 'partOf', item.parent)
  for (const link of item.links) {
    const direction = isSymmetricLink(link.kind) ? 'outgoing' : link.direction
    connect(root, `${link.kind}.${direction}`, link.reference)
  }
  for (const member of chain?.members ?? []) {
    if (member.parent_reference) {
      children.add(member.reference)
      connect(member.parent_reference, 'contains', member.reference)
    }
  }
  for (const edge of chain?.edges ?? []) {
    const from = edge.reference ?? refs.get(edge.from)
    const to = refs.get(edge.to)
    if (!from || !to) continue
    if (from === root) connect(root, `${edge.kind}.outgoing`, to)
    else connect(to, `${edge.kind}.incoming`, from)
  }

  return { paths, titles, children, count }
}

export function relationMap(item: WorkItem, chain?: WorkItemChain | null) {
  const { paths, titles, children, count } = collectPaths(item, chain)
  // Expand a shared node once, under its parent in preference to a cross-link.
  // A return edge is still a link. Resume deep chains at the same reference
  // on the left so there is always room for the title on a phone.
  const roots: RelationNode[] = []
  function visit(reference: string, depth: number): RelationNode {
    const node: RelationNode = { reference, title: titles.get(reference), branches: [] }
    const adjacent = paths.get(reference)
    if (!adjacent || depth === MAX_DEPTH) return node
    paths.delete(reference)
    const groups = new Map<string, Branch>()
    for (const [other, labels] of adjacent) {
      const relations = [...labels].sort()
      const key = `map:${reference}:${relations.join(',')}`
      const branch: Branch = groups.get(key) ?? { key, relations, children: [] }
      const crossLink = children.has(other) && !labels.has('contains')
      branch.children.push(visit(other, crossLink ? MAX_DEPTH : depth + 1))
      groups.set(key, branch)
    }
    node.branches = [...groups.values()]
    return node
  }
  if (count) roots.push(visit(item.reference, 0))
  for (const reference of paths.keys()) roots.push(visit(reference, 0))
  return { roots, count }
}
