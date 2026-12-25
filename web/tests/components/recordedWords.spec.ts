/**
 * What the history says for the short machine lines of a card's own bookkeeping. The oracle is
 * the shape each line is written in by the server: a claim that ended, a holder taken over, a
 * condition, the list put in place of another, a commit, a check carried past, a goal waiting to
 * be confirmed, a closing summary and who asked for a move.
 */
import { createI18n } from 'vue-i18n'

import { describe, expect, it } from 'vitest'

import { eventWords } from '@/widgets/work-item-inspector/utils/eventWords.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'

const SESSION = '11111111-1111-4111-8111-111111111111'
const OTHER = '22222222-2222-4222-8222-222222222222'
const HASH = 'a1b2c3d4e'.padEnd(40, '0')
const NEXT = 'f6e5d4c3b'.padEnd(40, '1')

const commits = [{ hash: NEXT, subject: 'feat: export the report' }] as unknown as NonNullable<
  WorkItem['commits']
>

type Written = Partial<{ author: string; session: string }>

function said(locale: 'en' | 'ru', action: string, detail: string, by: Written = {}) {
  const { t } = createI18n({ legacy: false, locale, messages, pluralRules }).global
  return eventWords({ action, detail, ...by }, { comments: [], commits, t })
}

describe('the lines of a card’s own bookkeeping', () => {
  it.each([
    [
      'ru',
      'released',
      `session-ended: codex (session ${OTHER})`,
      'сессия завершилась; прежний исполнитель: codex',
    ],
    ['en', 'released', 'lease-expired: codex', 'the claim ran out; it was held by codex'],
    [
      'ru',
      'released',
      `claim-idle: claude (session ${OTHER})`,
      'сутки никто не работал, задача вернулась в очередь; прежний исполнитель: claude',
    ],
    ['ru', 'released', 'codex', 'прежний исполнитель: codex'],
    ['en', 'taken_over', `codex (session ${OTHER})`, 'was held by codex'],
    ['ru', 'checklist_replaced', '1', '1 условие'],
    ['ru', 'checklist_replaced', '5, clarified 1, 2', '5 условий · уточнены: 1, 2'],
    [
      'ru',
      'checklist_replaced',
      '6, added 1a2b3c4d 5e6f7a8b, clarified 1: two are one',
      '6 условий · уточнены: 1 — two are one',
    ],
    [
      'en',
      'checklist_replaced',
      '3, following question 7: two are one change',
      '3 conditions · by your answer — two are one change',
    ],
    ['ru', 'commit_attached', `alpha ${HASH}`, `\`a1b2c3d4e\` alpha`],
    ['ru', 'commit_attached', `alpha ${NEXT}`, `\`f6e5d4c3b\` feat: export the report`],
    [
      'ru',
      'commit_rewritten',
      `alpha ${HASH} -> ${NEXT}`,
      '`a1b2c3d4e` → `f6e5d4c3b` feat: export the report',
    ],
    ['ru', 'overridden', 'checklist; person_spoke', 'есть открытые условия; есть новые ваши слова'],
    ['en', 'overridden', 'checklist; a later check', 'open conditions; a later check'],
    [
      'ru',
      'awaiting_confirmation',
      'moved out MAIN-4, MAIN-5; cancelled MAIN-6; no steps: check it against its description',
      'вынесены: MAIN-4, MAIN-5; отменены: MAIN-6; условий нет: сверить с описанием',
    ],
    ['ru', 'summarized', '{"replaced":true}', 'вместо прежней'],
    ['ru', 'summarized', '{"replaced":false}', ''],
    ['ru', 'accepted', 'assignment; as asked by codex', 'по поручению · по просьбе codex'],
  ] as const)('%s %s «%s» reads «%s»', (locale, action, detail, words) => {
    expect(said(locale, action, detail)).toBe(words)
  })

  it('says nothing of a claim its own holder gave back, by its name or its conversation', () => {
    expect(said('ru', 'released', 'codex', { author: 'codex' })).toBe('')
    expect(said('ru', 'released', `codex (session ${SESSION})`, { session: SESSION })).toBe('')
    expect(said('ru', 'released', `codex (session ${OTHER})`, { session: SESSION })).toBe(
      'прежний исполнитель: codex',
    )
  })

  it('shows a condition by its words and ends one the server cut with an ellipsis', () => {
    expect(said('ru', 'checklist_completed', 'The list is read')).toBe('The list is read')
    expect(
      said('ru', 'checklist_completed', '{"item_id":"step-1","text":"Say \\"done\\" once"}'),
    ).toBe('Say "done" once')
    const cut = 'word '.repeat(24)
    expect(cut).toHaveLength(120)
    expect(said('ru', 'checklist_completed', cut)).toBe(`${cut.trimEnd()}…`)
  })

  it('keeps a line of another shape as recorded', () => {
    for (const [action, detail] of [
      ['checklist_replaced', 'five'],
      ['commit_attached', 'alpha main'],
      ['summarized', 'in words'],
      ['awaiting_confirmation', 'something new'],
    ] as const)
      expect(said('en', action, detail)).toBe(detail)
  })
})
