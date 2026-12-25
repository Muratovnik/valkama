<script setup lang="ts">
/**
 * The spaces of the left panel: a name opens the space's board, and the row's menu configures it
 * or moves it. «+» beside the heading makes a new one. The order is the reader's own
 * (`useNavOrder`), and its first five stand in sight with the one on show, so the conversations
 * under them stay in sight as well: the rest is behind «More», which stays open once opened.
 * `data-nav-space` carries the space's key.
 */
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import NavMore from '@/widgets/app-nav/components/NavMore.vue'
import NavSection from '@/widgets/app-nav/components/NavSection.vue'
import { useNavOrder } from '@/widgets/app-nav/composables/useNavOrder.ts'
import { useNavSpaces } from '@/widgets/app-nav/composables/useNavSpaces.ts'
import type { NavShown, NavTarget } from '@/widgets/app-nav/composables/useNavSpaces.ts'

import { spaceActions, useSpaceWindow } from '@/features/space-window/spaceWindowHost.ts'

import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { takeLinkPress } from '@/shared/lib/linkPress.ts'
import OrderGrip from '@/shared/ui/OrderGrip.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import { vWaitRoom } from '@/shared/ui/wait/waitRoom.ts'

const props = defineProps<{
  /** A conversation is on show, so no board is, whichever space it was opened from. */
  conversing: boolean
  currentSpace: PlanningSpaceRef | null
  shown: NavShown | null
  target: NavTarget
  order?: { keys?: string; shortcut: (event: KeyboardEvent) => void }
  touch?: boolean
}>()
const emit = defineEmits<{ go: [route: PlatformRoute] }>()
const expanded = defineModel<boolean>('expanded', { default: true })
/** Every space is in sight, not the first few alone. */
const all = defineModel<boolean>('all', { default: false })
const FIRST = 5
const { t } = useI18n()
const opener = useSpaceWindow()
const create = computed(() => (opener?.creatable() ? opener.create : null))
const actionSize = computed(() => (props.touch ? 'default' : 'inline'))
const { arrange, announcement } = useNavOrder()
const listed = useNavSpaces({
  currentSpace: () => props.currentSpace,
  shown: () => props.shown,
  target: () => props.target,
})
const rows = computed(() => {
  const { controls, rows: spaces } = arrange('spaces', listed.value, (space) => space.id)
  return spaces.map((space, index) => {
    const order = controls(index, space.label)
    return {
      ...space,
      href: serializePlatformRoute(space.route),
      mark: space.current && !props.conversing ? ('location' as const) : undefined,
      order,
      actions: [...spaceActions(opener, space.space_ref, t), ...order.actions],
    }
  })
})
const drawn = computed(() =>
  all.value ? rows.value : rows.value.filter(({ mark }, index) => index < FIRST || mark),
)
const hidden = computed(() => rows.value.length - drawn.value.length)
const moreShown = computed(() => rows.value.length > FIRST && (all.value || hidden.value > 0))
// A space moved past the first few would leave the screen under the hand that moves it.
watch(announcement, (moved) => {
  if (moved && moreShown.value) all.value = true
})
/** Until the main store is known no space leads anywhere, and the list stands as tall as it was. */
const room = computed(() => ({
  name: 'nav-spaces',
  waiting: props.target({ key: '', reference: null }) === null,
}))
function press(event: MouseEvent, route: PlatformRoute) {
  if (takeLinkPress(event)) emit('go', route)
}
</script>

<template>
  <NavSection
    v-model:expanded="expanded"
    v-wait-room="room"
    :label="t('liveWork.spaces')"
    :order="order"
    :touch="touch"
    data-nav-spaces
  >
    <template #order><slot name="order" /></template>
    <template #actions>
      <VButton
        v-if="create"
        v-tooltip.name="t('spaceWindow.create')"
        variant="ghost"
        :size="actionSize"
        :aria-label="t('spaceWindow.create')"
        icon
        @click="create"
      >
        <VIcon
          name="plus"
          :size="16"
        />
      </VButton>
    </template>
    <div
      v-for="space in drawn"
      :key="space.id"
      class="space-row reveal-row"
      :class="{ current: space.mark, touch }"
      :data-nav-space="space.key"
      :data-order-scope="space.order.drag?.bucket"
      :data-order-index="space.order.drag?.index"
      data-order-row
    >
      <a
        v-tooltip.clipped="space.label"
        class="space-name one-line"
        :href="space.href"
        :aria-current="space.mark"
        :aria-keyshortcuts="space.order.keys"
        @keydown="space.order.shortcut"
        @click="press($event, space.route)"
        @auxclick="press($event, space.route)"
        >{{ space.label }}</a
      >
      <OrderGrip
        v-if="space.actions.length"
        class="space-actions"
        :class="{ reveal: !touch }"
        :drag="space.order.drag"
        :label="t('spaceWindow.menuNamed', { key: space.key })"
        :entries="space.actions"
        :size="actionSize"
      />
    </div>
    <NavMore
      v-if="moreShown"
      v-model="all"
      :hidden="hidden"
    />
    <span
      role="status"
      class="visually-hidden"
      >{{ announcement }}</span
    >
  </NavSection>
</template>

<style scoped src="@/shared/ui/reveal.css"></style>
<style scoped>
.space-row {
  display: flex;
  align-items: center;
  padding-inline-end: var(--space-1);
  color: var(--color-text-on-dark-muted);
  border-radius: var(--radius-control);

  &:hover {
    color: var(--color-text-on-dark);
    background: var(--color-navigation-raised);
  }

  &.current {
    color: var(--color-text-on-dark);
    background: var(--color-navigation-active);

    @media (forced-colors: active) {
      color: HighlightText;
      background: Highlight;
      forced-color-adjust: none;
    }
  }
}

.space-name {
  flex: 1;
  min-width: 0;
  padding-block: var(--space-2);
  padding-inline-start: var(--space-nav-lead);
  color: inherit;
  font: var(--font-name);
  text-decoration: none;
  border-radius: var(--radius-control);

  &:focus-visible {
    outline-offset: calc(-1 * var(--size-focus-ring));
  }

  .touch & {
    padding-block: var(--space-3);
  }
}

.space-actions {
  flex: none;
}
</style>
