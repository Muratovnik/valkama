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

export const unlandedItem = (reference: string, title: string, commits: Item['commits']): Item => ({
  reference,
  title,
  closed_at: '2026-03-01T09:30:00.000Z',
  commits,
})

export const unlandedAnswer = (
  items: Item[],
  unchecked: UnlandedWork['unchecked'] = [],
  total = items.length,
): UnlandedWork => ({ total, unchecked, items })
