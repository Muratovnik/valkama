/** Closed cards whose code is not on the main branch, as `GET …/commits/unlanded` answers them. */
import type { UnlandedWork } from '@/shared/api/unlandedWorkApi.ts'

type Item = UnlandedWork['items'][number]

export const unlandedCommit = (
  hash: string,
  subject: string,
  branches: string[] = [],
  total = branches.length,
): Item['commits'][number] => ({
  repository: 'alpha',
  display_name: 'Alpha',
  hash,
  subject,
  main: 'main',
  branches,
  branches_total: total,
})

export const unlandedItem = (
  reference: string,
  title: string,
  commits: Item['commits'],
  closedAt = '2026-03-01T09:30:00.000Z',
): Item => ({
  reference,
  title,
  closed_at: closedAt,
  commits,
})

/** An open card whose commit, given by its hash and subject, is on the main branch. */
export const stillOpenItem = (
  reference: string,
  title: string,
  [hash, subject]: [string, string],
): UnlandedWork['still_open']['items'][number] => ({
  reference,
  title,
  touched_at: '2026-02-20T09:30:00.000Z',
  commits: [{ repository: 'alpha', display_name: 'Alpha', hash, subject, main: 'main' }],
})

/** The items in the server's order; all of them count as recent unless a test says how many. */
export const unlandedAnswer = (
  items: Item[],
  unchecked: UnlandedWork['unchecked'] = [],
  recent = items.length,
  open: UnlandedWork['still_open']['items'] = [],
): UnlandedWork => ({
  total: items.length,
  recent,
  unchecked,
  items,
  still_open: { total: open.length, items: open },
})
