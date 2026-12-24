/**
 * The rail with its list of work going on now, mounted as the shell mounts it, and the ways
 * its specs read the rows: by the item's reference or the session's name, in drawn order.
 */
import { h } from 'vue'
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'

import AppNav from '@/widgets/app-nav/components/AppNav.vue'

import type { LiveFrame } from '@/shared/api/liveFrameModel.ts'
import { planningSpaceRoute, planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import { OFFLINE_MODULE_FALLBACK } from '@/shared/api/platformModules.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'
import { tooltipOf } from '@/shared/ui/tooltipAnchors.ts'

import { inShell } from './openActionHarness.ts'

export const SCOPE = '123e4567-e89b-42d3-a456-426614174000'
const planning = {
  icon_key: 'board',
  module_id: 'planning',
  navigation_group: 'work',
  title_key: 'platform.modules.planning',
} as ModuleManifest

function target(place: { key: string; reference: string | null }) {
  if (place.reference === null) return null
  return planningTargetRoute({
    space_ref: { data_scope_id: SCOPE, space_key: place.key },
    reference: place.reference,
    writable: true,
  })
}

const mounted: { unmount: () => void }[] = []

/** The full list of destinations, with a board for each space even when none of its rows show. */
export function mountRail(connection: 'connecting' | 'live' | 'reconnecting', paired = false) {
  const wrapper = mount(AppNav, {
    attachTo: document.body,
    props: {
      active: 'planning',
      connection,
      liveTarget: (place: Parameters<typeof target>[0]) =>
        target(place) ?? planningSpaceRoute({ data_scope_id: SCOPE, space_key: place.key }),
      modules: OFFLINE_MODULE_FALLBACK,
      paired,
    },
    global: {
      plugins: [createI18n({ legacy: false, locale: 'en', messages, pluralRules })],
    },
  })
  mounted.push(wrapper)
  return wrapper
}

/** Unmount every rail a spec mounted, so their rows let go of the list's one clock. */
export function unmountRails() {
  for (const wrapper of mounted.splice(0)) wrapper.unmount()
}

const railProps = { active: 'planning', modules: [planning], liveTarget: target } as const
const railGlobal = (locale: 'en' | 'ru') => ({
  plugins: [
    createI18n({
      legacy: false,
      locale,
      fallbackLocale: 'en',
      messages,
      pluralRules,
      datetimeFormats: {
        en: { day: { month: 'short', day: '2-digit' } },
        ru: { day: { month: 'short', day: '2-digit' } },
      },
    }),
  ],
})

/** The rail over a frame, in a language, with a card on show if one is named. */
export function rail(frame: LiveFrame | null, locale: 'en' | 'ru' = 'en', shown = null as never) {
  const store = useLiveWorkStore()
  if (frame) store.accept(frame)
  const wrapper = mount(AppNav, {
    attachTo: document.body,
    props: { ...railProps, liveShown: shown },
    global: railGlobal(locale),
  })
  mounted.push(wrapper)
  return { store, wrapper }
}

/** The same rail beside the shell's one panel, which a press on a session can go on in. */
export function shellRail(frame: LiveFrame) {
  const store = useLiveWorkStore()
  store.accept(frame)
  const shell = mount(
    inShell(() => h(AppNav, railProps)),
    { attachTo: document.body, global: railGlobal('en') },
  )
  mounted.push(shell)
  return { store, wrapper: shell.getComponent(AppNav) }
}

export type Rail = Pick<ReturnType<typeof rail>['wrapper'], 'findAll'>

/**
 * The hint a row shows beside the rail: its lead's, the mark of its state, which stands in the
 * row's link so that focus on the link shows it (`NavWorkRow`).
 */
export function hintOf(row: Element) {
  const lead = row.querySelector('.nav-row-link .nav-row-lead')
  return lead ? tooltipOf(lead)?.text : undefined
}

/** The rows of the rail's list, as elements, in the order it draws them. */
const rowsOf = (wrapper: Rail, within = '.nav-work-list') =>
  wrapper.findAll(`${within} .nav-row`).map((each) => each.element as HTMLElement)

/** What each row of the list is: an item's reference, or a session's title. */
export const drawn = (wrapper: Rail, within = '.nav-work-list') =>
  rowsOf(wrapper, within).map(
    (each) =>
      each.querySelector('a.nav-row-link')?.getAttribute('aria-label')?.split(' ')[0] ??
      each.querySelector('.nav-row-title')?.textContent,
  )

/** An item's row by its reference, or a session's row by its title. */
export function row(wrapper: Rail, name: string, within = '.nav-work-list'): HTMLElement {
  const found = rowsOf(wrapper, within).find(
    (each) =>
      each.querySelector('a.nav-row-link')?.getAttribute('aria-label')?.startsWith(`${name} `) ||
      each.querySelector('.nav-row-title')?.textContent === name,
  )
  if (!found) throw new Error(`no row ${name}`)
  return found
}

/** The line under a row's title as it reads, each dot between two spaces, without its agents. */
export function detailOf(element: Element) {
  const line = element.querySelector('.nav-row-detail')?.cloneNode(true)
  if (!(line instanceof Element)) return null
  line.querySelector('.nav-row-meta')?.remove()
  return line.textContent.replaceAll(/\s*·\s*/gu, ' · ')
}

/** The rail kept folded to its 64px strip, with 260px as the width it opens to. */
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
