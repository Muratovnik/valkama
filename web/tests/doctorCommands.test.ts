/**
 * A finding's command stands on its own line, never inside its words (`DESIGN.md`, Settings).
 * The words are the catalog's, in both languages, so a command written into one of them, where
 * it cannot be copied by a press, fails here.
 */
import { describe, expect, it } from 'vitest'

import { doctorCommand } from '@/pages/settings/utils/doctorCommands.ts'

import type { DoctorCheck } from '@/shared/api/doctorApi.ts'
import { messages } from '@/shared/i18n/index.ts'

type Parameters = DoctorCheck['presentation']['parameters']

const commandOf = (code: string, parameters: Parameters = {}) =>
  doctorCommand({
    detail: 'Raw detail',
    fix: '',
    id: 'check',
    presentation: { code, parameters },
    status: 'warn',
    title: 'Raw title',
  })

/** A program's name followed by what it is told to do, or a slash command of a client. */
const COMMAND = /\b(?:git|npm|python|valkama) [a-z-]+|(?:^|\s)\/[a-z]+\b|\.ps1\b/u

/** What names a command the reader does not run: it is what the client's hooks run. */
const NAMES_ONE = new Set(['hook-last-event-none'])

const fixes = (['en', 'ru'] as const).flatMap((locale) =>
  Object.entries(messages[locale].health.finding as Record<string, object>).flatMap(
    ([code, words]) =>
      'fix' in words && typeof words.fix === 'string' ? [{ code, fix: words.fix, locale }] : [],
  ),
)

describe('the command of a finding', () => {
  it('is never written into the words of its fix', () => {
    expect(COMMAND.test('Выполните valkama launcher install.')).toBe(true)
    expect(COMMAND.test('Sign in with /login again.')).toBe(true)
    expect(fixes.filter(({ locale }) => locale === 'ru').length).toBeGreaterThan(40)
    const inline = fixes.filter(({ fix }) => COMMAND.test(fix)).map(({ code }) => code)
    expect(new Set(inline)).toEqual(NAMES_ONE)
  })

  it('stands under every fix that sends the reader to it', () => {
    const parameters: Record<string, Parameters> = {
      'commit-hook-disabled': { names: 'first-hook, second-hook' },
      'store-schema-migration': { command: 'valkama migrate 3.2' },
    }
    const sent = fixes.filter(({ fix }) =>
      /command below|командой ниже|команд[ау] ниже/iu.test(fix),
    )
    expect(sent.length).toBeGreaterThan(20)
    for (const { code } of sent)
      expect(commandOf(code, parameters[code] ?? { client: 'codex' }), code).not.toBe('')
  })

  it('takes from a report only what reads as the command it should be', () => {
    expect(commandOf('commit-hook-disabled', { names: 'first-hook, second-hook' })).toBe(
      'git config --global --unset hook.first-hook.enabled; git config --global --unset hook.second-hook.enabled',
    )
    expect(commandOf('commit-hook-disabled', { names: 'x; other' })).toBe('')
    expect(commandOf('store-schema-migration', { command: 'valkama migrate work-model' })).toBe(
      'valkama migrate work-model',
    )
    expect(commandOf('store-schema-migration', { command: 'other migrate; more' })).toBe('')
    expect(commandOf('skill-drifted', { client: 'claude' })).toBe(
      'valkama skill install --client claude --force',
    )
    expect(commandOf('skill-drifted', { client: 'claude --extra' })).toBe('')
    expect(commandOf('constructor')).toBe('')
  })
})
