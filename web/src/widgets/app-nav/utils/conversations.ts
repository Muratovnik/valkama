import { similarNames } from '@/widgets/app-nav/utils/liveList.ts'
import type { LiveEntry } from '@/widgets/app-nav/utils/liveList.ts'
import { rowStatus } from '@/widgets/app-nav/utils/liveWords.ts'

import type { LiveFrame, LiveSession } from '@/shared/api/liveFrameModel.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import type { ShownRow } from '@/shared/lib/liveWorkRows.ts'

interface Conversation {
  keywords: string[]
  pinned: boolean
  status: ReturnType<typeof rowStatus>
  target: TranscriptTarget
  title: string
  updated: string
}

const priority = (state: Conversation['status']) =>
  Number(state === 'asks') * 3 +
  Number(state === 'working') * 2 +
  Number(state === 'waiting' || state === 'turnComplete')

/**
 * A session can hold several tasks. Use its active task as the name when the frame
 * has no session title, but keep every task searchable and any pin visible.
 */
export function conversations(
  rows: readonly ShownRow[],
  sessions: readonly LiveSession[],
  turns: LiveFrame['turns'],
  unnamed: string,
) {
  const grouped = new Map<string, Conversation>()
  function add(id: string, entry: LiveEntry, title: string, keywords: string[]) {
    const updated = entry.kind === 'item' ? entry.row.updated_at : entry.session.since
    const current = grouped.get(id)
    const pinned = entry.kind === 'item' && entry.row.pinned
    const status = rowStatus(entry, turns)
    const client = (entry.kind === 'item' ? entry.row : entry.session).executor?.family
    const target = { session_id: id, ...(client ? { client } : {}) }
    if (!current) {
      grouped.set(id, { target, title, pinned, status, updated, keywords: [id, ...keywords] })
      return
    }
    current.keywords.push(...keywords)
    current.pinned ||= pinned
    const difference = priority(status) - priority(current.status)
    if (entry.kind === 'session' || difference > 0 || (!difference && updated > current.updated)) {
      Object.assign(current, { title, status, updated, target })
    }
  }

  for (const row of rows) {
    if (row.fading || !row.executor?.session) continue
    add(row.executor.session, { kind: 'item', row, goal: null }, row.title, [
      row.reference,
      row.title,
    ])
  }
  for (const session of sessions) {
    const title = session.title ?? (session.folder || unnamed)
    add(session.session, { kind: 'session', session }, title, [title, session.folder])
  }

  const list = [...grouped.values()]
  // Only the rail needs the short id. Tabs compare the original titles of open readers.
  const similar = similarNames(list, (item) => item.title)
  return list
    .sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.updated.localeCompare(a.updated))
    .map((item) => ({
      ...item,
      label: similar(item) ? `${item.target.session_id.slice(-8)} · ${item.title}` : item.title,
    }))
}
