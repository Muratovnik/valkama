import type { TranscriptEntry } from '@/shared/api/sessionTranscriptApi.ts'
import { textPreview } from '@/shared/lib/textPreview.ts'

interface ConversationRow {
  entry: TranscriptEntry
  key: string
  outcome?: TranscriptEntry['status'] | 'received' | 'unknown'
  repeatTime?: boolean
  result?: TranscriptEntry
  sameDay?: boolean
  toolName?: string
}

interface CallGroup {
  calls: ConversationRow[]
  key: string
  names: string
}

type Block = ConversationRow | CallGroup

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

// Keep the event order. A short display id, a name or adjacent timestamps cannot
// establish a pair. A repeated id can occur across imported or resumed threads.
export function transcriptRows(
  entries: readonly TranscriptEntry[],
  previous: readonly ConversationRow[] = [],
): ConversationRow[] {
  const { calls, results } = uniquePairs(entries)
  // Keep the mounted row when a prepend supplies the call for a focused result.
  const mounted = new Set(previous.map((row) => row.key))
  const rows: ConversationRow[] = []
  for (const [index, entry] of entries.entries()) {
    const id = entry.pair_id
    const result = id ? results.get(id) : undefined
    const call = id ? calls.get(id) : undefined
    if (call === entry && result && result === entries[index + 1] && compatible(entry, result)) {
      const key = mounted.has(result.id) ? result.id : entry.id
      rows.push({ entry, key, result })
    } else if (rows.at(-1)?.result !== entry) {
      rows.push(separateRow(entry, call, result))
    }
  }
  return rows
}

function separateRow(
  entry: TranscriptEntry,
  call: TranscriptEntry | null | undefined,
  result: TranscriptEntry | null | undefined,
): ConversationRow {
  if (call && result && !compatible(call, result)) return { entry, key: entry.id }
  return {
    entry,
    key: entry.id,
    toolName: result === entry ? call?.name : undefined,
    outcome: call === entry && result ? (result.status ?? 'received') : undefined,
  }
}

function toolMinute(entry?: TranscriptEntry) {
  if (entry?.kind !== 'tool' && entry?.kind !== 'result') return null
  const timestamp = Date.parse(entry.at ?? '')
  return Number.isFinite(timestamp) ? Math.floor(timestamp / 60_000) : null
}

function timed(row: ConversationRow, previous?: ConversationRow): ConversationRow {
  const minute = toolMinute(row.entry)
  const prior = previous?.entry
  return {
    ...row,
    repeatTime: minute !== null && minute === toolMinute(prior),
    sameDay: Boolean(
      prior?.at &&
      row.entry.at &&
      new Date(prior.at).toDateString() === new Date(row.entry.at).toDateString(),
    ),
  }
}

// A received result is enough to finish the call, but never implies success.
// Only the pairs established above can fold. A separated result, even a
// matching one, must keep its place on the other side of the intervening row.
export function transcriptBlocks(
  rows: readonly ConversationRow[],
  inspected: ReadonlySet<string>,
  previous: readonly Block[] = [],
): Block[] {
  const anchors = new Set(previous.flatMap((block) => ('calls' in block ? [block.key] : [])))
  const canFold = (row: ConversationRow) =>
    row.result && row.result.status !== 'error' && !row.entry.child && !inspected.has(row.key)
  const blocks: Block[] = []
  for (let first = 0; first < rows.length;) {
    let end = first
    while (end < rows.length && canFold(rows[end])) end++
    if (end - first < 2) {
      const last = blocks.at(-1)
      blocks.push(timed(rows[first], last && !('calls' in last) ? last : undefined))
      first++
      continue
    }
    const calls = rows
      .slice(first, end)
      .map((row, i) => timed(row, i ? rows[first + i - 1] : undefined))
    // Keep an expanded group mounted when history prepends calls to the run.
    const anchor = calls.find((row) => anchors.has(row.key)) ?? calls[0]
    const names = [
      ...new Set(
        calls.map((row) => row.entry.name?.trim()).filter((name): name is string => Boolean(name)),
      ),
    ]
    blocks.push({ key: anchor.key, calls, names: textPreview(names.join(' · '), 60) })
    first = end
  }
  return blocks
}
