import { dayFrom } from '@/shared/lib/periodDays.ts'
import { MINUTE } from '@/shared/lib/timeSpan.ts'

const DAY = 24 * 60
const MAX_DAYS = 2400
const offsetAt = (minute: number) => -new Date(minute * MINUTE).getTimezoneOffset()

/**
 * The server has no zone database. Sample each UTC day, locating a change to the minute
 * only when its ends differ. Pace needs the whole history, back to the store's epoch.
 * A future address adds only the requested days, bounded even before the server checks it.
 */
export function volumeDays(days: { from: string; to: string }, now: Date) {
  const { from, to } = days
  const utcOffset = -dayFrom(from).getTimezoneOffset()
  let offset = offsetAt(0)
  const changes = [`0:${offset}`]
  const scan = (start: number, stop: number) => {
    for (let at = start; at <= stop; at += DAY) {
      const next = offsetAt(at)
      if (next === offset) continue
      let low = at - DAY
      let high = at
      while (low + 1 < high) {
        const mid = Math.floor((low + high) / 2)
        if (offsetAt(mid) === offset) low = mid
        else high = mid
      }
      changes.push(`${high}:${next}`)
      offset = next
    }
  }
  const tomorrow = (Math.floor(now.getTime() / (MINUTE * DAY)) + 1) * DAY
  scan(DAY, tomorrow)
  const first = Date.parse(from) / MINUTE
  const last = Math.min(Date.parse(to) / MINUTE, first + MAX_DAYS * DAY)
  scan(Math.max(tomorrow + DAY, first - DAY), last + DAY)
  return { from, to, utcOffset, dayOffsets: changes.length > 1 ? changes.join(',') : undefined }
}
