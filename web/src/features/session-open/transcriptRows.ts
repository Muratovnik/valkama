import type { TranscriptEntry } from '@/shared/api/sessionTranscriptApi.ts'
import { textPreview } from '@/shared/lib/textPreview.ts'

interface ConversationRow {
  entry: TranscriptEntry
  key: string
  waiting: boolean
  callNumber?: number
  repeatTime?: boolean
  result?: TranscriptEntry
  sameDay?: boolean
}

interface RowGroup {
  key: string
  kind: 'calls' | 'links'
  members: ConversationRow[]
  names: string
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
  numberCalls(rows, previous)
  return rows
}

function knownCalls(previous: readonly ConversationRow[]) {
  const known = new Map<string, number>()
  let latest = 0
  for (const row of previous) {
    if (!row.callNumber) continue
    known.set(row.entry.id, row.callNumber)
    if (row.result) known.set(row.result.id, row.callNumber)
    latest = Math.max(latest, row.callNumber)
  }
  return { known, latest }
}

function numberCalls(rows: ConversationRow[], previous: readonly ConversationRow[]) {
  const { known, latest } = knownCalls(previous)
  let next = latest + 1
  // A repeated id can part a call from its result, and both then remember one number.
  const used = new Set<number>()
  for (const row of rows) {
    const { entry, result } = row
    if (entry.kind !== 'tool' && entry.kind !== 'result') continue
    const old = known.get(entry.id) ?? (result && known.get(result.id))
    row.callNumber = old && !used.has(old) ? old : next++
    used.add(row.callNumber)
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

function groupKind({ entry, result }: ConversationRow): RowGroup['kind'] | undefined {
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
  // Only adjacent, paired calls can fold. A received result need not imply success.
  if (result && result.status !== 'error' && !entry.child) return 'calls'
}

function groupNames(kind: RowGroup['kind'], members: ConversationRow[]) {
  if (kind === 'links') {
    const first = members[0].entry.name?.trim()
    const last = members.at(-1)?.entry.name?.trim()
    return first && last ? [textPreview(first, 28), textPreview(last, 28)].join(' … ') : ''
  }
  const names = new Set(
    members.map((row) => row.entry.name?.trim()).filter((name): name is string => Boolean(name)),
  )
  return textPreview([...names].join(' · '), 60)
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
      const last = blocks.at(-1)
      blocks.push(timed(rows[first], last && !('members' in last) ? last : undefined))
      first++
      continue
    }
    const members = rows
      .slice(first, end)
      .map((row, i) => timed(row, i ? rows[first + i - 1] : undefined))
    // Keep an expanded group mounted when history prepends members to the run.
    const anchor = members.find((row) => anchors.has(row.key)) ?? members[0]
    blocks.push({ key: anchor.key, kind, members, names: groupNames(kind, members) })
    first = end
  }
  return blocks
}
