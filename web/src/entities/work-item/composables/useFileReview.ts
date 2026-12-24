/**
 * Which files of a card's commits the reader has marked read. Local reading progress only:
 * neither repository paths nor patch text go in storage.
 *
 * Storage is read through VueUse's `useStorage`, so every view of the same card, in this
 * window or another, follows a mark as soon as it is made.
 */
import { computed, shallowRef } from 'vue'

import { useStorage } from '@vueuse/core'

import { z } from '@/shared/api/contract.ts'
import type { WorkItem } from '@/shared/api/planningModel.ts'

type Card = Pick<WorkItem, 'work_item_id' | 'commits' | 'verification'>

/** The most of each list a card keeps; a longer one is not proof of reading. */
const MOST = 5000
const ids = z.array(z.string()).max(MOST)
const progressSchema = z.object({ commits: ids, complete: ids, files: ids })
type Progress = z.infer<typeof progressSchema>

const key = (item: Card, space: string) =>
  `valkama:review:1:${JSON.stringify([space, item.work_item_id])}`
const pair = (repository: string, hash: string) => JSON.stringify([repository, hash])
const attached = (item: Card) =>
  (item.commits ?? []).map((commit) => pair(commit.repository ?? '', commit.hash)).sort()

/** Missing, damaged and unreadable storage all mean there is no proof of reading. */
function progressIn(raw: string): Progress | null {
  try {
    const parsed = progressSchema.safeParse(JSON.parse(raw))
    return parsed.success ? parsed.data : null
  } catch {
    return null
  }
}

/** Whether the saved reading still covers the card's commits, read in full. */
function warningOf(item: Card, saved: Progress | null): 'changed' | 'incomplete' | undefined {
  if (!saved) return
  const now = attached(item)
  if (JSON.stringify(now) !== JSON.stringify(saved.commits)) return 'changed'
  if (item.verification?.runs.some((run) => run.state === 'stale')) return 'changed'
  if (now.some((commit) => !saved.complete.includes(commit))) return 'incomplete'
}

export interface FileMark {
  /** Every file of the listing, by identifier. */
  all: string[]
  fileId: string
  hash: string
  /** Whether the listing was cut short, so it cannot be read in full. */
  partial: boolean
  repository: string
}

export function useFileReview(item: () => Card, space: () => string = () => '') {
  let refused = false
  let reverting = false
  let storage: Storage
  try {
    storage = localStorage
  } catch {
    return {
      fileIds: computed(() => new Set<string>()),
      marked: computed(() => false),
      toggle: () => false,
      warning: shallowRef<undefined>(),
    }
  }
  const saved = useStorage<Progress | null>(() => key(item(), space()), null, storage, {
    serializer: { read: progressIn, write: (progress) => JSON.stringify(progress) },
    // A mark is written at once, so a refusal is known before the toggle answers.
    flush: 'sync',
    writeDefaults: false,
    eventFilter(write) {
      if (!reverting) write()
    },
    onError() {
      refused = true
    },
  })

  /** The files marked read, by identifier. */
  const fileIds = computed(() => new Set(saved.value?.files))
  /** The reader has marked something of this card, so there is a reading that can grow old. */
  const marked = computed(() => saved.value !== null)
  const warning = computed(() => warningOf(item(), saved.value))

  /**
   * Marks a file read, or no longer read; false when the commit is not the card's, the file not
   * the listing's, or storage refused the mark. Every identifier covers the full immutable
   * revision, repository and exact path, so marking one file after a rewrite cannot mark the
   * other files in that revision. One mark a tick, as clicks come: after a write VueUse holds
   * the next one until the tick ends.
   */
  function toggle({ repository, hash, fileId, all, partial }: FileMark): boolean {
    const commit = pair(repository, hash)
    const commits = attached(item())
    if (!commits.includes(commit) || !all.includes(fileId) || !fileId) return false
    // A mark in another window can reach storage before its event reaches this one.
    let previous: Progress | null
    try {
      previous = progressIn(storage.getItem(key(item(), space())) ?? 'null')
    } catch {
      return false
    }
    const files = new Set(previous?.files)
    if (files.has(fileId)) files.delete(fileId)
    else files.add(fileId)
    const complete = new Set(previous?.complete.filter((id) => commits.includes(id)))
    if (!partial && all.every((id) => files.has(id))) complete.add(commit)
    else complete.delete(commit)
    if (files.size > MOST || commits.length > MOST) return false
    refused = false
    saved.value = { commits, files: [...files], complete: [...complete] }
    if (!refused) return true
    // A rollback must not write an older snapshot over another window’s mark.
    reverting = true
    saved.value = previous
    reverting = false
    return false
  }

  return { fileIds, marked, toggle, warning }
}
