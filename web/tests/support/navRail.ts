/**
 * The left panel, mounted as the shell mounts it: over the spaces the app names, a live-work frame
 * and beside the one panel a session opens in. With it stand the ways its specs read the rows: a
 * space by its key and a conversation by its name, in drawn order.
 */
import { h, reactive, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'

import AppNav from '@/widgets/app-nav/components/AppNav.vue'

import type { LiveFrame } from '@/shared/api/liveFrameModel.ts'
import { planningSpaceRoute, planningTargetRoute } from '@/shared/api/planningTarget.ts'
import { OFFLINE_MODULE_FALLBACK } from '@/shared/api/platformModules.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'
import { provideSpaceNames } from '@/shared/lib/spaceNames.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'

import { inShell } from './openActionHarness.ts'

const SCOPE = '123e4567-e89b-42d3-a456-426614174000'
export const spaceRef = (space_key: string) => ({ data_scope_id: SCOPE, space_key })

/** Where the shell leads a space's row, or a task's. */
function target(place: { key: string; reference: string | null }) {
  const space_ref = spaceRef(place.key)
  return place.reference === null
    ? planningSpaceRoute(space_ref)
    : planningTargetRoute({ space_ref, reference: place.reference, writable: true })
}

const mounted: { unmount: () => void }[] = []

/** Unmount every panel a spec mounted, so their rows let go of the list's one clock. */
export function unmountRails() {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
}

type PanelProps = Partial<InstanceType<typeof AppNav>['$props']>
export interface PanelOptions extends PanelProps {
  frame?: LiveFrame | null
  locale?: 'en' | 'ru'
  /** The keys of the spaces the app names; `KEY space` is the name of each. */
  spaces?: readonly string[]
}

/** The panel over a frame and the spaces of the app; `set` changes what the shell passes it. */
export function mountRail(options: PanelOptions = {}) {
  const { spaces = ['MAIN'], frame = null, locale = 'en', ...passed } = options
  const store = useLiveWorkStore()
  if (frame) store.accept(frame)
  const props = reactive({
    active: 'planning' as const,
    connection: 'live' as const,
    liveTarget: target,
    modules: OFFLINE_MODULE_FALLBACK,
    ...passed,
  })
  const Shell = inShell(() => h(AppNav, props))
  const shell = mount(
    {
      setup() {
        provideSpaceNames(ref(spaces.map((key) => ({ ...spaceRef(key), name: `${key} space` }))))
      },
      render: () => h(Shell),
    },
    {
      attachTo: document.body,
      global: {
        plugins: [
          createI18n({ legacy: false, locale, fallbackLocale: 'en', messages, pluralRules }),
        ],
      },
    },
  )
  mounted.push(shell)
  const wrapper = shell.getComponent(AppNav)
  return { set: (next: PanelProps) => Object.assign(props, next), store, wrapper }
}

export type Rail = Pick<ReturnType<typeof mountRail>['wrapper'], 'findAll' | 'get'>

/** The keys of the spaces listed, in drawn order. */
export const spacesOf = (wrapper: Rail) =>
  wrapper.findAll('[data-nav-space]').map((row) => row.attributes('data-nav-space'))

/** A space's row by its key. */
export const spaceRow = (wrapper: Rail, key: string) => wrapper.get(`[data-nav-space="${key}"]`)

const SHEET = '[role="dialog"]'
/** The rows of the panel's list, or of the list open over the page, in drawn order. */
const rowsIn = (within: ParentNode) => [
  ...within.querySelectorAll<HTMLElement>('[data-nav-conversation]'),
]
const nameOf = (row: Element) => row.querySelector('[data-part="name"]')?.textContent?.trim() ?? ''
const sheet = () => document.querySelector<HTMLElement>(SHEET)
const list = () => sheet() ?? document.querySelector('[data-nav-conversations]') ?? document.body

/** The names of the conversations listed, in drawn order. */
export const drawn = () => rowsIn(list()).map((row) => nameOf(row))

/** A conversation's row by its name, with what a reader finds in it. */
export function row(name: string) {
  const found = rowsIn(list()).find((each) => nameOf(each) === name)
  const link = found?.querySelector<HTMLElement>('[data-part="name"]')
  if (!found || !link) throw new Error(`no conversation ${name}`)
  return {
    element: found,
    link,
    /** The facts of the line under the name, as they read. */
    line: [...(found.querySelector('[data-part="line"]')?.children ?? [])]
      .map((fact) => fact.textContent?.trim())
      .filter(Boolean),
    menu: found.querySelector<HTMLElement>('[aria-haspopup="menu"]'),
    sign: found.querySelector('.session-sign'),
    task: found.querySelector<HTMLAnchorElement>('a[data-part="task"]'),
  }
}

/** The panel kept folded to its 64px strip, with 260px as the width it opens to. */
export function foldRail() {
  localStorage.setItem('valkama-navigation-width', '64')
  localStorage.setItem('valkama-navigation-width-expanded', '260')
}

/** Every key the page keeps on this device, to show that a press left them as they were. */
export const kept = () =>
  Object.fromEntries(
    Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index) ?? '').map(
      (key) => [key, localStorage.getItem(key)],
    ),
  )

/** The entries of whichever menu is open, as Reka portals it to the end of the page. */
export const menuEntries = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
export const menuWords = () => menuEntries().map((entry) => entry.textContent?.trim())
