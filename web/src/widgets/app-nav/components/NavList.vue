<script setup lang="ts">
/**
 * The two lists have independent filters. Opening one reveals its section, and
 * Escape clears the query before it dismisses the field. The phone panels show
 * the field directly. data-nav-activity and data-nav-spaces mark the scrollers.
 */
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { NavOpen } from '@/widgets/app-nav/composables/useNavOpen.ts'

import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { termOf } from '@/shared/lib/textFold.ts'
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  listId: string
  open: NavOpen
  section: 'work' | 'spaces'
  empty?: boolean
  pending?: boolean
  touch?: boolean
}>()
const { t } = useI18n()
const queue = computed(() => props.section === 'work')
const activity = computed(() => (queue.value && !props.touch ? '' : undefined))
const spaces = computed(() => (queue.value ? undefined : ''))
const searchSize = computed(() => (props.touch ? 'default' : 'compact'))
const label = computed(() => t(queue.value ? 'liveWork.search' : 'liveWork.searchSessions'))
const short = computed(() =>
  t(queue.value ? 'liveWork.searchShort' : 'liveWork.searchSessionsShort'),
)
const wait = useLoadingPresence(() => queue.value && Boolean(props.pending))
const waitLabel = computed(() => (wait.shown.value ? t('platform.states.loading') : ''))
const expanded = computed(() => props.touch || props.open.isOpen(props.section))
const searching = ref(false)
const words = defineModel<string>({ default: '' })
const query = computed(() => termOf(words.value))
const available = computed(() => !props.pending && (!props.empty || Boolean(words.value)))
const searchOpen = computed(() => expanded.value && (props.touch || searching.value))
const fieldId = useId()
const heading = useTemplateRef<HTMLElement>('heading')
const list = useTemplateRef<HTMLElement>('list')
const trigger = useTemplateRef<InstanceType<typeof VButton>>('trigger')
const search = useTemplateRef<InstanceType<typeof VTextInput>>('search')

async function toggleSearch() {
  const open = !searchOpen.value
  searching.value = open
  if (open) props.open.set(props.section, true)
  else words.value = ''
  await nextTick()
  placeFocus(open ? search.value?.control() : trigger.value?.$el)
}

watch(available, async (visible) => {
  if (visible) return
  searching.value = false
  if (
    document.activeElement !== search.value?.control() &&
    document.activeElement !== trigger.value?.$el
  )
    return
  await nextTick()
  placeFocus(list.value?.querySelector<HTMLElement>('[role="status"]'))
})

function escape(event: KeyboardEvent) {
  if (event.isComposing) {
    event.stopPropagation()
    return
  }
  if (!words.value && (props.touch || event.target !== search.value?.control())) return
  event.preventDefault()
  event.stopPropagation()
  if (words.value) {
    words.value = ''
    placeFocus(search.value?.control())
  } else void toggleSearch()
}

defineExpose({ focusHeading: () => placeFocus(heading.value?.querySelector('button')) })
</script>

<template>
  <div
    class="nav-list"
    :class="{ 'nav-list-touch': touch }"
  >
    <div
      v-if="$slots.heading"
      ref="heading"
      class="nav-list-heading reveal-row"
      :class="{ 'spaces-heading': !queue }"
      data-order-row
    >
      <slot name="heading" />
      <VButton
        v-if="!touch && available"
        ref="trigger"
        v-tooltip.name="label"
        size="inline"
        variant="ghost"
        :aria-label="label"
        :aria-expanded="searchOpen"
        :aria-controls="fieldId"
        icon
        @click="toggleSearch"
      >
        <VIcon
          name="search"
          :size="16"
        />
      </VButton>
      <slot name="actions" />
      <div
        v-if="!touch"
        class="reveal"
      >
        <slot name="order" />
      </div>
    </div>
    <span
      v-if="wait.held.value && expanded"
      class="nav-wait"
      role="status"
      >{{ waitLabel }}</span
    >
    <!-- Escape from a filtered result clears the filter before folding its group. -->
    <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
    <div
      v-if="!pending && !wait.held.value"
      v-show="expanded"
      :id="listId"
      ref="list"
      class="nav-list-body"
      :class="{ 'nav-work-list': queue && !touch, 'nav-spaces': !queue }"
      :data-nav-activity="activity"
      :data-nav-spaces="spaces"
      @keydown.esc.capture="escape"
    >
      <VTextInput
        v-if="available"
        v-show="searchOpen"
        ref="search"
        v-model="words"
        class="nav-search"
        type="search"
        autocomplete="off"
        :control-id="fieldId"
        :label="label"
        :placeholder="label"
        :short-placeholder="short"
        :size="searchSize"
        :spellcheck="false"
        hide-label
      />
      <slot :query="query" />
    </div>
  </div>
</template>

<style scoped src="@/shared/ui/reveal.css"></style>
<style scoped>
.nav-wait {
  min-block-size: 1lh;
  padding-inline: var(--space-4);
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.nav-list {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

.nav-list-heading {
  display: flex;
  flex: none;
  align-items: center;
  min-height: var(--size-control-height-compact);
  background: var(--color-navigation-raised);
  border-radius: var(--radius-control);

  @media (forced-colors: active) {
    outline: 1px solid CanvasText;
    outline-offset: -1px;
  }
}

@container nav (150px <= width < 248px) {
  .nav-list:not(.nav-list-touch) .nav-list-heading {
    --size-control-inline: 24px;
  }
}

.nav-list-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-half);
  align-content: start;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;

  .nav-list-touch & {
    overflow: visible;
  }
}

.nav-spaces {
  padding-inline: var(--space-1);
}

.nav-search {
  --color-control-surface: var(--color-navigation-raised);
  --color-rule-strong: var(--color-navigation-text-muted);
  --color-text: var(--color-text-on-dark);
  --color-text-muted: var(--color-navigation-text-muted);
  --color-action-primary: var(--color-text-on-dark);

  min-width: 0;
  margin-block: var(--space-1);
  color-scheme: dark;

  .nav-work-list & {
    margin-inline: var(--space-1);
  }
}
</style>
