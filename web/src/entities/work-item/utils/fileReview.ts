/** Local reading progress only. Neither repository paths nor patch text go in storage. */
import { shallowRef } from 'vue'

import type { WorkItem } from '@/shared/api/planningModel.ts'

type Card = Pick<WorkItem, 'work_item_id' | 'commits' | 'verification'>
interface Progress {
  commits: string[]
  complete: string[]
  files: string[]
}

const lastEdit = shallowRef(0)
const key = (item: Card, space: string) =>
  `valkama:review:1:${JSON.stringify([space, item.work_item_id])}`
const pair = (repository: string, hash: string) => JSON.stringify([repository, hash])
const attached = (item: Card) =>
  (item.commits ?? []).map((commit) => pair(commit.repository ?? '', commit.hash)).sort()

function strings(data: unknown): data is string[] {
  return (
    Array.isArray(data) && data.length <= 5000 && data.every((entry) => typeof entry === 'string')
  )
}

function read(item: Card, space: string): Progress | undefined {
  // Make every open review react to marks changed in this window.
  void lastEdit.value
  try {
    const raw = localStorage.getItem(key(item, space))
    if (!raw) return
    const data = JSON.parse(raw) as Partial<Progress>
    if (strings(data.commits) && strings(data.files) && strings(data.complete)) {
      return { commits: data.commits, files: data.files, complete: data.complete }
    }
  } catch {
    // Missing, damaged and unavailable storage all mean there is no proof of reading.
  }
}

export function readFileIds(item: Card, space = ''): Set<string> {
  return new Set(read(item, space)?.files)
}

/** Every identifier covers the full immutable revision, repository and exact path.
 * Marking one file after a rewrite cannot mark the other files in that revision. */
export function toggleReadFile(
  item: Card,
  {
    repository,
    hash,
    fileId,
    all,
    partial,
  }: { all: string[]; fileId: string; hash: string; partial: boolean; repository: string },
  space = '',
): boolean {
  const commit = pair(repository, hash)
  const commits = attached(item)
  if (!commits.includes(commit) || !all.includes(fileId) || !fileId) return false
  const previous = read(item, space)
  const files = new Set(previous?.files)
  if (files.has(fileId)) files.delete(fileId)
  else files.add(fileId)
  const complete = new Set(previous?.complete.filter((id) => commits.includes(id)))
  if (!partial && all.every((id) => files.has(id))) complete.add(commit)
  else complete.delete(commit)
  if (files.size > 5000 || commits.length > 5000) return false
  try {
    localStorage.setItem(
      key(item, space),
      JSON.stringify({ commits, files: [...files], complete: [...complete] }),
    )
    lastEdit.value += 1
    return true
  } catch {
    return false
  }
}

export function readingWarning(item: Card, space = ''): 'changed' | 'incomplete' | undefined {
  const saved = read(item, space)
  if (!saved) return
  const now = attached(item)
  if (JSON.stringify(now) !== JSON.stringify(saved.commits)) return 'changed'
  if (item.verification?.runs.some((run) => run.state === 'stale')) return 'changed'
  if (now.some((commit) => !saved.complete.includes(commit))) return 'incomplete'
}
