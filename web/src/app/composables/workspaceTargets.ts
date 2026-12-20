export type Destination = 'left' | 'right' | 'top' | 'bottom' | 'join'

/** Hit areas in percent of one group's content box. The resulting pane can be larger. */
export function workspaceTargets(horizontal: boolean, vertical: boolean, join: boolean) {
  const x = horizontal ? 25 : 0
  const y = vertical ? 25 : 0
  const middle = 100 - 2 * x
  const result = []
  if (horizontal) {
    result.push(target('left', [0, 0, x, 100]), target('right', [100 - x, 0, x, 100]))
  }
  if (vertical) {
    result.push(target('top', [x, 0, middle, y]), target('bottom', [x, 100 - y, middle, y]))
  }
  if (join) result.push(target('join', [x, y, middle, 100 - 2 * y]))
  return result
}

function target(kind: Destination, [left, top, width, height]: [number, number, number, number]) {
  return {
    kind,
    contains: (x: number, y: number) =>
      x >= left && x < left + width && y >= top && y < top + height,
  }
}
