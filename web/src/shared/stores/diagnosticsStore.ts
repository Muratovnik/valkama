import { defineStore } from 'pinia'
import { computed, ref } from 'vue'

import { useEventListener } from '@vueuse/core'

import type { DoctorReport } from '@/shared/api/doctorApi.ts'

/** How long a report stands before the page asks for another by itself: a check reads the whole
 *  store, seconds of one processor on a large one, so it is asked for a few times a day. */
const RECHECK_MS = 6 * 60 * 60_000
/** After a check that did not come back, as while the server restarts. */
export const RETRY_MS = 30 * 60_000

interface Kept {
  /** When the newest report known here was made, by the server's clock. */
  checkedAt: string
  /** Not before this moment (ms) does a page ask for a report nobody opened. */
  nextAt: number
  /** What needed attention in that report. */
  remarks: string[]
  /** Those of them the reader has had on screen. */
  seen: string[]
}

const KEY = 'valkama-diagnostics'
const EMPTY: Kept = { checkedAt: '', nextAt: 0, remarks: [], seen: [] }
const ATTENTION = new Set(['fail', 'unknown', 'warn'])

const texts = (value: unknown) =>
  Array.isArray(value) ? value.filter((each) => typeof each === 'string') : []

function read(): Kept {
  try {
    const value = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<
      Record<keyof Kept, unknown>
    > | null
    return {
      checkedAt: typeof value?.checkedAt === 'string' ? value.checkedAt : '',
      nextAt: typeof value?.nextAt === 'number' ? value.nextAt : 0,
      remarks: texts(value?.remarks),
      seen: texts(value?.seen),
    }
  } catch {
    return EMPTY
  }
}

/**
 * A remark by what it says: the check, its answer and how bad it is. The figures in it are left
 * out, since a count that grew by one is the same remark.
 */
const remarksOf = (report: DoctorReport) =>
  report.levels
    .flatMap((level) => level.checks)
    .filter((check) => ATTENTION.has(check.status))
    .map((check) => `${check.id}:${check.status}:${check.presentation.code}`)

/**
 * What diagnostics last found and which of it the reader has looked at, kept in this browser or
 * app and shared by its windows, so the rail can say that something new needs attention.
 *
 * A remark that went away leaves what was looked at with it: come back, it is new again.
 */
export const useDiagnosticsStore = defineStore('diagnostics', () => {
  const state = ref(read())
  useEventListener(window, 'storage', () => {
    state.value = read()
  })

  /**
   * Over what is kept rather than over this window's copy: another window may have written a
   * moment ago. Written here and not by a watcher, which skips the second of two changes made
   * in one go: a report is recorded and looked at in one.
   */
  function change(to: (now: Kept) => Partial<Kept>) {
    const now = read()
    state.value = { ...now, ...to(now) }
    localStorage.setItem(KEY, JSON.stringify(state.value))
  }

  const unseen = computed(
    () => state.value.remarks.filter((remark) => !state.value.seen.includes(remark)).length,
  )

  function postpone(by: number) {
    change(() => ({ nextAt: Date.now() + by }))
  }

  function record(report: DoctorReport) {
    const remarks = remarksOf(report)
    change((now) =>
      Date.parse(report.checked_at) < Date.parse(now.checkedAt)
        ? {}
        : {
            checkedAt: report.checked_at,
            nextAt: Date.now() + RECHECK_MS,
            remarks,
            seen: now.seen.filter((remark) => remarks.includes(remark)),
          },
    )
  }

  function look(report: DoctorReport) {
    const shown = remarksOf(report)
    change(({ remarks, seen }) => ({
      seen: remarks.filter((remark) => seen.includes(remark) || shown.includes(remark)),
    }))
  }

  const due = () => read().nextAt <= Date.now()

  return { due, look, postpone, record, unseen }
})
