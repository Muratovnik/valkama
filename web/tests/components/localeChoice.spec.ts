/** The interface's language as the reader chooses it, kept on the device when the device lets it. */
import { defineComponent } from 'vue'
import { useI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { Storage } from 'happy-dom'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

import { useLocaleChoice } from '@/app/composables/useLocaleChoice.ts'

import { createAppI18n } from '@/shared/i18n/index.ts'

const drawsNothing = () => null

function choose(language: string) {
  let shown = ''
  const Host = defineComponent({
    setup() {
      useLocaleChoice()(language)
      shown = useI18n().locale.value
      return drawsNothing
    },
  })
  mount(Host, { global: { plugins: [createAppI18n('en')] } }).unmount()
  return shown
}

beforeEach(() => {
  vi.stubGlobal('localStorage', new Storage())
  document.documentElement.lang = 'en'
})
afterEach(() => vi.unstubAllGlobals())

it('names the language on the page and keeps it on the device', () => {
  expect(choose('ru')).toBe('ru')
  expect(document.documentElement.lang).toBe('ru')
  expect(localStorage.getItem('valkama-locale')).toBe('ru')
})

it('still names the chosen language on the page when storage refuses to keep it', () => {
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => {
    throw new Error('storage is off')
  })
  expect(choose('ru')).toBe('ru')
  expect(document.documentElement.lang).toBe('ru')
})
