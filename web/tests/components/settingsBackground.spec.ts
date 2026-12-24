import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import SettingsBackground from '@/pages/settings/components/SettingsBackground.vue'

import { messages } from '@/shared/i18n/index.ts'

const OFF = { autostart: 'enabled', available: true, on: false }

/** The listener's collecting route; `write` replaces its answer to a press. */
function serve(entry: object, write?: (body: { on: boolean }) => Response | Promise<Response>) {
  const writes: unknown[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>(async (input, init) => {
      if (input === '/api/security/bootstrap')
        return Response.json({ session_token: 'x'.repeat(64) })
      if (input !== '/api/quota/collecting') return new Response('{}', { status: 404 })
      if (init?.method !== 'PUT') return Response.json(entry)
      const body = JSON.parse(init.body as string) as { on: boolean }
      writes.push(body)
      return write ? write(body) : Response.json({ ...entry, on: body.on })
    }),
  )
  return writes
}

async function show() {
  const i18n = createI18n({ legacy: false, locale: 'en', fallbackLocale: 'en', messages })
  const wrapper = mount(SettingsBackground, { global: { plugins: [i18n] } })
  await flushPromises()
  const names = () =>
    wrapper.findAll('[data-background]').map((row) => row.attributes('data-background'))
  const control = (name: string) => wrapper.get(`[data-background="${name}"] [role="switch"]`)
  return { wrapper, names, control }
}

/** The rows a page shows for one answer of the listener, in an app with this bridge or none. */
async function offered(entry: object, bridge?: object) {
  serve(entry)
  vi.stubGlobal('valkamaDesktop', bridge)
  const { names } = await show()
  return names()
}

afterEach(() => vi.unstubAllGlobals())

describe('SettingsBackground', () => {
  it('offers only what this page can switch', async () => {
    const app = { iconSwitches: async () => ({ mini: false, tray: false }) }
    const standing = { iconSwitches: async () => ({ mini: false, tray: true }) }
    expect(await offered(OFF)).toEqual(['collect'])
    expect(await offered(OFF, app)).toEqual(['tray', 'collect'])
    expect(await offered({ ...OFF, available: false }, app)).toEqual(['tray'])
    expect(await offered(OFF, standing)).toEqual(['tray', 'mini', 'collect'])
    expect(await offered({ ...OFF, available: false }, {})).toEqual([])
  })

  it('asks the app for the icon and shows what the app answers', async () => {
    serve(OFF)
    const changeIconSwitches = vi.fn<(asked: object) => Promise<object>>(async () => ({
      mini: false,
      tray: true,
    }))
    vi.stubGlobal('valkamaDesktop', {
      iconSwitches: async () => ({ mini: false, tray: false }),
      changeIconSwitches,
    })
    const { control } = await show()
    await control('tray').trigger('click')
    await flushPromises()
    expect(changeIconSwitches).toHaveBeenCalledExactlyOnceWith({ tray: true })
    expect(control('tray').attributes('aria-checked')).toBe('true')
  })

  it('puts collecting back and says why when the entry was not written', async () => {
    const writes = serve(OFF, () =>
      Response.json({ error: { code: 'autostart_refused', message: 'x' } }, { status: 409 }),
    )
    const { control, wrapper } = await show()
    await control('collect').trigger('click')
    await flushPromises()
    expect(writes).toEqual([{ on: true }])
    expect(control('collect').attributes('aria-checked')).toBe('false')
    expect(wrapper.text()).toContain('Not saved:')
  })
})
