/**
 * Where the rows of «What the context went to» stand on an item's Agents tab, read in the page
 * in one pass, and what a check compares of it: the figures' columns down the block, the block
 * against the list of who worked above it, the summary's edge, and rows over one another
 * (`production-agents-context.spec.ts`).
 */

export interface Box {
  bottom: number
  left: number
  right: number
  top: number
  width: number
}

/**
 * What the block's layout measures, read in the page in one pass. A figure is measured by its
 * text, not by its box: where the figures wrap under the name, `UsageFacts` pulls each figure's
 * box back by the room its dot takes and clips that room, so the box starts left of the text the
 * reader sees. Where the figures stand in columns, each figure's box is its cell, which is what
 * says where a column starts and ends (`cells`), beside the cells of the list of who worked:
 * its tokens and its costs, the columns the block's shares and costs stand in.
 */
export function measureBlock(list: Element) {
  const read = (element: Element): Box => {
    const { left, right, top, bottom, width } = element.getBoundingClientRect()
    return { left, right, top, bottom, width }
  }
  const text = (element: Element): Box => {
    const range = document.createRange()
    range.selectNodeContents(element)
    const { left, right, top, bottom, width } = range.getBoundingClientRect()
    return { left, right, top, bottom, width }
  }
  const summary = list.closest('.work-usage')
  const roles = summary?.querySelector('[data-breakdown="roles"]')
  if (!summary || !roles) throw new Error('the summary or its list of who worked is missing')
  const column = (key: string) =>
    [...roles.querySelectorAll(`[data-fact="${key}"]`)].map((fact) => ({
      cell: read(fact),
      text: text(fact),
    }))
  return {
    list: read(list),
    summary: read(summary),
    roles: read(roles),
    roleColumns: { tokens: column('tokens'), cost: column('cost') },
    rows: [...list.querySelectorAll('[data-source]')].map((row) => {
      const name = row.querySelector('.work-usage-name')
      if (!name) throw new Error('a row without its name')
      const facts = [...row.querySelectorAll('[data-fact]')]
      return {
        name: read(name),
        nameClipped: name.scrollWidth > name.clientWidth + 1,
        facts: facts.map((fact) => text(fact)),
        cells: facts.map((fact) => read(fact)),
      }
    }),
  }
}

type Measured = ReturnType<typeof measureBlock>

/** Whether the figures stand beside the names, in columns, or on lines of their own under them. */
export const inColumns = (measured: Measured) =>
  measured.rows.every((row) => row.facts[0].top < row.name.bottom - 0.5)

/** How far the right edges of one column of figures stray from each other down the list. */
function spread(measured: Measured, column: number) {
  const ends = measured.rows.map((row) => row.facts[column].right)
  return Math.max(...ends) - Math.min(...ends)
}

/** How many figures' text stands outside the list, on either side: none in a block that fits. */
export const outside = (measured: Measured) =>
  measured.rows
    .flatMap((row) => row.facts)
    .filter(
      (fact) => fact.left < measured.list.left - 0.5 || fact.right > measured.list.right + 0.5,
    ).length

/** Whether any two rows' boxes overlap: a row's name or figures over the next row's. */
export function overlaps(measured: Measured) {
  const boxes = measured.rows.map((row) => ({
    top: Math.min(row.name.top, ...row.facts.map((fact) => fact.top)),
    bottom: Math.max(row.name.bottom, ...row.facts.map((fact) => fact.bottom)),
  }))
  return boxes.slice(1).filter((box, index) => box.top < boxes[index].bottom - 0.5).length
}

/**
 * The block's columns as one record: whether the figures stand beside the names, how far each
 * column strays, and how far the costs end from the summary's lists; nothing to compare in lines.
 */
export function columnsOf(measured: Measured) {
  const columns = inColumns(measured)
  const edges = measured.rows.map((row) => row.facts[1].right)
  return {
    layout: columns ? 'columns' : 'lines',
    shares: columns ? spread(measured, 0) : 0,
    costs: columns ? spread(measured, 1) : 0,
    edge: columns ? Math.abs(Math.max(...edges) - measured.roles.right) : 0,
  }
}

/** The largest distance between any edge of one set and any of another: 0 where all are one. */
export const strayOf = (ours: readonly number[], theirs: readonly number[]) =>
  Math.max(...ours.flatMap((one) => theirs.map((other) => Math.abs(one - other))))

/**
 * How far the block's columns stand from those of the list of who worked, on the summary's one
 * grid: a share's cell ends where a role's tokens end, and a cost's cell starts and ends where a
 * role's cost does. Nothing to compare where the figures stand on lines under the names.
 */
export function againstRoles(measured: Measured) {
  if (!inColumns(measured)) return { shareEnd: 0, costStart: 0, costEnd: 0 }
  const { tokens, cost } = measured.roleColumns
  const cells = (index: number) => measured.rows.map((row) => row.cells[index])
  return {
    shareEnd: strayOf(
      cells(0).map((cell) => cell.right),
      tokens.map(({ cell }) => cell.right),
    ),
    costStart: strayOf(
      cells(1).map((cell) => cell.left),
      cost.map(({ cell }) => cell.left),
    ),
    costEnd: strayOf(
      cells(1).map((cell) => cell.right),
      cost.map(({ cell }) => cell.right),
    ),
  }
}

export const tenth = (value: number) => Math.round(value * 10) / 10

/** The alignment as the run's notes say it: the block's offsets from the roles' columns. */
export const offsetsNote = (offsets: ReturnType<typeof againstRoles>) =>
  `share end ${tenth(offsets.shareEnd)}, cost start ${tenth(offsets.costStart)}, cost end ${tenth(offsets.costEnd)}`
