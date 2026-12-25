import { defineComponent, h } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, expect, it, vi } from 'vitest'

import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { provideTranscriptScope } from '@/shared/lib/sessionReading.ts'
import MetaLine from '@/shared/ui/MetaLine.vue'
import SessionLink from '@/shared/ui/SessionLink.vue'

import { namedSession, sessionNamesAnswer } from '../support/sessionNames.ts'
import { openedTranscript } from '../support/transcriptOpening.ts'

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

it('keeps the words of a head that says who in a phrase', async () => {
  const identity = { session_id: SESSION, client: 'claude' }
  expect(await who({ identity, phrase: true })).toBe('worker-b')
})

it('names a subagent nobody named as one of its conversation', async () => {
  const identity = { session_id: SESSION, client: 'claude', agent_id: 'w1' }
  expect(await who({ identity })).toBe(`Subagent · ${TITLE}`)
})

it('names one subagent alike over its words, as a holder and as a link', async () => {
  const agent = 'a1b2c3'
  vi.stubGlobal('fetch', async () =>
    sessionNamesAnswer([
      namedSession(SESSION, { title: TITLE }),
      namedSession(`${SESSION}:${agent}`, { title: 'check: export dates' }),
    ]),
  )
  const identity = { session_id: SESSION, client: 'claude', agent_id: agent }
  const wrapper = mount(
    defineComponent({
      setup() {
        const { holderName } = useSessionNames()
        return () => [
          h(MetaLine, { when: 'now', who: 'worker-b', identity }),
          h('output', holderName(`claude agent ${agent} (session ${SESSION})`)),
          h(SessionLink, { agent, client: 'claude', session: SESSION }),
        ]
      },
    }),
    { global: { plugins: [createAppI18n('en')] } },
  )
  await flushPromises()
  const names = ['.meta-who', 'output', '.session-link'].map((part) => wrapper.get(part).text())
  wrapper.unmount()
  expect(names).toEqual(Array.from({ length: 3 }, () => 'check: export dates'))
})

it('keeps the signature where no call confirms the session it names, or it names none', async () => {
  expect(await who({ session: SESSION })).toBe('worker-b')
  expect(await who({})).toBe('worker-b')
})

const AUTHOR = { session_id: SESSION, client: 'claude' }

/** An entry of this page's own store, or of another's, with the reader beside it. */
async function entry(local: boolean) {
  vi.stubGlobal('fetch', async () => sessionNamesAnswer([namedSession(SESSION, { title: TITLE })]))
  const wrapper = mount(
    defineComponent({
      setup() {
        const target = openedTranscript()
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
