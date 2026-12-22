import { defineComponent, h, ref, watch } from 'vue'
import type { PropType } from 'vue'

import { useRequestsSection } from '@/app/composables/useRequestsSection.ts'
import type { Entry } from '@/app/composables/workspaceEntry.ts'

import RequestsView from '@/pages/requests/RequestsView.vue'

import type { QuestionScope } from '@/shared/api/inputRequestApi.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'

const KEY = 'requests'

/**
 * The whole of «Needs my answer», with the news of the sessions, in its tab under a shell that
 * keeps the tab's address and nothing else. The address written is said as `address`.
 */
export const RequestsShell = defineComponent({
  props: {
    open: Boolean,
    primaryScopeId: { type: String, default: undefined },
    scope: { type: Object as PropType<QuestionScope | null>, default: null },
  },
  emits: ['address', 'count', 'open', 'select'],
  setup(props, { emit }) {
    const tabs = ref<Entry[]>([])
    function write(route: PlatformRoute) {
      emit('address', route)
      // The section reads nothing of its manifest here: the shell alone draws by it.
      tabs.value = [{ key: KEY, kind: 'module', route } as Entry]
    }
    const section = useRequestsSection({
      active: ref(KEY),
      ready: ref(true),
      resume: (route) => {
        if (!tabs.value.length) write(route)
      },
      select: () => {},
      tabs,
      updateState: (_key, state) =>
        tabs.value[0] && write({ ...tabs.value[0].route, ...(state ? { state } : {}) }),
      visible: ref([KEY]),
      write,
    })
    watch(
      () => [props.open, props.scope] as const,
      ([open, scope]) => {
        if (open) section.open(scope)
        else tabs.value = []
      },
      { immediate: true },
    )
    watch(section.count, (count) => emit('count', count), { immediate: true })
    return () =>
      section.shown.value &&
      h(RequestsView, {
        primaryScopeId: props.primaryScopeId,
        onOpen: (route) => emit('open', route),
        onSelect: (target) => emit('select', target),
      })
  },
})
