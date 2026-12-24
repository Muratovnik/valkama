<script setup lang="ts">
/**
 * «…» in a card's bar: what else a person can do with the item, beside Back and Close.
 *
 * Splitting a part off a task
 * opens its window, and converting, converting back to a task and moving out of the goal ask
 * in the band under the bar.
 * They are the card's closing writes' to start (`provideInspectorClosing`), so none opens over
 * another.
 *
 * It holds the pin, which keeps the item in the side panel's list of work whether or not
 * anyone works on it, until a person takes it off — the person's own list, like a favourite,
 * not a fact about the item. It stood in the identity line between the link and the date,
 * read there as one more fact of the item and pressed past on the way to the date. The link
 * stays beside the number: it is the number's twin, here as on a reference's hover card, and
 * what it did is said at the end of that line.
 *
 * Whether the item is pinned is the live-work frame's to say, since every pinned item is
 * one of its rows; until a frame has arrived there is nothing to say, and with nothing in it
 * there is no menu. Pinned, the entry carries a check, and choosing it takes the pin off. A
 * pin writes nothing to the item's history, and what came of it is said in the shell's
 * corner, as the rail's pin says it.
 *
 * While the item is read (`waiting`) the button stands where it will be, disabled, so what is
 * beside it does not move when the item arrives.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { dividingActions } from '@/widgets/work-item-inspector/utils/dividingActions.ts'
import { injectInspectorClosing } from '@/widgets/work-item-inspector/utils/useInspectorClosing.ts'

import { useOpenNotice } from '@/features/session-open/openNotice.ts'

import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'

const props = defineProps<{
  reference: string
  brief?: boolean
  readOnly?: boolean
  takeover?: MenuEntry | null
  waiting?: boolean
}>()
const emit = defineEmits<{ brief: [] }>()

const { t } = useI18n()
const store = useLiveWorkStore()
const say = useOpenNotice()
const busy = ref(false)

const pinned = computed(() => store.pinned(props.reference))

async function pin(on: boolean) {
  if (busy.value || pinned.value === null || on === pinned.value) return
  busy.value = true
  try {
    await store.pin(props.reference, on)
    say(t(on ? 'liveWork.pinned' : 'liveWork.unpinned', { reference: props.reference }), 'done')
  } catch {
    say(t('liveWork.pinFailed'), 'refused')
  } finally {
    busy.value = false
  }
}

const closing = injectInspectorClosing()
/** Each one opens what takes focus next, a window or a question, once the menu has gone. */
const dividing = computed<MenuEntry[]>(() => {
  const item = closing?.host.item.value
  if (!closing || !item) return []
  return dividingActions(item, closing.host.chain?.value ?? null).map(({ action, label }) => ({
    kind: 'action',
    key: action,
    label: t(label),
    opens: true,
    select: () => closing.divide(action),
  }))
})

const pinEntries = computed<MenuEntry[]>(() =>
  pinned.value === null
    ? []
    : [
        {
          kind: 'toggle',
          key: 'pin',
          label: t('liveWork.pin'),
          icon: 'pin',
          checked: pinned.value,
          disabled: busy.value,
          select: (on) => void pin(on),
        },
      ],
)
const entries = computed<MenuEntry[]>(() => {
  const actions: MenuEntry[] = props.readOnly
    ? []
    : [...dividing.value, ...(props.takeover ? [props.takeover] : []), ...pinEntries.value]
  if (props.brief)
    actions.push({
      kind: 'action',
      key: 'brief',
      label: t('workBrief.title'),
      opens: true,
      select: () => emit('brief'),
    })
  return actions
})
</script>

<template>
  <VButton
    v-if="waiting"
    variant="ghost"
    :aria-label="t('workItem.head.more')"
    disabled
    icon
  >
    <VIcon name="more" />
  </VButton>
  <VMenu
    v-else-if="entries.length"
    :label="t('workItem.head.more')"
    :entries="entries"
  />
</template>
