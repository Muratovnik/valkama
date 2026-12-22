import { computed, ref } from 'vue'

type Group = { id: string; keys: string[]; kind: 'group'; selected: string | null }
type Split = {
  axis: 'x' | 'y'
  first: WorkspaceLayout
  id: string
  kind: 'split'
  second: WorkspaceLayout
}
export type WorkspaceLayout = Group | Split

type Edge = 'left' | 'right' | 'top' | 'bottom'
type Move = { group: string; key: string; kind: 'move'; edge?: Edge; index?: number }
export type GroupAction =
  | Move
  | { group: string; kind: 'focus' | 'close' | 'swap' }
  | { key: string; kind: 'beside' }
  | { kind: 'join' }

export function workspaceLeaves(node: WorkspaceLayout): Group[] {
  return node.kind === 'group'
    ? [node]
    : [...workspaceLeaves(node.first), ...workspaceLeaves(node.second)]
}

export function withoutGroup(node: WorkspaceLayout, id: string): WorkspaceLayout {
  if (node.kind === 'group') return node
  if (node.first.id === id) return node.second
  if (node.second.id === id) return node.first
  const first = withoutGroup(node.first, id)
  const second = withoutGroup(node.second, id)
  return first === node.first && second === node.second ? node : { ...node, first, second }
}

function parent(node: WorkspaceLayout, id: string): Split | undefined {
  if (node.kind === 'group') return
  if (node.first.id === id || node.second.id === id) return node
  return parent(node.first, id) ?? parent(node.second, id)
}

function nearest(node: WorkspaceLayout, first: boolean): Group {
  if (node.kind === 'group') return node
  return nearest(first ? node.first : node.second, first)
}

/** A saved layout holding only the tabs that were read back, with no group left empty by it. */
function onlyTabs(node: WorkspaceLayout, keys: ReadonlySet<string>): WorkspaceLayout | null {
  if (node.kind === 'group') {
    const kept = node.keys.filter((key) => keys.has(key))
    if (!kept.length) return null
    const selected = node.selected && keys.has(node.selected) ? node.selected : kept[0]
    return { ...node, keys: kept, selected }
  }
  const first = onlyTabs(node.first, keys)
  const second = onlyTabs(node.second, keys)
  return first && second ? { ...node, first, second } : (first ?? second)
}

function serialsIn(node: WorkspaceLayout): number[] {
  const own = Number(/\d+$/u.exec(node.id)?.[0] ?? 0)
  return node.kind === 'group' ? [own] : [own, ...serialsIn(node.first), ...serialsIn(node.second)]
}

