import type { TextEdit } from '@/shared/lib/markdownEdits.ts'

type Range = { end: number; start: number }
type InputRange = Range & { deletion?: 'backward' | 'forward' }
type Field = {
  selection: () => Range
  text: () => string
  write: (edit: TextEdit) => boolean
}

/**
 * A pending picture follows edits before its original insertion point. Keeping
 * positions instead of placeholder text means an unfinished upload is never saved.
 */
export function editorImagePositions(field: Field) {
  const positions = new Set<Range>()
  let previous = field.text()
  let intended: InputRange | null = null
  let inserting = false

  function changeRange(value: string) {
    const candidate = intended
    intended = null
    if (candidate) {
      const removed = previous.length - value.length
      const start = candidate.deletion === 'backward' ? candidate.start - removed : candidate.start
      const end = candidate.deletion === 'forward' ? candidate.end + removed : candidate.end
      const added = value.length - previous.length + end - start
      if (
        start >= 0 &&
        end <= previous.length &&
        added >= 0 &&
        value.slice(0, start) === previous.slice(0, start) &&
        value.slice(start + added) === previous.slice(end)
      )
        return { start, end, added }
    }
    // Undo, dictation and replacements from the host need not expose an input range.
    let start = 0
    while (start < previous.length && start < value.length && previous[start] === value[start])
      start += 1
    let end = previous.length
    let nextEnd = value.length
    while (end > start && nextEnd > start && previous[end - 1] === value[nextEnd - 1]) {
      end -= 1
      nextEnd -= 1
    }
    return { start, end, added: nextEnd - start }
  }

  function changed(value: string) {
    if (value === previous) {
      intended = null
      return
    }
    const change = changeRange(value)
    const shift = change.added - (change.end - change.start)
    for (const point of positions) {
      const before =
        change.end < point.start ||
        (change.end === point.start && (change.start < change.end || inserting))
      if (before) {
        point.start += shift
        point.end += shift
      } else if (change.start < point.end || change.start < point.start) {
        // Queued pictures at an overlapping selection follow the first picture.
        // A user's replacement instead keeps the newly typed words after the point.
        point.start = inserting ? change.start + change.added : Math.min(point.start, change.start)
        point.end = point.start
      }
    }
    previous = value
  }

  function beforeInput(event: InputEvent) {
    const range = field.selection()
    intended = event.inputType.startsWith('insert') || range.start !== range.end ? range : null
    if (range.start === range.end && event.inputType.startsWith('delete')) {
      if (event.inputType.endsWith('Backward')) intended = { ...range, deletion: 'backward' }
      if (event.inputType.endsWith('Forward')) intended = { ...range, deletion: 'forward' }
    }
  }

  function reserve() {
    changed(field.text())
    const point = field.selection()
    positions.add(point)
    return {
      release: () => positions.delete(point),
      insert(markdown: string) {
        if (!positions.has(point)) return false
        changed(field.text())
        const { start, end } = point
        const before = field.text().slice(0, start)
        const text = `${before && !before.endsWith('\n') ? '\n' : ''}${markdown}\n`
        const caret = start + text.length
        const selection = field.selection()
        const mapped = (at: number) => {
          if (at < start) return at
          return at >= end ? at + text.length - (end - start) : caret
        }
        inserting = true
        let written: boolean
        try {
          written = field.write({
            start,
            end,
            text,
            selection: [mapped(selection.start), mapped(selection.end)],
          })
        } finally {
          inserting = false
        }
        if (written) point.start = point.end = caret
        return written
      },
    }
  }
  return { beforeInput, changed, reserve, beforeEdit: (range: Range) => (intended = range) }
}
