import type { TranscriptEntry } from '@/shared/api/sessionTranscriptApi.ts'

export interface ConversationRow {
  entry: TranscriptEntry
  key: string
  waiting: boolean
  result?: TranscriptEntry
  sameDay?: boolean
}

export interface RowGroup {
  key: string
  kind: 'calls' | 'links'
  members: ConversationRow[]
}

type Block = ConversationRow | RowGroup

function uniquePairs(entries: readonly TranscriptEntry[]) {
  const calls = new Map<string, TranscriptEntry | null>()
  const results = new Map<string, TranscriptEntry | null>()
  for (const entry of entries) {
    const id = entry.pair_id
    if (!id || (entry.kind !== 'tool' && entry.kind !== 'result')) continue
    const map = entry.kind === 'tool' ? calls : results
    map.set(id, map.has(id) ? null : entry)
  }
  return { calls, results }
}

function compatible(call: TranscriptEntry, result: TranscriptEntry) {
  return (
    (!result.name || result.name === call.name) &&
    !result.child &&
    (!call.status || call.status === result.status)
  )
}

/**
 * One row for each entry, and one for a call with its result, at the call's place however
 * many entries stand between them: calls made together get their results only after the last
 * of them. A short display id, a name or adjacent timestamps cannot establish a pair, and a
 * repeated id can occur across imported or resumed threads.
 *
 * `current` says that the entries reach the end of a conversation still being written. A call
 * there with no result after the last message still waits for one. Anywhere else a missing
 * result stays unknown.
 */
export function transcriptRows(
  entries: readonly TranscriptEntry[],
  current = false,
  previous: readonly ConversationRow[] = [],
): ConversationRow[] {
  const { calls, results } = uniquePairs(entries)
  const resultOf = (entry: TranscriptEntry) => {
    const result = entry.pair_id && calls.get(entry.pair_id) === entry && results.get(entry.pair_id)
    return result && compatible(entry, result) ? result : undefined
  }
  const paired = new Set(entries.flatMap((entry) => resultOf(entry) ?? []))
  const spoken = entries.map((entry) => entry.kind).lastIndexOf('assistant')
  // Keep the mounted row when a prepend supplies the call for a focused result.
  const mounted = new Set(previous.map((row) => row.key))
  const rows: ConversationRow[] = []
  for (const [index, entry] of entries.entries()) {
    if (paired.has(entry)) continue
    const result = resultOf(entry)
    const id = entry.pair_id
    const waiting = current && index > spoken && Boolean(id && calls.get(id) && !results.has(id))
    rows.push({
      entry,
      key: result && mounted.has(result.id) ? result.id : entry.id,
      result,
      waiting,
    })
  }
  return rows
}

const day = (entry?: TranscriptEntry) => new Date(entry?.at ?? '').toDateString()
/** A row on the day of the one before it says its time by the clock alone. */
function timed(row: ConversationRow, previous?: ConversationRow): ConversationRow {
  return { ...row, sameDay: day(row.entry) === day(previous?.entry) }
}

function groupKind({ entry, waiting }: ConversationRow): RowGroup['kind'] | undefined {
  if (
    entry.kind === 'subagent' &&
    entry.child?.agent_id &&
    !entry.text?.trim() &&
    !entry.status &&
    !entry.detail_token &&
    !entry.truncated &&
    !entry.pair_id
  )
    return 'links'
  // A call going on now stands on its own line; one that failed is counted on the run's.
  if ((entry.kind === 'tool' || entry.kind === 'result') && !waiting && !entry.child) return 'calls'
}

export function transcriptBlocks(
  rows: readonly ConversationRow[],
  inspected: ReadonlySet<string>,
  previous: readonly Block[] = [],
): Block[] {
  const anchors = new Set(previous.flatMap((block) => ('members' in block ? [block.key] : [])))
  const fold = (row: ConversationRow) => (inspected.has(row.key) ? undefined : groupKind(row))
  const blocks: Block[] = []
  for (let first = 0; first < rows.length;) {
    const kind = fold(rows[first])
    let end = first + 1
    while (kind && end < rows.length && fold(rows[end]) === kind) end++
    if (!kind || end - first < 2) {
      blocks.push(timed(rows[first], rows[first - 1]))
      first++
      continue
    }
    const members = rows.slice(first, end)
    // Keep an expanded group mounted when history prepends members to the run.
    const anchor = members.find((row) => anchors.has(row.key)) ?? members[0]
    blocks.push({ key: anchor.key, kind, members })
    first = end
  }
  return blocks
}