export function useWorkspaceGroups() {
  let serial = 0
  function empty(): Group {
    return { kind: 'group', id: `group-${++serial}`, keys: [], selected: null }
  }
  const layout = ref<WorkspaceLayout>(empty())
  const groups = computed(() => workspaceLeaves(layout.value))
  const activeGroup = ref(layout.value.id)
  const active = ref('')
  const compact = ref(false)
  const recent = new Set<string>()
  // Opening from an occupied workspace may replace the source in its own group.
  // Remember it even if the click came from an inactive group.
  const displaced = new Map<string, string>()
  const byId = (id: string) => groups.value.find((group) => group.id === id)
  const containing = (key: string) => groups.value.find((group) => group.keys.includes(key))
  const visibleKeys = computed(() => {
    if (compact.value) return active.value ? [active.value] : []
    return groups.value.flatMap((group) => (group.selected ? [group.selected] : []))
  })

  /** Take the layout a refresh kept. The tab it shows is chosen next, by the history. */
  function restore(saved: { activeGroup: string; layout: WorkspaceLayout }, keys: string[]) {
    const kept = onlyTabs(saved.layout, new Set(keys))
    if (!kept) return
    const leaves = workspaceLeaves(kept)
    const placed = new Set(leaves.flatMap((group) => group.keys))
    leaves[0]?.keys.push(...keys.filter((key) => !placed.has(key)))
    serial = Math.max(serial, ...serialsIn(kept))
    layout.value = kept
    activeGroup.value = (byId(saved.activeGroup) ?? groups.value[0]).id
  }

  function replace(id: string, replacement: WorkspaceLayout) {
    const branch = parent(layout.value, id)
    if (!branch) layout.value = replacement
    else if (branch.first.id === id) branch.first = replacement
    else branch.second = replacement
  }

  function divide(target: Group, edge: Edge) {
    const added = empty()
    const before = edge === 'left' || edge === 'top'
    replace(target.id, {
      kind: 'split',
      id: `split-${++serial}`,
      axis: edge === 'left' || edge === 'right' ? 'x' : 'y',
      first: before ? added : target,
      second: before ? target : added,
    })
    return added
  }

  function insert(key: string, after?: string) {
    const target = (after && containing(after)) || byId(activeGroup.value)
    if (!target) return
    const index = after ? target.keys.indexOf(after) : -1
    target.keys.splice(index < 0 ? target.keys.length : index + 1, 0, key)
    if (after && target.selected === after) displaced.set(key, after)
    target.selected ??= key
  }

  function placeRelated(key: string, origin: string, paired: Group | undefined, reader: boolean) {
    const beside = placeBeside(key, origin, paired)
    if (!beside || reader) displaced.set(key, origin)
    else displaced.delete(key)
    return beside
  }

  function placeBeside(key: string, origin: string, paired?: Group) {
    const source = containing(origin)
    const owner = containing(key)
    if (!source || !owner) return false
    if (owner !== source) {
      owner.selected = key
      return true
    }
    const target = paired ?? groups.value.find((group) => !group.selected)
    if (!target && groups.value.length > 1) return false
    move({
      kind: 'move',
      key,
      group: target?.id ?? source.id,
      edge: target ? undefined : 'right',
    })
    return true
  }

  function show(key: string) {
    const group = containing(key)
    if (!group) return
    recent.delete(key)
    recent.add(key)
    active.value = key
    activeGroup.value = group.id
    group.selected = key
  }

  function detach(group: Group, key: string, restore?: string) {
    const index = group.keys.indexOf(key)
    group.keys.splice(index, 1)
    if (key !== group.selected) return
    const previous = [...recent].reverse().find((other) => group.keys.includes(other))
    group.selected =
      restore && group.keys.includes(restore)
        ? restore
        : (previous ?? group.keys[index] ?? group.keys.at(-1) ?? null)
  }

  function collapse(group: Group) {
    if (group.keys.length || layout.value.kind === 'group') return
    layout.value = withoutGroup(layout.value, group.id)
    if (activeGroup.value === group.id)
      activeGroup.value = containing(active.value)?.id ?? nearest(layout.value, true).id
  }

  function remove(key: string) {
    const group = containing(key)
    if (!group) return null
    const restore = displaced.get(key)
    displaced.delete(key)
    recent.delete(key)
    detach(group, key, restore)
    collapse(group)
    if (active.value !== key) return null
    active.value = ''
    return restore && containing(restore)?.selected === restore
      ? restore
      : (group.selected ??
          [...recent].reverse().find((other) => containing(other)?.selected === other) ??
          groups.value.find((other) => other.selected)?.selected)
  }

  function move(action: Move) {
    const { key, edge, index } = action
    const from = containing(key)
    const target = byId(action.group)
    if (!from || !target || (edge && from === target && from.keys.length === 1)) return
    const to = edge ? divide(target, edge) : target
    if (from !== to) displaced.delete(key)
    const selected = from.selected
    detach(from, key)
    to.keys.splice(index === undefined ? to.keys.length : Math.max(0, index), 0, key)
    to.selected = from === to ? selected : key
    if (active.value === key) activeGroup.value = to.id
    collapse(from)
  }

  function merge(group: Group, branch: Split) {
    const first = branch.first.id === group.id
    const sibling = first ? branch.second : branch.first
    const target = nearest(sibling, first)
    if (first) target.keys.unshift(...group.keys)
    else target.keys.push(...group.keys)
    target.selected ??= group.selected
    if (group.keys.includes(active.value)) target.selected = active.value
    if (activeGroup.value === group.id) activeGroup.value = target.id
    replace(branch.id, sibling)
  }

  function join() {
    const group = containing(active.value) ?? byId(activeGroup.value)
    if (!group) return
    const keys = groups.value.flatMap((other) => other.keys)
    layout.value = { ...group, keys }
    activeGroup.value = group.id
  }

  function arrange(action: Exclude<GroupAction, Move>) {
    if (action.kind === 'beside') {
      // Revealing a neighbor keeps the current tab as the navigation target.
      if (layout.value.kind === 'group' && action.key !== active.value)
        move({ kind: 'move', key: action.key, group: layout.value.id, edge: 'right' })
      return
    }
    if (action.kind === 'join') {
      join()
      return
    }
    const group = byId(action.group)
    if (!group) return
    if (action.kind === 'focus') {
      activeGroup.value = group.id
      return
    }
    const branch = parent(layout.value, group.id)
    if (!branch) return
    if (action.kind === 'close') merge(group, branch)
    else {
      const first = branch.first
      branch.first = branch.second
      branch.second = first
    }
  }

  return {
    active,
    activeGroup,
    arrange,
    byId,
    compact,
    containing,
    groups,
    insert,
    layout,
    move,
    placeRelated,
    remove,
    restore,
    show,
    visibleKeys,
  }
}
