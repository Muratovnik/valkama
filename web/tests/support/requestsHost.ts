import { defineComponent, h, nextTick, ref, watch } from 'vue'
import type { PropType } from 'vue'

import { flushPromises } from '@vue/test-utils'
import type { VueWrapper } from '@vue/test-utils'

import RequestInbox from '@/features/input-requests/components/RequestInbox.vue'
import { useInbox } from '@/features/input-requests/composables/useInbox.ts'
import type { TabCount } from '@/features/input-requests/utils/inboxTabs.ts'
import { NO_PLACE } from '@/features/input-requests/utils/requestsAddress.ts'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { InputRequestEntry } from '@/shared/api/inputRequestModel.ts'

import { present } from './present.ts'

/**
 * «Needs my answer» with its inbox and no shell around them: the place in it is kept here, where
 * the shell keeps it in the address, and the narrowing it asks for is only said (`narrow`).
 * Closed, it draws nothing and goes on counting, as the shell's inbox does; its tab closes with
 * it, and the place in it is forgotten, unless the tab is only out of sight (`kept`).
 */
export const RequestsHost = defineComponent({
  props: {
    asking: { type: String as PropType<string | null>, default: null },
    kept: Boolean,
    news: { type: Object as PropType<TabCount | null>, default: null },
    newsOutside: Boolean,
    open: Boolean,
    scope: { type: Object as PropType<QuestionScope | null>, default: null },
  },
  emits: ['count', 'narrow', 'open', 'refresh-news', 'select'],
  setup(props, { emit, slots }) {
    const place = ref(NO_PLACE)
    const inbox = useInbox({
      asking: () => props.asking,
      kept: () => props.open || props.kept,
      move: (next) => (place.value = next),
      narrow: (scope) => {
        if (scope) place.value = { ...place.value, question: null }
        emit('narrow', scope)
      },
      open: () => props.open,
      place: () => place.value,
      read: () => true,
      scope: () => props.scope,
    })
    watch(
      () => props.open || props.kept,
      (stands) => {
        if (!stands) place.value = NO_PLACE
      },
    )
    watch(
      () => inbox.count,
      (count) => emit('count', count),
      { immediate: true },
    )
    return () =>
      props.open &&
      h(
        RequestInbox,
        {
          inbox,
          'news': props.news,
          'newsOutside': props.newsOutside,
          'onOpen': (route) => emit('open', route),
          'onRefresh-news': () => emit('refresh-news'),
          'onSelect': (target) => emit('select', target),
        },
        slots,
      )
  },
})

/** The rows of the list, each question in its place, whichever is on show. */
export const requestRows = (wrapper: VueWrapper) => wrapper.findAll('.request-row')

/** Whether the page would ask before it is left, as it does over a draft. */
export function asksBeforeLeaving() {
  const event = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

/** The titles the list holds, in its order. */
export const rowTitles = (wrapper: VueWrapper) =>
  wrapper.findAll('.request-row-title').map((title) => title.text())

/** Puts the question whose row says these words on show, and answers with its card. */
export async function showRow(wrapper: VueWrapper, words: string) {
  await present(
    requestRows(wrapper).find((row) => row.text().includes(words)),
    words,
  ).trigger('click')
  await flushPromises()
  return wrapper.get('.request-card')
}

/**
 * For the list mounted on its own: it asks its host to put a question on show, first of all as
 * it is set up, before there is a wrapper to answer with.
 */
export const keepsChoice = (host: () => VueWrapper) => ({
  onChoose: async (chosen: InputRequestEntry | null) => {
    await nextTick()
    await host().setProps({ chosen: chosen ?? undefined, named: chosen !== null })
  },
})
