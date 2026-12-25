/**
 * The templates a new task's description can start from (`ComposerTemplates`): one for each kind
 * of work, put under what is written and never in its place.
 */
import { h, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import ComposerTemplates from '@/features/work-item-compose/ComposerTemplates.vue'

import { messages } from '@/shared/i18n/index.ts'

import { chooseTemplate, templatesOf } from '../support/composerTemplates.ts'

function over(text: string, locale = 'en') {
  const field = ref(text)
  const wrapper = mount(
    () =>
      h(ComposerTemplates, {
        'modelValue': field.value,
        'disabled': false,
        'onUpdate:modelValue': (now: string) => {
          field.value = now
        },
      }),
    { global: { plugins: [createI18n({ legacy: false, locale, messages })] } },
  )
  return {
    choose: (key: string) => chooseTemplate(wrapper, key),
    field,
    offered: () => templatesOf(wrapper).map((entry) => entry.key),
  }
}

it.each([
  ['en', '## Steps to reproduce', '## Why'],
  ['ru', '## Как воспроизвести', '## Зачем'],
])('replaces one nobody has written in and takes it out again in %s', async (locale, bug, task) => {
  const { choose, field, offered } = over('', locale)
  expect(offered()).toEqual(['task', 'bug', 'improvement', 'goal'])
  await choose('bug')
  expect(field.value).toContain(bug)
  await choose('task')
  expect(field.value).toContain(task)
  expect(field.value).not.toContain(bug)
  await choose('none')
  expect(field.value).toBe('')
  expect(offered()).not.toContain('none')
})

it('stands under what is written, and another under that', async () => {
  const { choose, field, offered } = over('My own words\n')
  await choose('goal')
  expect(field.value).toMatch(/^My own words\n\n## What result is needed\n/u)
  expect(offered()).not.toContain('none')
  await choose('bug')
  expect(field.value).toMatch(
    /^My own words\n\n## What result is needed\n[^]*## Steps to reproduce\n/u,
  )
})
