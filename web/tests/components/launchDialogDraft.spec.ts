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

function openDialog() {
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
  const submit = () => wrapper.getComponent(DialogFrame).vm.$emit('submit')
  return { wrapper, field, submit }
}

it.each(['C:/projects/custom', ''])(
  'keeps the entered directory and instruction when options arrive (directory %j)',
  async (directory) => {
    const { wrapper, field, submit } = openDialog()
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

    submit()
    expect(wrapper.emitted('submit')).toEqual(
      directory
        ? [[expect.objectContaining({ client: 'claude', repo: directory, prompt: instruction })]]
        : undefined,
    )
    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    expect(repo.props('modelValue')).toBe(directory)
    expect(prompt.props('modelValue')).toBe(instruction)
    await wrapper.setProps({ reference: 'OTHER-72' })
    expect(repo.props('modelValue')).toBe(capabilities.repository)
    expect(prompt.props('modelValue')).toBe('')
  },
)

it.each([64, 65, 120])(
  'submits the entire %i-character model and the indented task',
  async (size) => {
    const { wrapper, field, submit } = openDialog()
    const capabilities = validateCapabilities(executionCapabilities)
    await wrapper.setProps({ capabilities, repo: capabilities.repository })
    const model = 'x'.repeat(size)
    const prompt = '- inspect\n\tif ready:\n    return "готово"\n'
    await field(messages.en.launch.model).get('input').setValue(model)
    await field(messages.en.launch.prompt).get('textarea').setValue(prompt)
    submit()
    expect(wrapper.emitted('submit')).toEqual([[expect.objectContaining({ model, prompt })]])
  },
)

it('keeps an invalid draft visible until the owner corrects it', async () => {
  const { wrapper, field, submit } = openDialog()
  const capabilities = validateCapabilities({ ...executionCapabilities, max_prompt_chars: 12 })
  await wrapper.setProps({ capabilities, repo: capabilities.repository })
  const model = field(messages.en.launch.model).get<HTMLInputElement>('input')
  const task = field(messages.en.launch.prompt).get<HTMLTextAreaElement>('textarea')
  const start = wrapper.get<HTMLButtonElement>('button[type="submit"]')
  // A native maxlength would discard the end of a paste before validation sees it.
  expect(field(messages.en.launch.repo).get('input').attributes('maxlength')).toBeUndefined()
  expect(model.attributes('maxlength')).toBeUndefined()
  expect(task.attributes('maxlength')).toBeUndefined()
  await model.setValue('x'.repeat(121))
  await task.setValue('a'.repeat(13))
  expect(model.element.value).toHaveLength(121)
  expect(task.element.value).toHaveLength(13)
  expect(model.attributes('aria-invalid')).toBe('true')
  expect(task.attributes('aria-invalid')).toBe('true')
  expect(wrapper.text()).toContain('120 characters')
  expect(wrapper.text()).toContain('12 characters')
  expect(start.element.disabled).toBe(true)
  submit()
  expect(wrapper.emitted('submit')).toBeUndefined()

  await model.setValue('-option')
  await task.setValue('line\u{7}break')
  expect(model.attributes('aria-invalid')).toBe('true')
  expect(task.attributes('aria-invalid')).toBe('true')
  expect(wrapper.text()).toContain('position 5')
  submit()
  expect(wrapper.emitted('submit')).toBeUndefined()

  const prompt = `${'a'.repeat(11)}🟢`
  await model.setValue('model-1')
  await task.setValue(prompt)
  expect(start.element.disabled).toBe(false)
  expect(model.attributes('aria-invalid')).toBeUndefined()
  expect(task.attributes('aria-invalid')).toBeUndefined()
  submit()
  expect(wrapper.emitted('submit')).toEqual([
    [expect.objectContaining({ model: 'model-1', prompt })],
  ])
})

it('round trips a full repository path and refuses a longer one before sending', async () => {
  const { wrapper, field, submit } = openDialog()
  const repository = `C:/${'r'.repeat(508)}🟢`
  const capabilities = validateCapabilities({ ...executionCapabilities, repository })
  await wrapper.setProps({ capabilities, repo: capabilities.repository })
  const repo = field(messages.en.launch.repo).get<HTMLInputElement>('input')
  expect(repo.element.value).toBe(repository)
  await repo.setValue(`${repository}x`)
  submit()
  expect(wrapper.emitted('submit')).toBeUndefined()
  expect(repo.attributes('aria-invalid')).toBe('true')
  await repo.setValue(repository)
  submit()
  expect(wrapper.emitted('submit')).toEqual([[expect.objectContaining({ repo: repository })]])
})

it('explains why an unavailable client cannot start an attempt', async () => {
  const { wrapper, submit } = openDialog()
  const capabilities = validateCapabilities({
    ...executionCapabilities,
    drivers: executionCapabilities.drivers.filter((driver) => driver.health === 'unavailable'),
  })
  await wrapper.setProps({ capabilities, repo: capabilities.repository })
  expect(wrapper.text()).toContain('codex is not on PATH')
  expect(wrapper.get<HTMLButtonElement>('button[type="submit"]').element.disabled).toBe(true)
  submit()
  expect(wrapper.emitted('submit')).toBeUndefined()
})
