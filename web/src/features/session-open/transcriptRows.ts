import type { TranscriptEntry } from '@/shared/api/sessionTranscriptApi.ts'

interface ConversationRow {
  entry: TranscriptEntry
  key: string
  outcome?: TranscriptEntry['status'] | 'received' | 'unknown'
  result?: TranscriptEntry
  sequence?: { count: number; position: number }
  toolName?: string
}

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
  numberUnlabelledCalls(rows)
  return rows
}

// Only adjacent calls with no description are indistinguishable. These are
// positions within the visible run, never identities for matching results.
function numberUnlabelledCalls(rows: ConversationRow[]) {
  for (let first = 0; first < rows.length;) {
    const { entry } = rows[first]
    if (entry.kind !== 'tool' || entry.text?.trim()) {
      first++
      continue
    }
    let end = first + 1
    while (end < rows.length) {
      const next = rows[end].entry
      if (next.kind !== 'tool' || next.text?.trim() || next.name !== entry.name) break
      end++
    }
    if (end > first + 1) {
      for (let i = first; i < end; i++)
        rows[i].sequence = { position: i - first + 1, count: end - first }
    }
    first = end
  }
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
