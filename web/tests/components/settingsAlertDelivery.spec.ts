import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { answerIn } from '../support/failureAnswer.ts'
import {
  mountAlerts,
  serve,
  STATUS_READY,
  statusOf,
  TRIAL_SHOWN,
  WINDOWS_READY,
} from '../support/settingsAlerts.ts'
import type { Answer } from '../support/settingsAlerts.ts'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('SettingsAlerts readiness', () => {
  it('turns a status it cannot read into a failed check, not an empty row', async () => {
    serve({ status: () => ({ body: { shortcut: true } }) })
    const wrapper = await mountAlerts()
    const readiness = wrapper.get('.settings-alerts-readiness')
    expect(readiness.text()).toContain('The check failed')
    expect(readiness.find('[data-state="degraded"]').exists()).toBe(true)
  })

  it('keeps the last answer on screen while it reads again when the window comes back', async () => {
    const answers = [
      {
        body: statusOf(true, { state: 'disabled-for-application', setting: 1, reason: null }),
      },
      { body: STATUS_READY },
    ]
    const { calls } = serve({ status: () => answers.shift() ?? { body: STATUS_READY } })
    const wrapper = await mountAlerts()
    expect(wrapper.get('.settings-alerts-readiness').text()).toContain(
      'Windows turned off Valkama notifications',
    )

    window.dispatchEvent(new Event('focus'))
    expect(wrapper.get('.settings-alerts-readiness').text()).toContain(
      'Windows turned off Valkama notifications',
    )
    await flushPromises()
    expect(wrapper.get('.settings-alerts-readiness').text()).toContain('Ready')
    expect(calls.filter((call) => call === 'GET /api/alerts/status')).toHaveLength(2)
  })

  it('reads again on request, and the button that asked stays for the focus on it', async () => {
    serve({ status: () => ({ body: statusOf(false) }) })
    const wrapper = await mountAlerts()
    expect(wrapper.get('.settings-alerts-readiness').text()).toContain('No Valkama shortcut')
    const again = wrapper.get<HTMLButtonElement>('.settings-alerts-recheck')
    again.element.focus()

    serve()
    await again.trigger('click')
    await flushPromises()

    expect(wrapper.get('.settings-alerts-readiness').text()).toContain('Ready')
    expect(document.activeElement).toBe(again.element)
  })
})

const testButton = (wrapper: Awaited<ReturnType<typeof mountAlerts>>) =>
  wrapper.get<HTMLButtonElement>('.settings-alerts-test')

describe('SettingsAlerts test notification', () => {
  it('blocks a second send while it waits, without letting go of the keyboard focus', async () => {
    const { calls, held } = serve({ holdTest: true })
    const wrapper = await mountAlerts()
    const button = testButton(wrapper)
    button.element.focus()

    await button.trigger('click')
    await flushPromises()
    expect(button.attributes('aria-disabled')).toBe('true')
    expect(button.element.disabled).toBe(false)
    expect(document.activeElement).toBe(button.element)
    expect(button.text()).toBe('Sending…')

    await button.trigger('click')
    await flushPromises()
    expect(calls.filter((call) => call === 'POST /api/alerts/test')).toHaveLength(1)

    held[0]?.release()
    await flushPromises()
    expect(button.attributes('aria-disabled')).toBeUndefined()
    expect(wrapper.get('[role="status"].settings-alerts-detail').text()).toContain('Do Not Disturb')
  })

  it('says why Windows refused, and reads the readiness again', async () => {
    const { calls } = serve({
      test: () => ({
        body: { state: 'disabled-by-group-policy', setting: 3, reason: null, shown: false },
      }),
    })
    const wrapper = await mountAlerts()

    await testButton(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.get('.settings-alerts-failure').text()).toContain(
      'Notifications are off by policy: A Windows group policy turned them off.',
    )
    expect(wrapper.find('[role="status"].settings-alerts-detail').exists()).toBe(false)
    expect(calls.filter((call) => call === 'GET /api/alerts/status')).toHaveLength(2)
  })

  it('does not call a test sent when its helper did not start', async () => {
    serve({ test: () => ({ body: { ...WINDOWS_READY, shown: false } }) })
    const wrapper = await mountAlerts()

    await testButton(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.find('[role="status"].settings-alerts-detail').exists()).toBe(false)
    expect(wrapper.get('.settings-alerts-failure').text()).toContain(
      'The notification did not start.',
    )
  })

  it('names the reason a failed check gave, and the refusal the server gave', async () => {
    const answers: Answer[] = [
      {
        body: {
          state: 'unavailable',
          setting: null,
          reason: 'csc.exe was not found',
          shown: false,
        },
      },
      { body: { error: { code: 'refused', message: 'no desktop session' } }, status: 503 },
    ]
    serve({ test: () => answers.shift() ?? { body: TRIAL_SHOWN } })
    const wrapper = await mountAlerts()

    await testButton(wrapper).trigger('click')
    await flushPromises()
    expect(wrapper.get('.settings-alerts-failure').text()).toBe(
      'The check failed: Windows could not be asked about notifications.',
    )
    expect(answerIn(wrapper)).toBe('csc.exe was not found')
    // A mark beside the words, so the failure is not told from a detail by its colour alone.
    expect(wrapper.get('[role="alert"].settings-alerts-failure').find('svg').exists()).toBe(true)

    await testButton(wrapper).trigger('click')
    await flushPromises()
    expect(wrapper.get('.settings-alerts-failure').text()).toBe(
      'The check failed: The service refused this action',
    )
    expect(answerIn(wrapper)).toBe('no desktop session')
  })
})
