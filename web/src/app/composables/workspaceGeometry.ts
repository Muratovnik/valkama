import {
  INSPECTOR_MIN_WIDTH,
  WORKSPACE_GRIP,
  WORKSPACE_PAIR_WIDTH,
} from '@/shared/lib/shellLayout.ts'

type LayoutNode =
  | { id: string; kind: 'group' }
  | { axis: 'x' | 'y'; first: LayoutNode; id: string; kind: 'split'; second: LayoutNode }

type Size = { height: number; width: number }
type Box = Size & { x: number; y: number }
type GroupBox = Box & { canSplitX: boolean; canSplitY: boolean }
export type Divider = Box & {
  available: number
  axis: 'x' | 'y'
  id: string
  maximum: number
  minimum: number
  now: number
  percent: number
  ratio: number
}

// Keep 200px for the pane below its 40px tab strip when stacking groups.
const GROUP_HEIGHT = 240

function measure(node: LayoutNode, sizes: Map<LayoutNode, Size>): Size {
  const cached = sizes.get(node)
  if (cached) return cached
  let size: Size
  if (node.kind === 'group') {
    size = { width: INSPECTOR_MIN_WIDTH, height: GROUP_HEIGHT }
  } else {
    const a = measure(node.first, sizes)
    const b = measure(node.second, sizes)
    size =
      node.axis === 'x'
        ? { width: a.width + WORKSPACE_GRIP + b.width, height: Math.max(a.height, b.height) }
        : { width: Math.max(a.width, b.width), height: a.height + WORKSPACE_GRIP + b.height }
  }
  sizes.set(node, size)
  return size
}

export function minimumSize(node: LayoutNode) {
  return measure(node, new Map())
}

export function workspaceGeometry(
  node: LayoutNode,
  width: number,
  height: number,
  ratios: ReadonlyMap<string, number>,
) {
  const groups = new Map<string, GroupBox>()
  const dividers: Divider[] = []
  const sizes = new Map<LayoutNode, Size>()

  function place(part: LayoutNode, box: Box) {
    if (part.kind === 'group') {
      groups.set(part.id, {
        ...box,
        canSplitX: box.width >= WORKSPACE_PAIR_WIDTH,
        canSplitY: box.height >= 2 * GROUP_HEIGHT + WORKSPACE_GRIP,
      })
      return
    }

    const { id, axis, first, second } = part
    const dimension = axis === 'x' ? 'width' : 'height'
    const a = measure(first, sizes)[dimension]
    const b = measure(second, sizes)[dimension]
    const ratio = ratios.get(id) ?? 0.5
    const { grip, available, minimum, maximum, now } = splitSize(box[dimension], a, b, ratio)
    const percent = available ? Math.round((now * 100) / available) : 0
    const edge = box[axis] + now
    dividers.push({
      ...box,
      [axis]: edge,
      [dimension]: grip,
      id,
      axis,
      minimum,
      maximum,
      now,
      available,
      ratio,
      percent,
    })
    place(first, { ...box, [dimension]: now })
    place(second, { ...box, [axis]: edge + grip, [dimension]: available - now })
  }

  place(node, {
    x: 0,
    y: 0,
    width: Math.max(0, Math.floor(width)),
    height: Math.max(0, Math.floor(height)),
  })
  return { groups, dividers }
}

function splitSize(length: number, a: number, b: number, ratio: number) {
  const grip = Math.min(length, WORKSPACE_GRIP)
  const available = length - grip
  // While the shell adapts to a smaller window, shrink both sides without
  // changing the reader's preferred ratio or letting either box overflow.
  const fits = available >= a + b
  const minimum = fits ? a : Math.round((available * a) / (a + b))
  const maximum = fits ? available - b : minimum
  const now = Math.min(maximum, Math.max(minimum, Math.round(available * ratio)))

  return { grip, available, minimum, maximum, now }
}

export function landingSize(
  box: Size,
  edge: 'left' | 'right' | 'top' | 'bottom',
  ratios?: ReadonlyMap<'x' | 'y', number>,
) {
  const horizontal = edge === 'left' || edge === 'right'
  const minimum = horizontal ? INSPECTOR_MIN_WIDTH : GROUP_HEIGHT
  const { now, available } = splitSize(
    horizontal ? box.width : box.height,
    minimum,
    minimum,
    ratios?.get(horizontal ? 'x' : 'y') ?? 0.5,
  )
  const size = edge === 'left' || edge === 'top' ? now : available - now
  return horizontal ? { width: `${size}px` } : { height: `calc(${size}px - var(--workspace-bar))` }
}
