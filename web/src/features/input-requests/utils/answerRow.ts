import type { KindAnswer } from '@/features/input-requests/utils/questionRecord.ts'

/** How many answers stand as buttons of the row; the rest stand in its menu. */
const ROW = 3

/** The answers of the row as its buttons, and those of its menu with their places among all. */
export function answerRow(answers: readonly KindAnswer[]) {
  return {
    shown: answers.slice(0, ROW),
    more: answers.slice(ROW).map((answer, at) => ({ answer, index: ROW + at })),
  }
}

/**
 * The boxes a step of asking takes among the row's `shown`: the way back stands in the very box
 * that was pressed, and the answer confirms in the next one, or in the one before where it is the
 * last. An answer of the menu was pressed in none, so the way back stands beside the menu, where
 * the hand comes back to, and the answer before it.
 */
export function stepPlaces(asking: number, shown: number) {
  if (asking >= shown) return { back: shown - 1, confirm: shown - 2 }
  return { back: asking, confirm: asking + 1 < shown ? asking + 1 : asking - 1 }
}
