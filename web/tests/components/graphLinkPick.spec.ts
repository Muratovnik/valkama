/**
 * Which way a link pointed at on the graph is written, and which ends it refuses
 * (`useGraphLinkPick`). The oracle is what the menu says: «Is blocked by» makes the chosen task
 * the blocker, and a link the task has already, itself and another space's task are no other end.
 */
import { h } from 'vue'
import { createI18n } from 'vue-i18n'

import { flushPromises, mount } from '@vue/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  LINK_VERBS,
  useGraphLinkPick,
} from '@/widgets/work-item-graph/composables/useGraphLinkPick.ts'

import { provideOpenNotice } from '@/features/session-open/openNotice.ts'

import { linkWorkItems } from '@/shared/api/planningApi.ts'
import { messages, pluralRules } from '@/shared/i18n/index.ts'
import type { NoticeAction } from '@/shared/lib/notice.ts'

vi.mock('@/shared/api/planningApi.ts', async (load) => ({
  ...(await load<object>()),
  linkWorkItems: vi.fn(),
}))
const write = vi.mocked(linkWorkItems)

const nothing = () => h('div')
const end = (id: string) => ({ id, reference: `MAIN-${id}` })
const verb = (key: (typeof LINK_VERBS)[number]['key']) => {
  const found = LINK_VERBS.find((each) => each.key === key)
  if (!found) throw new Error(`no verb ${key}`)
  return found
}

function picker() {
  const said: { kind: string; message: string; action?: NoticeAction }[] = []
  let pick!: ReturnType<typeof useGraphLinkPick>
  const Field = {
    setup() {
      pick = useGraphLinkPick({
        edges: () => [
          { from: '1', to: '2', kind: 'blocks' },
          { from: '3', to: '1', kind: 'blocks' },
          { from: '4', to: '1', kind: 'relates-to' },
        ],
        here: (id) => id !== '9',
      })
    },
    render: nothing,
  }
  const Host = {
    setup() {
      provideOpenNotice((message, kind, action) => said.push({ message, kind, action }))
    },
    render: () => h(Field),
  }
  const i18n = createI18n({ legacy: false, locale: 'en', messages, pluralRules })
  mount(Host, { global: { plugins: [i18n] } })
  return { pick, said }
}

beforeEach(() => {
  write.mockReset()
  write.mockResolvedValue()
})

describe('the other end of a link', () => {
  it.each([
    ['blocks', ['1', '2', '9']],
    ['blocked', ['1', '3', '9']],
    ['found', ['1', '9']],
    ['relates', ['1', '4', '9']],
  ] as const)('of «%s» refuses the ends that cannot be it', (key, refused) => {
    const { pick } = picker()
    pick.start(end('1'), verb(key))
    expect(['1', '2', '3', '4', '5', '9'].filter((id) => pick.refuses(id))).toEqual(refused)
    pick.leave()
    expect(pick.refuses('1')).toBe(false)
  })

  it('is the blocker where the task is blocked by it, and Undo removes that same link', async () => {
    const { pick, said } = picker()
    pick.start(end('1'), verb('blocked'))
    await pick.choose(end('5'))
    expect(write).toHaveBeenLastCalledWith({ id: '5', other: '1', kind: 'blocks' })
    expect(said.at(-1)).toMatchObject({ kind: 'done', message: 'MAIN-5 blocks MAIN-1' })
    expect(pick.ask.value).toBeNull()
    said.at(-1)?.action?.run()
    await flushPromises()
    expect(write).toHaveBeenLastCalledWith({ id: '5', other: '1', kind: 'blocks', remove: true })
  })

  it('stays asked for after a refusal and writes nothing for an end that cannot be it', async () => {
    const { pick, said } = picker()
    pick.start(end('1'), verb('blocks'))
    await pick.choose(end('2'))
    expect(write).not.toHaveBeenCalled()
    write.mockRejectedValueOnce(new Error('Failed to fetch'))
    await pick.choose(end('5'))
    expect(said.map(({ kind }) => kind)).toEqual(['refused', 'refused'])
    expect(said.at(-1)?.message).toBe(
      'The link was not made: The local service did not complete the request.',
    )
    expect(pick.ask.value).not.toBeNull()
  })
})
