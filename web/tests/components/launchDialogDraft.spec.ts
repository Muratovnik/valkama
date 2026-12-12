import { createI18n } from 'vue-i18n'

import { mount } from '@vue/test-utils'
import { expect, it } from 'vitest'

import LaunchDialog from '@/features/work-item-launch/LaunchDialog.vue'

import { validateCapabilities } from '@/shared/api/executionModel.ts'
import { messages } from '@/shared/i18n/index.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

import { executionCapabilities } from '../browser/executionFixtures.ts'
import { present } from '../support/present.ts'

it.each(['C:/projects/custom', ''])(
  'keeps the entered directory and instruction when options arrive (directory %j)',
  async (directory) => {
    const wrapper = mount(LaunchDialog, {
      props: {
        busy: false,
        capabilities: null,
        error: '',
        open: true,
        reference: 'MAIN-12',
        repo: '',
        title: 'Wire a repeatable check',
      },
      global: {
        plugins: [createI18n({ legacy: false, locale: 'en', messages })],
        stubs: { DialogFrame: { template: '<div><slot /><slot name="footer" /></div>' } },
      },
    })
    function field(label: string) {
      return present(
        wrapper.findAllComponents(VTextInput).find((input) => input.props('label') === label),
        label,
      )
    }
    const repo = field(messages.en.launch.repo)
    const prompt = field(messages.en.launch.prompt)
    const instruction = 'Keep the local build repeatable.'
    await repo.get('input').setValue('C:/projects/draft')
    await repo.get('input').setValue(directory)
    await prompt.get('textarea').setValue(instruction)

    const capabilities = validateCapabilities(executionCapabilities)
    await wrapper.setProps({ capabilities, repo: capabilities.repository })
    expect(repo.props('modelValue')).toBe(directory)
    expect(prompt.props('modelValue')).toBe(instruction)
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBe(
      directory ? undefined : '',
    )

    wrapper.getComponent(DialogFrame).vm.$emit('submit')
    expect(wrapper.emitted('submit')).toEqual(
      directory
        ? [[expect.objectContaining({ client: 'claude', repo: directory, prompt: instruction })]]
        : undefined,
    )
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    expect(repo.props('modelValue')).toBe(capabilities.repository)
    expect(prompt.props('modelValue')).toBe('')
    wrapper.unmount()
  },
)
