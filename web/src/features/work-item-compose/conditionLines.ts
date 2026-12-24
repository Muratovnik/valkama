/**
 * The conditions an item is given, read from the lines they are typed or pasted in: a line is
 * a condition, an empty one is none, and a list's mark at its start (`-`, `*`, `+`, `•`, `1.`,
 * with or without a `[ ]`) is how the list was written and no part of what it says.
 */
import { MAX_STEP_TEXT, MAX_STEPS } from '@/shared/api/planningRecordRules.ts'
import { codePoints, overLimit } from '@/shared/lib/textLimit.ts'

const MARK = /^(?:(?:[-*+•]|\d{1,3}[.)])(?=\s|$)\s*)?(?:\[[ xX]?\](?=\s|$)\s*)?/u

type ConditionIssue =
  | { kind: 'long'; line: number; max: number; over: number }
  | { kind: 'many'; max: number; over: number }

export interface ConditionLines {
  conditions: string[]
  /** What the server would refuse, the first of it; none while they can be sent. */
  issue: ConditionIssue | null
}

/** `room` is how many conditions the item can still take: all the server holds, for a new one. */
export function conditionLines(text: string, room = MAX_STEPS): ConditionLines {
  const lines = text
    .split(/\r?\n/u)
    .map((line, index) => ({ line: index + 1, text: line.trim().replace(MARK, '') }))
    .filter((one) => one.text !== '')
  const conditions = lines.map((one) => one.text)
  const long = lines.find((one) => overLimit(one.text, MAX_STEP_TEXT))
  if (long) {
    const over = codePoints(long.text) - MAX_STEP_TEXT
    return { conditions, issue: { kind: 'long', line: long.line, max: MAX_STEP_TEXT, over } }
  }
  const over = conditions.length - room
  return { conditions, issue: over > 0 ? { kind: 'many', max: MAX_STEPS, over } : null }
}
