import { defineComponent, h } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { provideTranscriptOpening, provideTranscriptScope } from '@/shared/lib/sessionReading.ts'
import MetaLine from '@/shared/ui/MetaLine.vue'

import { namedSession, sessionNamesAnswer } from '../support/sessionNames.ts'

const SESSION = '019a2b3c-4d5e-7f00-8a9b-0c1d2e3f4a5b'
const TITLE = 'Review the export'

afterEach(() => vi.unstubAllGlobals())

async function who(props: { identity?: TranscriptTarget; phrase?: boolean; session?: string }) {
  vi.stubGlobal('fetch', async () => sessionNamesAnswer([namedSession(SESSION, { title: TITLE })]))
  const wrapper = mount(MetaLine, {
    global: { plugins: [createAppI18n('en')] },
    props: { when: 'Aug 13', who: 'worker-b', ...props },
  })
  await flushPromises()
  const said = wrapper.get('.meta-who').text()
  // The id stands on the conversation's card alone.
  expect(wrapper.text()).not.toContain(SESSION.slice(0, 8))
  wrapper.unmount()
  return said
}

it('names a confirmed author by its conversation', async () => {
  expect(await who({ identity: { session_id: SESSION, client: 'claude' } })).toBe(TITLE)
})

it.each([
  ['a subagent, whose conversation is its parent’s', { agent_id: 'w1' }, {}],
  ['a head that says who in a phrase', {}, { phrase: true }],
])('keeps the words it signed with: %s', async (_case, by, props) => {
  const identity = { session_id: SESSION, client: 'claude', ...by }
  expect(await who({ identity, ...props })).toBe('worker-b')
})

it('keeps the signature where no call confirms the session it names, or it names none', async () => {
  expect(await who({ session: SESSION })).toBe('worker-b')
  expect(await who({})).toBe('worker-b')
})

const openLabel = () => 'Open session'
const AUTHOR = { session_id: SESSION, client: 'claude' }

/** An entry of this page's own store, or of another's, with the reader beside it. */
async function entry(local: boolean) {
  vi.stubGlobal('fetch', async () => sessionNamesAnswer([namedSession(SESSION, { title: TITLE })]))
  const wrapper = mount(
    defineComponent({
      setup() {
        const target = provideTranscriptOpening(vi.fn(), openLabel)
        provideTranscriptScope(() => local)
        return () => [
          h(MetaLine, { when: 'now', who: 'worker-b', identity: AUTHOR }),
          h('output', JSON.stringify(target.value)),
        ]
      },
    }),
    { global: { plugins: [createAppI18n('en')] } },
  )
  await flushPromises()
  return wrapper
}

it('opens the conversation of a confirmed author, in the primary store alone', async () => {
  const own = await entry(true)
  await own.get('.meta-who [role="button"]').trigger('click')
  expect(JSON.parse(own.get('output').text())).toEqual(AUTHOR)
  own.unmount()

  const attached = await entry(false)
  expect(attached.get('.meta-who').text()).not.toBe('')
  expect(attached.find('.meta-who [role="button"]').exists()).toBe(false)
  attached.unmount()
})
