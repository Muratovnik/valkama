<script setup lang="ts">
/**
 * «…» in a card's bar: what else a person can do with the item, beside Back and Close.
 *
 * It renames the item, and moves it under another open goal or stage of its space where the
 * card knows that space, each in a dialog of its own (`InspectorRenameDialog`,
 * `InspectorParentDialog`). Then it starts the writes that change what the item is part of,
 * only where the item's place allows them (`dividingActions`): splitting a part off a task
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
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import InspectorParentDialog from '@/widgets/work-item-inspector/components/InspectorParentDialog.vue'
import InspectorRenameDialog from '@/widgets/work-item-inspector/components/InspectorRenameDialog.vue'
import { dividingActions } from '@/widgets/work-item-inspector/utils/dividingActions.ts'
import { injectInspectorClosing } from '@/widgets/work-item-inspector/utils/useInspectorClosing.ts'

import { useOpenNotice } from '@/features/session-open/openNotice.ts'

import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import VMenu from '@/shared/ui/VMenu.vue'

const props = defineProps<{
  reference: string
  brief?: boolean
  readOnly?: boolean
  space?: PlanningSpaceRef
  takeover?: MenuEntry | null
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
const renaming = ref(false)
const moving = ref(false)
const item = computed(() => closing?.host.item.value ?? null)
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
/** The item's own edits, each in a dialog that takes the focus once the menu has gone. */
const editing = computed<MenuEntry[]>(() => {
  if (!item.value) return []
  const rename: MenuEntry = {
    kind: 'action',
    key: 'rename',
    label: t('workItem.rename.action'),
    opens: true,
    select: () => (renaming.value = true),
  }
  const move: MenuEntry = {
    kind: 'action',
    key: 'choose-parent',
    label: t('workItem.parentEdit.action'),
    opens: true,
    select: () => (moving.value = true),
  }
  return props.space ? [rename, move] : [rename]
})
const entries = computed<MenuEntry[]>(() => {
  const actions: MenuEntry[] = props.readOnly
    ? []
    : [
        ...editing.value,
        ...dividing.value,
        ...(props.takeover ? [props.takeover] : []),
        ...pinEntries.value,
      ]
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

async function reread() {
  await closing?.host.changed()
}
</script>

<template>
  <VMenu
    v-if="entries.length"
    :label="t('workItem.head.more')"
    :entries="entries"
  />
  <InspectorParentDialog
    v-if="moving && item && space"
    :key="item.reference"
    :item="item"
    :space="space"
    :reread="reread"
    @close="moving = false"
  />
  <InspectorRenameDialog
    v-if="renaming && item"
    :key="item.reference"
    :item="item"
    :reread="reread"
    @close="renaming = false"
  />
</template>
