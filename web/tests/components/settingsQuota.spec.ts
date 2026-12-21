import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import SettingsQuota from '@/pages/settings/components/SettingsQuota.vue'

import { messages } from '@/shared/i18n/index.ts'

type Answer = { body: unknown; status?: number }

function json({ body, status = 200 }: Answer) {
  return new Response(JSON.stringify(body), { status })
}

/** The listener's quota settings route; a test replaces the answer it is about. */
function serve(
  options: {
    read?: () => Answer | Promise<Answer>
    write?: (body: unknown) => Answer | Promise<Answer>
  } = {},
) {
  const writes: unknown[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => {
      const url = input as string
      const method = init?.method ?? 'GET'
      if (url === '/api/security/bootstrap')
        return json({ body: { session_token: 'x'.repeat(64) } })
      if (url === '/api/quota/settings' && method === 'PUT') {
        const body: unknown = JSON.parse(init?.body as string)
        writes.push(body)
        return json((await options.write?.(body)) ?? { body })
      }
      return url === '/api/quota/settings'
        ? json((await options.read?.()) ?? { body: { poll: false } })
        : new Response('{}', { status: 404 })
    }),
  )
  return { writes }
}

async function mountQuota(locale = 'en', focused = false) {
  const i18n = createI18n({ legacy: false, locale, fallbackLocale: 'en', messages })
  const wrapper = mount(SettingsQuota, {
    props: { focused },
    global: { plugins: [i18n] },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('SettingsQuota', () => {
  it('shows the poll off as the server stores it on a clean install', async () => {
    serve()
    const wrapper = await mountQuota()
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('false')
  })

  // The owner's condition for shipping the source: the warning stands beside the switch.
  it.each([
    ['en', 'The endpoint is undocumented', "Anthropic's terms do not explicitly permit this use"],
    ['ru', 'Эндпоинт не документирован', 'условия Anthropic явно не разрешают такое использование'],
  ])('warns beside the switch that the use is not explicitly permitted (%s)', async (...args) => {
    const [locale, undocumented, terms] = args
    serve()
    const wrapper = await mountQuota(locale)
    const hint = wrapper.get('.settings-row-hint').text()
    expect(hint).toContain(undocumented)
    expect(hint).toContain(terms)
  })

  it.each([true, false])(
    'holds a visible wait for 200 ms, then focuses the deep link destination (read: %s)',
    async (success) => {
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
      let answer!: (result: Answer) => void
      serve({
        read: () =>
          new Promise<Answer>((resolve) => {
            answer = resolve
          }),
      })
      const wrapper = await mountQuota('en', true)
      await vi.advanceTimersByTimeAsync(550)
      expect(wrapper.get('[aria-busy="true"]').text()).toContain('Loading')
      answer(success ? { body: { poll: true } } : { body: {}, status: 503 })
      await flushPromises()
      expect(wrapper.get('[aria-busy="true"]').text()).toContain('Loading')
      await vi.advanceTimersByTimeAsync(150)
      expect(wrapper.find('[aria-busy="true"]').exists()).toBe(false)
      const target = success
        ? wrapper.get('[role="switch"]')
        : wrapper.findAll('button').find((button) => button.text() === 'Retry')
      expect(target).toBeDefined()
      expect(document.activeElement).toBe(target?.element)
    },
  )

  it('leaves focus with the reader who moved to the return button during the read', async () => {
    let answer!: (result: Answer) => void
    serve({
      read: () =>
        new Promise<Answer>((resolve) => {
          answer = resolve
        }),
    })
    const wrapper = await mountQuota('en', true)
    const back = wrapper.get<HTMLButtonElement>('button').element
    back.focus()
    answer({ body: { poll: true } })
    await flushPromises()
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('true')
    expect(document.activeElement).toBe(back)
  })

  it('writes the whole record when the switch is turned on', async () => {
    const { writes } = serve()
    const wrapper = await mountQuota()
    await wrapper.get('[role="switch"]').trigger('click')
    await flushPromises()
    expect(writes).toEqual([{ poll: true }])
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.get('.settings-row-default').text()).toBe('Default: Off')
  })

  it('puts the switch back and says so when the write is refused', async () => {
    serve({ write: () => ({ body: { error: { message: 'refused' } }, status: 500 }) })
    const wrapper = await mountQuota()
    await wrapper.get('[role="switch"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('false')
    expect(wrapper.text()).toContain('Not saved:')
    expect(wrapper.find('.settings-row-default').exists()).toBe(false)
  })

  it('names the recipient, account and usual intervals before the off switch is used', async () => {
    serve()
    const wrapper = await mountQuota()
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('false')
    const hint = wrapper.get('.settings-row-hint').text()
    expect(hint).toContain('Claude Code sign-in')
    expect(hint).toContain('api.anthropic.com')
    expect(hint).toContain('about every 5 minutes')
    expect(hint).toContain('every 15 minutes otherwise')
  })

  it('confirms a write that reached the server despite a lost reply and never repeats the PUT', async () => {
    let poll = false
    const read = vi.fn(() => ({ body: { poll } }))
    const { writes } = serve({
      read,
      write: () => {
        poll = true
        return { body: {}, status: 500 }
      },
    })
    const wrapper = await mountQuota()
    await wrapper.get('[role="switch"]').trigger('click')
    await flushPromises()
    expect(read).toHaveBeenCalledTimes(2)
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.text()).not.toContain('Not saved:')
    wrapper.unmount()
    const again = await mountQuota()
    expect(again.get('[role="switch"]').attributes('aria-checked')).toBe('true')
    expect(again.text()).not.toContain('Not saved:')
    expect(writes).toEqual([{ poll: true }])
  })

  it('retains a refusal across reads until a read confirms the requested value', async () => {
    let poll = false
    const read = vi.fn(() => ({ body: { poll } }))
    const { writes } = serve({ read, write: () => ({ body: {}, status: 403 }) })
    const first = await mountQuota()
    await first.get('[role="switch"]').trigger('click')
    await flushPromises()
    expect(read).toHaveBeenCalledOnce()
    expect(first.text()).toContain('Not saved:')
    first.unmount()
    const second = await mountQuota()
    expect(second.text()).toContain('Not saved:')
    second.unmount()
    poll = true
    const third = await mountQuota()
    expect(third.get('[role="switch"]').attributes('aria-checked')).toBe('true')
    expect(third.text()).not.toContain('Not saved:')
    expect(writes).toEqual([{ poll: true }])
  })

  it('retries an inconclusive read without repeating the write', async () => {
    const read = vi
      .fn<() => Answer>()
      .mockReturnValueOnce({ body: { poll: false } })
      .mockReturnValueOnce({ body: {}, status: 500 })
      .mockReturnValueOnce({ body: { poll: true } })
    const { writes } = serve({
      read,
      write: () => {
        throw new TypeError('Connection lost')
      },
    })
    const wrapper = await mountQuota()
    await wrapper.get('[role="switch"]').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Could not read the quota settings.')
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('true')
    expect(wrapper.text()).not.toContain('Not saved:')
    expect(writes).toEqual([{ poll: true }])
  })

  it('does not replace a later press while checking an uncertain answer', async () => {
    let finish!: (value: Answer) => void
    const read = vi
      .fn<() => Answer | Promise<Answer>>()
      .mockReturnValueOnce({ body: { poll: false } })
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve
          }),
      )
    const write = vi
      .fn<() => Answer>()
      .mockReturnValueOnce({ body: {}, status: 500 })
      .mockReturnValueOnce({ body: { poll: false } })
    const { writes } = serve({ read, write })
    const wrapper = await mountQuota()
    const control = wrapper.get('[role="switch"]')
    await control.trigger('click')
    await flushPromises()
    expect(read).toHaveBeenCalledTimes(2)
    await control.trigger('click')
    expect(control.attributes('aria-checked')).toBe('false')
    finish({ body: { poll: true } })
    await flushPromises()
    expect(control.attributes('aria-checked')).toBe('false')
    expect(wrapper.text()).not.toContain('Not saved:')
    expect(writes).toEqual([{ poll: true }, { poll: false }])
  })

  it.each([true, false])(
    'only the last press can report a save failure (accepted: %s)',
    async (accepted) => {
      let release!: (answer: Answer) => void
      const refusal = { body: { error: { message: 'refused' } }, status: 500 }
      const write = vi
        .fn<(body: unknown) => Promise<Answer>>()
        .mockImplementationOnce(
          () =>
            new Promise((resolve) => {
              release = resolve
            }),
        )
        .mockResolvedValueOnce({ body: { poll: false } })
        .mockResolvedValueOnce(accepted ? { body: { poll: true } } : refusal)
      const { writes } = serve({ write })
      const wrapper = await mountQuota()
      const control = wrapper.get('[role="switch"]')
      await control.trigger('click')
      await control.trigger('click')
      await control.trigger('click')
      await flushPromises()
      expect(writes).toEqual([{ poll: true }])
      expect(control.attributes('aria-checked')).toBe('true')
      release(refusal)
      await flushPromises()
      expect(writes).toEqual([{ poll: true }, { poll: false }, { poll: true }])
      expect(control.attributes('aria-checked')).toBe(String(accepted))
      expect(wrapper.text().includes('Not saved:')).toBe(!accepted)
    },
  )

  it('opens the switch on the accepted value when its last write outlives the tab', async () => {
    let release!: () => void
    let poll = false
    const read = vi.fn(() => ({ body: { poll } }))
    serve({
      read,
      write: () =>
        new Promise((resolve) => {
          release = () => {
            poll = true
            resolve({ body: { poll } })
          }
        }),
    })
    const first = await mountQuota()
    await first.get('[role="switch"]').trigger('click')
    await flushPromises()
    first.unmount()
    const second = await mountQuota()
    release()
    await flushPromises()
    expect(second.get('[role="switch"]').attributes('aria-checked')).toBe('true')
  })

  it('offers a retry when the setting cannot be read, and shows it once it can', async () => {
    let failing = true
    serve({ read: () => (failing ? { body: {}, status: 500 } : { body: { poll: true } }) })
    const wrapper = await mountQuota()
    expect(wrapper.find('[role="switch"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Could not read the quota settings.')
    failing = false
    await wrapper.get('button').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="switch"]').attributes('aria-checked')).toBe('true')
  })

  it('keeps the third choice when the first identical choice fails', async () => {
    let rejectFirst!: (answer: Answer) => void
    const first = new Promise<Answer>((resolve) => {
      rejectFirst = resolve
    })
    let saved = false
    const { writes } = serve({
      read: () => ({ body: { poll: saved } }),
      write: (body) => {
        if (writes.length === 1) return first
        saved = (body as { poll: boolean }).poll
        return { body }
      },
    })
    const wrapper = await mountQuota()
    const toggle = wrapper.get('[role="switch"]')
    await toggle.trigger('click')
    await toggle.trigger('click')
    await toggle.trigger('click')
    rejectFirst({ body: {}, status: 500 })
    await flushPromises()
    expect(writes).toEqual([{ poll: true }, { poll: false }, { poll: true }])
    expect(toggle.attributes('aria-checked')).toBe('true')

    const reopened = await mountQuota()
    expect(reopened.get('[role="switch"]').attributes('aria-checked')).toBe('true')
  })
})
