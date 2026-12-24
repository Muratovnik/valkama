/**
 * What the specs of the session button share: the server's plan and the session's name, the
 * outside world (the window, the status region) as doubles, and the button mounted as a card
 * mounts it, inside the shell that holds the one panel a press can go on in.
 */
import { createPinia } from 'pinia'
import { defineComponent, h } from 'vue'
import type { VNode } from 'vue'

import { mount } from '@vue/test-utils'
import { vi } from 'vitest'

import OpenAction from '@/features/session-open/OpenAction.vue'
import { provideOpenNotice } from '@/features/session-open/openNotice.ts'
import OpenPanelHost from '@/features/session-open/OpenPanelHost.vue'
import { provideOpenPanel } from '@/features/session-open/openPress.ts'

import type { Executor } from '@/shared/api/executorModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { knownSession } from '@/shared/lib/sessionNames.ts'

import { namedSession, sessionNamesAnswer } from './sessionNames.ts'

export const SESSION = '6f1c2a8e-0000-4000-8000-000000000001'
export const FOLDER_LINK = 'vscode://file/C:/work/example-project'
export const SESSION_LINK = `vscode://anthropic.claude-code/open?session=${SESSION}`
export const DESKTOP_LINK = 'claude://code/continue?session=local_1'
/** The title its client gave the session, which the status region and the panel say. */
export const NAME = 'Nightly export'

export const vscode = { opened_in: 'ide', opened_host: 'vscode' } as const
export const desktop = { opened_in: 'app', opened_host: 'claude-desktop' } as const
export const terminal = { opened_in: 'terminal', opened_host: '' } as const
export const nowhere = { opened_in: '', opened_host: '' } as const

interface Place {
  opened_host: string
  opened_in: string
}

export function executor(place: Place, state: Executor['state'] = 'ended'): Executor {
  return { session: SESSION, agent: null, family: 'claude', state, ...place } as Executor
}

export function plan(
  place: Place & { first_open?: boolean; source?: string },
  opens: (Place & { source: string; missed?: string }) | null,
  steps: unknown[],
  state = 'ended',
) {
  return {
    target: { kind: 'session', session: SESSION, agent: '' },
    surface: 'browser',
    client: 'claude',
    state,
    place: { source: 'recorded', first_open: false, ...place },
    opens: opens && { missed: '', ...opens },
    one_action: steps.length === 1,
    steps,
  }
}

export const windowSteps = [
  { kind: 'focus-folder', ide: 'vscode', folder: 'C:\\work\\example-project', link: FOLDER_LINK },
  { kind: 'open-link', scheme: 'vscode', link: SESSION_LINK },
]
export const desktopStep = { kind: 'open-link', scheme: 'claude', link: DESKTOP_LINK }

export const say = vi.fn()
export const opened = vi.fn()

/** The plan's reads, answered in turn; the session's name is answered apart and not counted. */
export function answerPlans(...bodies: unknown[]) {
  const reads = vi.fn(async (..._request: Parameters<typeof fetch>) => {
    const body = bodies.length > 1 ? bodies.shift() : bodies[0]
    return new Response(JSON.stringify(body), { status: 200 })
  })
  vi.stubGlobal('fetch', async (...request: Parameters<typeof fetch>) =>
    String(request[0]).startsWith('/api/planning/sessions')
      ? sessionNamesAnswer([namedSession(SESSION, { title: NAME })])
      : reads(...request),
  )
  return reads
}

/** What the shell gives a surface: where a press says what came of it, and the one panel. */
export const inShell = (surface: () => VNode) =>
  defineComponent({
    setup() {
      provideOpenNotice(say)
      provideOpenPanel()
    },
    render() {
      return h('div', [surface(), h(OpenPanelHost)])
    },
  })

export function mountAction(
  props: Partial<InstanceType<typeof OpenAction>['$props']> = {},
  locale: 'en' | 'ru' = 'en',
) {
  // The surface that draws the button names its session, so the name is asked for with it.
  const surface = () => {
    knownSession(SESSION)
    return h(OpenAction, { session: SESSION, family: 'claude', ...props })
  }
  return mount(inShell(surface), {
    attachTo: document.body,
    global: { plugins: [createPinia(), createAppI18n(locale)] },
  })
}

export function buttonNamed(name: string) {
  const found = [...document.querySelectorAll('button')].find(
    (node) => node.textContent?.trim() === name,
  )
  if (!found) throw new Error(`no button "${name}"`)
  return found
}

export function resetOutsideWorld() {
  localStorage.clear()
  // No check of diagnostics is due, so the rail asks for none.
  localStorage.setItem('valkama-diagnostics', '{"nextAt":9e15}')
  say.mockReset()
  opened.mockReset()
  vi.spyOn(window, 'open').mockImplementation((...args) => {
    opened(...args)
    return null
  })
}

export function restoreOutsideWorld() {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  Reflect.deleteProperty(window, 'valkamaDesktop')
  document.body.replaceChildren()
}
