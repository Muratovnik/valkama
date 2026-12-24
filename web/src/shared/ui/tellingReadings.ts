import type { StepPoint } from '@/shared/ui/windowGeometry.ts'

/**
 * The readings worth choosing a moment by, with each one's place among them all: the first, the
 * last and each at which the share came to another whole percent. A quota read every minute or two
 * holds over a thousand readings in a week, most of them the one before again, and a list of all
 * of them offered «13:05» several times over. Of the kept ones that go by one moment, the last.
 */
export function tellingReadings(
  readings: readonly StepPoint[],
): { index: number; reading: StepPoint }[] {
  const kept: { index: number; reading: StepPoint }[] = []
  for (const [index, reading] of readings.entries()) {
    const before = kept.at(-1)?.reading
    const moved = !before || Math.round(before.value) !== Math.round(reading.value)
    if (!moved && index < readings.length - 1) continue
    if (before?.timeText === reading.timeText) kept.pop()
    kept.push({ index, reading })
  }
  return kept
}
