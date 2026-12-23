/**
 * What a press that opens a session does, whatever is pressed: the session button
 * (`OpenAction`) or a row that stands for a session. It plans at the press: one action
 * runs at once, and a plan that takes more or leads with an explanation is handed to
 * `OpenPanel`, as is an app that answers with a next step. What came of it is said in the
 * shell's status region. While it works it is busy, and a second press is not taken.
 */
import { inject, provide, ref, shallowRef } from 'vue'
import type { InjectionKey, Ref, ShallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { useOpenNotice } from '@/features/session-open/openNotice.ts'
import { prepareOpen } from '@/features/session-open/openPlan.ts'
import type { OpenAction, OpenTarget, Outcome, Refusal } from '@/features/session-open/openPlan.ts'
import { heardOfSession } from '@/features/session-open/openPreview.ts'
import { outcomeKind, outcomeWords } from '@/features/session-open/placeWords.ts'

import type { PlanOpens } from '@/shared/api/openPlanModel.ts'

/** What `OpenPanel` is opened with. */
export interface OpenPanelState {
  actions: readonly OpenAction[]
  /** Whose session it is, as the surface that was pressed prints it. */
  context: string
  notice: Refusal | null
  offer: OpenAction | null
  opens: PlanOpens | null
  /** The panel carried an action out, or the person closed it after one. */
  report: (outcome: Outcome) => void
}

export interface OpenPress {
  busy: Ref<boolean>
  press: () => Promise<void>
}

const OPEN_PANEL: InjectionKey<ShallowRef<OpenPanelState | null>> = Symbol('open-panel')

/**
 * The window's one panel. A press comes from a card that closes under it or from a row the next
 * refresh drops, and a panel either of them held would go with it, mid-step and with the focus
 * in it; so the shell holds it (`OpenPanelHost`).
 */
export function provideOpenPanel(): ShallowRef<OpenPanelState | null> {
  const panel = shallowRef<OpenPanelState | null>(null)
  provide(OPEN_PANEL, panel)
  return panel
}

export const useOpenPanel = () => inject(OPEN_PANEL, () => shallowRef(null), true)

/**
 * A press on a session: `target` is read at the press, and `name` is who the status
 * region says it opened, as the surface prints that session.
 */
export function useOpenPress(target: () => OpenTarget, name: () => string): OpenPress {
  const { t } = useI18n()
  const say = useOpenNotice()
  const busy = ref(false)
  const panel = useOpenPanel()

  function report(outcome: Outcome) {
    say(outcomeWords(t, outcome, { kind: 'session', name: name() }), outcomeKind(outcome))
    const chosen = target()
    if (outcome.status === 'refused' && chosen.kind === 'session') heardOfSession(chosen.session)
  }

  const show = (state: Omit<OpenPanelState, 'context' | 'report'>) => {
    panel.value = { ...state, context: name(), report }
  }

  /** What came of a single action: done, or a panel where it says more can be done. */
  function answeredByTheFirst(outcome: Outcome) {
    const offer = 'offer' in outcome ? (outcome.offer ?? null) : null
    if (outcome.status === 'next')
      show({ actions: [outcome.next], notice: outcome.notice, offer, opens: outcome.opens })
    else if (outcome.status === 'refused' && offer)
      show({ actions: [], notice: outcome.refusal, offer, opens: outcome.opens ?? null })
    else report(outcome)
  }

  async function press() {
    if (busy.value) return
    busy.value = true
    try {
      const { actions, notice, offer, plan } = await prepareOpen(target())
      const [first] = actions
      if (actions.length > 1 || (first && notice) || offer)
        show({ actions, notice, offer, opens: plan?.opens ?? null })
      else if (first) answeredByTheFirst(await first.run())
      else report({ status: 'refused', refusal: notice ?? { reason: 'no-session' } })
    } finally {
      busy.value = false
    }
  }

  return { busy, press }
}
