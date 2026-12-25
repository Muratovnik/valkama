/**
 * `composedText` bound to the interface's language and the owner's naming of states: a
 * question's prompt, a decision's line, a watch's condition and how it ended, an option's action, what put-off
 * work waits until and a state by its key as the reader sees them, redrawn when either changes. A moment is said as the reader reads one put off until
 * (`usePutOffDay`).
 */
import { useI18n } from 'vue-i18n'

import type { WatchCondition, WatchOutcome, WhatMessage } from '@/shared/api/composedTextModel.ts'
import type { OptionActionLine } from '@/shared/api/optionActionModel.ts'
import type { Checked } from '@/shared/api/outsideConditionModel.ts'
import { promptShown, untilText, whatShown } from '@/shared/lib/composedText.ts'
import type { Say } from '@/shared/lib/composedText.ts'
import { actionLine } from '@/shared/lib/optionActionText.ts'
import { checkedWords } from '@/shared/lib/outsideConditionText.ts'
import { standardState } from '@/shared/lib/stateNames.ts'
import { usePutOffDay } from '@/shared/lib/usePutOffDay.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'
import { watchConditionText } from '@/shared/lib/watchConditionText.ts'
import { watchOutcomeText } from '@/shared/lib/watchOutcomeText.ts'

export function useComposedText() {
  const { t } = useI18n()
  const stateName = useStateName()
  const moment = usePutOffDay()
  const say: Say = (key, values = {}, count) =>
    count === undefined ? t(key, values) : t(key, values, count)
  // A watch on a goal waits for it as a state, though the goal derives it from its work.
  const state = (key: string) =>
    key === 'awaiting_confirmation'
      ? t(`workItem.containerState.${key}`)
      : stateName(standardState(key) ?? { key, name: key })
  return {
    prompt: (request: Parameters<typeof promptShown>[0]) =>
      promptShown(request, say, state, moment),
    what: (decision: { what: string; what_message?: WhatMessage | null }) =>
      whatShown(decision, say, state, moment),
    watch: (condition: WatchCondition) => watchConditionText(condition, say, state, moment),
    outcome: (outcome: WatchOutcome) => watchOutcomeText(outcome, say, state, moment),
    /** How the checks of a waiting condition go, each fact in plain words. */
    checked: (checked: Checked) => checkedWords(checked, say, moment),
    action: (line: OptionActionLine) => actionLine(line, say, state, moment),
    until: (value: string) => untilText(value, say, moment),
    state,
  }
}
