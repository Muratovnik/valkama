/**
 * What a session's button says before any click: where the session opens, in what
 * state, and why when the reader could not guess. The server's plan is the answer, because
 * it alone knows where the session was last open, what is installed here and whether a client
 * still keeps the session; until it has come only the owner's own setting is said. A click
 * still plans for itself.
 *
 * | The plan says | The button says | A press |
 * | --- | --- | --- |
 * | a place that opens | «Открыть в …» | opens it |
 * | no place known | the place it falls back to, and why | opens there |
 * | the owner's "always open in" | the place, and that a setting chose it | opens there |
 * | running in a terminal | «Показать, что можно сделать» | shows why, and where to look |
 * | running with no window | «Без окна · идёт» | is no button |
 * | a client that lost it, or anything else that opens nothing | why, in the quiet ink | is no button |
 */

import { planRefusal } from '@/features/session-open/openPlan.ts'
import type { Refusal } from '@/features/session-open/openPlan.ts'
import { placeKey, refusalWords, whereWords } from '@/features/session-open/placeWords.ts'
import type { PlaceName, Translate } from '@/features/session-open/placeWords.ts'

import type { OpenPlace, OpenPlan } from '@/shared/api/openPlanModel.ts'
import type { AlwaysChoice } from '@/shared/lib/settings.ts'

export interface OpenFacts {
  /** The session family's settings, once the family is known. */
  opening?: { always: AlwaysChoice; command?: string } | null
  /** What the server would do now, once it has answered. */
  plan?: OpenPlan | null
}

export interface OpenView {
  /** Why it opens there or does not open; empty where the place says it all. */
  hint: string
  /**
   * The place's name as the server spells it (`vscode`, `terminal`, `custom` for the owner's
   * command), which its glyph is drawn by; empty where `text` names no place.
   */
  place: string
  /** Whether a press does anything. */
  pressable: boolean
  /** A press shows where it runs and what can be done, rather than opening it. */
  running: boolean
  /** The state worth saying beside the place; only running is. */
  state: string
  /** The place's word, or what stands instead of one; empty until something is known. */
  text: string
  /** The phrase for being there, for a sentence; empty until a place is known. */
  where: string
}

const NO_VIEW = {
  hint: '',
  place: '',
  pressable: true,
  running: false,
  state: '',
  text: '',
  where: '',
} satisfies OpenView

function atPlace(t: Translate, place: PlaceName, live: boolean, extra: Partial<OpenView> = {}) {
  const key = placeKey(place)
  return {
    ...NO_VIEW,
    place: key ? place.opened_host || place.opened_in : '',
    state: live ? t('open.state.live') : '',
    text: key ? t(key) : '',
    where: key ? whereWords(t, place) : '',
    ...extra,
  }
}

/** No button: the words instead of a place, and the reason as its hint. */
function stands(text: string, hint: string): OpenView {
  return { ...NO_VIEW, hint, pressable: false, text }
}

/** Short enough to stand where a place's word would. */
function cannotWords(t: Translate, refusal: Refusal): string {
  if (refusal.reason === 'not-installed' && refusal.host)
    return t('open.cannot.not-installed', {
      place: t(placeKey({ opened_in: '', opened_host: refusal.host })),
    })
  return t(`open.cannot.${refusal.reason}`)
}

const PLACE_OF_SETTING: Record<OpenPlace, PlaceName> = {
  'vscode': { opened_in: 'ide', opened_host: 'vscode' },
  'vscode-insiders': { opened_in: 'ide', opened_host: 'vscode-insiders' },
  'cursor': { opened_in: 'ide', opened_host: 'cursor' },
  'windsurf': { opened_in: 'ide', opened_host: 'windsurf' },
  'terminal': { opened_in: 'terminal', opened_host: '' },
  'claude-desktop': { opened_in: 'app', opened_host: 'claude-desktop' },
  'codex-app': { opened_in: 'app', opened_host: 'codex-app' },
}

function bySetting(t: Translate, place: PlaceName, live: boolean): OpenView {
  const where = whereWords(t, place)
  return atPlace(t, place, live, {
    hint: t('open.hint.always', { where }),
  })
}

function fromPlan(t: Translate, plan: OpenPlan, live: boolean): OpenView {
  const explained = plan.steps.some((step) => step.kind === 'explain') ? planRefusal(plan) : null
  const { opens, place } = plan
  // What a press can only explain, whether or not there is somewhere to look at it.
  if (explained?.reason === 'live-in-terminal') {
    const silent = Boolean(explained.silent_since)
    return atPlace(t, place, live, {
      hint: refusalWords(t, explained),
      running: true,
      ...(silent && { state: t('open.state.silent') }),
    })
  }
  if (!opens) {
    const refusal = explained ?? { reason: 'no-session' as const }
    return stands(cannotWords(t, refusal), refusalWords(t, refusal))
  }
  if (opens.source === 'always') return bySetting(t, opens, live)
  const where = whereWords(t, opens)
  if (opens.source === 'fallback') {
    let hint = t('open.hint.elsewhere', { where })
    if (place.source === 'none') hint = t('open.hint.unknown', { where })
    else if (opens.missed)
      hint = t('open.hint.missed', {
        place: t(placeKey({ opened_in: '', opened_host: opens.missed })),
        where,
      })
    return atPlace(t, opens, live, { hint })
  }
  const hint = place.first_open ? t('open.hint.firstOpen') : ''
  return atPlace(t, opens, live, { hint })
}

/** What the owner's own setting says before the plan comes; the plan never takes their command. */
function fromSetting(t: Translate, { opening }: OpenFacts): OpenView {
  if (!opening?.always) return NO_VIEW
  if (opening.always !== 'custom') return bySetting(t, PLACE_OF_SETTING[opening.always], false)
  if (!opening.command?.trim())
    return stands(t('open.settings.custom'), t('open.refused.no-command'))
  return {
    ...NO_VIEW,
    hint: t('open.hint.command'),
    place: 'custom',
    text: t('open.settings.custom'),
  }
}

export function openView(t: Translate, facts: OpenFacts): OpenView {
  const { opening, plan } = facts
  if (!plan) return fromSetting(t, facts)
  if (plan.state === 'gone') return stands(t('open.state.gone'), refusalWords(t, planRefusal(plan)))
  if (plan.state === 'headless')
    return stands(
      `${t('open.place.headless')} · ${t('open.state.live')}`,
      refusalWords(t, { reason: 'live-headless' }),
    )
  if (opening?.always === 'custom') return fromSetting(t, facts)
  return fromPlan(t, plan, plan.state === 'live')
}

/**
 * What a press does, in the button's words: the place it opens, or that it shows what can be
 * done while the session runs where a second copy would harm it. `action` names what is opened
 * where that is not the session the button stands beside.
 */
export function openCaption(t: Translate, view: OpenView, action?: string): string {
  if (view.running) return t('open.tip.running')
  if (view.place === 'custom') return view.text
  if (view.where)
    return action ? `${action} ${view.where}` : t('open.tip.at', { where: view.where })
  return action ?? t('session.open')
}
