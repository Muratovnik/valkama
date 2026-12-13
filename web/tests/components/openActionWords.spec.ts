/**
 * What a panel's action says: where it leads, standing on its own, since the panel
 * offers the actions one at a time and a later one is read without the one before it.
 * The places are every one a plan's step can name, and the words the dictionary's.
 */
import { describe, expect, it } from 'vitest'

import type { OpenAction } from '@/features/session-open/openPlan.ts'
import { openTip } from '@/features/session-open/openView.ts'
import type { OpenView } from '@/features/session-open/openView.ts'
import { actionWords } from '@/features/session-open/placeWords.ts'

import { i18n } from '@/shared/i18n/index.ts'

const t = i18n.global.t
const FOLDER = 'C:\\work\\example-project'

const nothing: OpenAction['run'] = async () => ({
  status: 'refused',
  refusal: { reason: 'no-session' },
})
const action = (step: Record<string, unknown>): OpenAction => ({
  steps: [step as unknown as OpenAction['steps'][number]],
  run: nothing,
})
const link = (scheme: string) => action({ kind: 'open-link', scheme, link: `${scheme}://x` })

describe('an action of the panel', () => {
  it('names where it leads, for every place a step can name', () => {
    const editors = {
      'vscode': 'VS Code',
      'vscode-insiders': 'VS Code Insiders',
      'cursor': 'Cursor',
      'windsurf': 'Windsurf',
    }
    for (const [ide, word] of Object.entries(editors)) {
      const folder = action({ kind: 'focus-folder', ide, folder: FOLDER })
      expect(actionWords(t, folder)).toBe(`Open the project window in ${word}`)
      expect(actionWords(t, action({ kind: 'open-file', ide, path: FOLDER }))).toBe(
        `Open the file in ${word}`,
      )
      expect(actionWords(t, link(ide))).toBe(`Open the session in ${word}`)
    }
    expect(actionWords(t, link('claude'))).toBe('Open the session in Claude Desktop')
    expect(actionWords(t, link('codex'))).toBe('Open the session in Codex')
    expect(actionWords(t, link('claude-cli'))).toBe('Open the session in a terminal')
    expect(actionWords(t, action({ kind: 'resume-in-terminal' }))).toBe('Resume in a terminal')
    expect(actionWords(t, action({ kind: 'desktop-resume' }))).toBe('Open in Claude Desktop')
    expect(actionWords(t, action({ kind: 'copy', text: 'claude --resume x' }))).toBe(
      'Copy the command',
    )
    // The app's own opening names no step: it is the opening itself.
    expect(actionWords(t, { steps: [], run: nothing })).toBe('Open session')
    i18n.global.locale.value = 'ru'
    try {
      expect(actionWords(t, action({ kind: 'focus-folder', ide: 'cursor', folder: FOLDER }))).toBe(
        'Открыть окно проекта в Cursor',
      )
      expect(actionWords(t, link('claude-cli'))).toBe('Открыть сессию в терминале')
    } finally {
      i18n.global.locale.value = 'en'
    }
  })
})

/** A session that opens in an editor, as the button's view says it. */
const inEditor: OpenView = {
  hint: '',
  missing: '',
  place: 'vscode',
  pressable: true,
  running: false,
  setting: false,
  state: '',
  text: 'VS Code',
  where: 'in VS Code',
}

// Focus on the button shows its own hint, never the hints of the signs beside its name, so
// the hint says what those signs say: the client and the setting reached no keyboard reader.
describe('a button’s hint', () => {
  it('says what a press does, and under it the client, the state and the setting', () => {
    expect(openTip(t, inEditor, {})).toEqual({ text: 'Open in VS Code', note: '' })
    expect(openTip(t, { ...inEditor, setting: true }, { client: 'claude' })).toEqual({
      text: 'Open in VS Code',
      note: 'Claude Code · by your setting',
    })
    const running = { ...inEditor, running: true, state: 'running' }
    expect(openTip(t, running, { client: 'codex' })).toEqual({
      text: 'Show what can be done',
      note: 'Codex · running in VS Code',
    })
  })

  it('only names Codex once when the app is itself the destination', () => {
    const view = {
      ...inEditor,
      place: 'codex-app',
      text: 'Codex',
      where: 'in Codex',
      state: 'running',
    }
    expect(openTip(t, view, { client: 'codex' })).toEqual({ text: 'Open in Codex', note: '' })
    expect(openTip(t, view, { client: 'codex', name: 'codex' })).toEqual({
      text: 'Open in the app',
      note: '',
    })
    expect(openTip(t, { ...view, setting: true }, { client: 'codex' }).note).toBe('by your setting')
    i18n.global.locale.value = 'ru'
    try {
      expect(openTip(t, { ...view, where: 'в Codex' }, { client: 'codex' })).toEqual({
        text: 'Открыть в Codex',
        note: '',
      })
    } finally {
      i18n.global.locale.value = 'en'
    }
  })

  it('is the signs’ line alone on a button that says its action', () => {
    const plain = { ...inEditor, place: '', text: '', where: '', setting: true }
    expect(openTip(t, plain, { action: 'Resume', client: 'claude' })).toEqual({
      text: 'Claude Code · by your setting',
      note: '',
    })
    // The present control: a button that names a holder says what a press does.
    expect(openTip(t, plain, { client: 'claude' })).toEqual({
      text: 'Open the session',
      note: 'Claude Code · by your setting',
    })
  })
})
