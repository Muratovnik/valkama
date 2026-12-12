/** File coordinates of complete unified diff lines. Headers and missing-newline markers have none. */
export interface PatchLine {
  text: string
  hunk?: number
  new?: number
  old?: number
}
type DiffSide = 'old' | 'new'

/** Kept for a file only while its commit is open. No source or draft is persisted. */
export interface PatchPlace {
  entered: string
  first: number
  last: number
  quote: boolean
  top: number
}

export function patchLines(patch: string): PatchLine[] {
  let old = 0
  let next = 0
  let oldLeft = 0
  let nextLeft = 0
  let hunk = 0
  return patch.split('\n').map((text) => {
    const found = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u.exec(text)
    if (found) {
      old = Number(found[1])
      oldLeft = Number(found[2] ?? 1)
      next = Number(found[3])
      nextLeft = Number(found[4] ?? 1)
      hunk++
      return { text }
    }
    const before = (text[0] === ' ' || text[0] === '-') && oldLeft > 0
    const after = (text[0] === ' ' || text[0] === '+') && nextLeft > 0
    const line: PatchLine = { text }
    if (before) {
      line.old = old++
      oldLeft--
    }
    if (after) {
      line.new = next++
      nextLeft--
    }
    if (before || after) line.hunk = hunk
    return line
  })
}

/** A range belongs to one hunk on one side. Context alone defaults to the new revision. */
export function pickedLines(rows: PatchLine[], first: number, last: number) {
  if (![first, last].every((index) => Number.isInteger(index) && index >= 0 && index < rows.length))
    return null
  const part = rows.slice(Math.min(first, last), Math.max(first, last) + 1)
  if (
    !part.length ||
    part.length > 12 ||
    !part[0]?.hunk ||
    part.some((row) => row.hunk !== part[0]?.hunk)
  )
    return null
  const side: DiffSide = part.some((row) => row.new === undefined) ? 'old' : 'new'
  if (part.some((row) => row[side] === undefined)) return null
  const start = part[0]?.[side]
  const end = part.at(-1)?.[side]
  if (start === undefined || end === undefined) return null
  return end - start + 1 === part.length
    ? { side, start, end, quote: part.map((row) => row.text.slice(1)).join('\n') }
    : null
}
