<script setup lang="ts">
/**
 * The live queue appears directly on a wide rail. On a phone the queue button opens
 * the same list in a panel over the page.
 *
 * The list (data-nav-activity) scrolls independently of its heading and the rest of the
 * rail. Escape folds it and returns focus to the queue button in `AppNav`.
 *
 * The button counts the rows of work to follow now, items and sessions on no item, as the
 * list stands them in sight (`liveCount`). A press opens the panel; a
 * row pressed there closes it and opens the card, and the cross, the scrim and Escape
 * close it and give focus back to the button. The panel's rows are a finger's height
 * and the same rows: the frame is the store's, and so is what folds are open. Its heading
 * starts where the spaces' names do.
 *
 * The group, not a row, holds the panel a press on a session goes on in, for both lists
 * (`useRowOpen`): a refresh that drops the row, fades it or moves it into a fold leaves the
 * panel and the focus in it where they are. Closed, the panel gives focus back to the control
 * that opened it while that control is still on the page; once a refresh has taken it away,
 * focus comes back to the list's head instead of falling to the page (`landFocus`).
 */
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import NavList from '@/widgets/app-nav/components/NavList.vue'
import NavWorkTree, { NAME_INDENT_TOUCH } from '@/widgets/app-nav/components/NavWorkTree.vue'
import type { NavOpen } from '@/widgets/app-nav/composables/useNavOpen.ts'
import { provideRowOpen } from '@/widgets/app-nav/composables/useRowOpen.ts'
import type { NavShown, NavTarget } from '@/widgets/app-nav/composables/useSpaceGroups.ts'

import OpenPanel from '@/features/session-open/OpenPanel.vue'

import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { onTranscriptFollowed, useTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'
import CountBadge from '@/shared/ui/CountBadge.vue'
import SidePanel from '@/shared/ui/SidePanel.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  /** The queue button that expands this list. */
  foldId: string
  listId: string
  open: NavOpen
  shown: NavShown | null
  target: NavTarget
  /** The connection warning needs its own touch target in the same row. */
  besideWarning?: boolean
  /** The top bar opens the queue in its own labelled panel. */
  compact?: boolean
}>()

const emit = defineEmits<{ go: [route: PlatformRoute] }>()

const { t } = useI18n()
const store = useLiveWorkStore()
const prefix = `nav-work-${useId()}`
const panelOpen = ref(false)
onTranscriptFollowed(() => {
  panelOpen.value = false
})
const { context: openContext, finished: openFinished, panel: openPanel } = provideRowOpen()

const railButton = useTemplateRef<HTMLElement>('rail-button')
const list = useTemplateRef<InstanceType<typeof NavList>>('list')
const sheetTree = useTemplateRef<{ $el: HTMLElement }>('sheet-tree')

/**
 * Where focus goes once the open-session panel has closed and could not give it back: the
 * overlay returns it only to a control still on the page, and a refresh that dropped the row,
 * faded it or moved it into a fold took that control away, so focus fell to the page's body,
 * out of the list and its keys. It comes to the list's head: in the phone's panel the panel's
 * first control, else the queue heading, or the rail's button where the rail has no room for
 * the list.
 */
async function landFocus() {
  await nextTick()
  const focused = document.activeElement
  if (focused !== null && focused !== document.body) return
  const head = panelOpen.value
    ? sheetTree.value?.$el.querySelector<HTMLElement>('a[href], button, [role="status"]')
    : [document.querySelector<HTMLElement>(`#${CSS.escape(props.foldId)}`), railButton.value].find(
        (control) => control?.checkVisibility(),
      )
  placeFocus(head)
}

watch(openPanel, (now, before) => {
  if (now === null && before !== null) void landFocus()
})

const { target: reading } = useTranscriptOpening()
if (reading) {
  let openedFromList = false
  watch(
    reading,
    (now, before) => {
      if (!now || before) return
      const trigger = document.activeElement
      openedFromList = Boolean(
        list.value?.$el.contains(trigger) || sheetTree.value?.$el.contains(trigger),
      )
    },
    { flush: 'sync' },
  )
  watch(
    reading,
    (now) => {
      if (now || !openedFromList) return
      openedFromList = false
      void landFocus()
    },
    { flush: 'post' },
  )
}

function go(route: PlatformRoute) {
  panelOpen.value = false
  emit('go', route)
}

/** Escape outside a group folds the list and returns focus to the queue heading. */
function escape(event: KeyboardEvent) {
  if (!props.open.isOpen('work')) return
  event.preventDefault()
  props.open.set('work', false)
  placeFocus(document.querySelector<HTMLElement>(`#${CSS.escape(props.foldId)}`))
}

const pending = computed(() => store.frame === null && !store.stale)
const empty = computed(
  () =>
    !store.elsewhere.length &&
    !store.spaces.some((space) => space.rows.length || space.sessions.length),
)
const countWords = computed(() => {
  if (store.stale) return t('liveWork.stale')
  return pending.value ? t('liveWork.queue') : t('liveWork.open', { count: store.count })
})
</script>

<template>
  <div
    class="nav-work"
    :class="{ 'nav-work-compact': compact, 'beside-warning': besideWarning }"
  >
    <NavList
      v-if="!compact"
      ref="list"
      class="nav-work-section"
      section="work"
      :empty="empty"
      :pending="pending"
      :list-id="listId"
      :open="open"
      @keydown.esc="escape"
    >
      <template #heading><slot name="heading" /></template>
      <template #order><slot name="order" /></template>
      <template #default="{ query }">
        <NavWorkTree
          size="rail"
          :prefix="`${prefix}-rail`"
          :query="query"
          :spaces="store.spaces"
          :elsewhere="store.elsewhere"
          :open="open"
          :shown="shown"
          :target="target"
          @go="go"
        />
      </template>
    </NavList>
    <button
      ref="rail-button"
      v-tooltip.name="countWords"
      class="nav-work-rail"
      type="button"
      :aria-label="countWords"
      :aria-expanded="panelOpen"
      @click="panelOpen = true"
    >
      <VIcon
        class="nav-work-rail-icon"
        name="live-work"
        :size="20"
      />
      <span
        v-tooltip.clipped="t('liveWork.queue')"
        class="nav-work-rail-label one-line"
        >{{ t('liveWork.queue') }}</span
      >
      <CountBadge
        v-if="store.count > 0 && !store.stale"
        class="nav-work-rail-count"
        placement="inline"
        :value="store.count"
      />
    </button>
    <SidePanel
      :open="panelOpen"
      :title="t('liveWork.queue')"
      :close-label="t('liveWork.close')"
      :title-indent="NAME_INDENT_TOUCH"
      @close="panelOpen = false"
    >
      <NavList
        v-slot="{ query }"
        section="work"
        :list-id="`${prefix}-sheet`"
        :open="open"
        :empty="empty"
        :pending="pending"
        touch
      >
        <NavWorkTree
          ref="sheet-tree"
          size="touch"
          :prefix="`${prefix}-panel`"
          :query="query"
          :spaces="store.spaces"
          :elsewhere="store.elsewhere"
          :open="open"
          :shown="shown"
          :target="target"
          @go="go"
        />
      </NavList>
    </SidePanel>
    <OpenPanel
      v-if="openPanel"
      :actions="openPanel.actions"
      :context="openContext"
      :notice="openPanel.notice"
      :offer="openPanel.offer"
      :opens="openPanel.opens"
      @close="openPanel = null"
      @finished="openFinished"
    />
  </div>
</template>

<style scoped>
.nav-work {
  display: flex;
  flex-direction: column;
  min-height: 0;
}

/* Only a rail with no room for a word has the button, in the place an entry has. */
.nav-work-rail {
  position: relative;
  display: none;
  grid-template-columns: 1fr;
  place-items: center;
  width: 100%;
  min-height: var(--size-control-height);
  padding: 0;
  border: 0;
  color: var(--color-text-on-dark-muted);
  background: transparent;
  border-radius: var(--radius-control);
  cursor: pointer;

  &:hover {
    color: var(--color-text-on-dark);
    background: var(--color-navigation-raised);
  }
}

@container nav (width < 150px) {
  .nav-work-section {
    display: none;
  }

  .nav-work-rail {
    display: grid;
  }

  /* Only the narrow rail puts the count on the icon's top corner. */
  :is(.nav-work-rail-icon, .nav-work-rail-count) {
    grid-area: 1/1;
  }

  .nav-work-rail-count {
    place-self: start end;
  }
}

.nav-work-compact .nav-work-rail {
  display: inline-flex;
  gap: var(--space-1);
  justify-content: center;
  align-items: center;
  width: auto;
  min-inline-size: var(--size-control-target);
  min-block-size: var(--size-control-target);
  padding-inline: var(--space-2);
}

@container nav (width <= 400px) {
  .nav-work-compact .nav-work-rail {
    padding-inline: var(--space-1);
  }
}

@container nav (width <= 340px) {
  .nav-work-compact .nav-work-rail-icon {
    display: none;
  }
}

.nav-work-rail-label {
  display: none;

  .nav-work-compact & {
    display: inline;
  }
}

/* The offline control needs one more touch target in the same row. The
   queue keeps its icon, its accessible name and its count beside it. */
@container nav (width <= 456px) {
  .nav-work-compact.beside-warning .nav-work-rail-label {
    display: none;
  }

  .nav-work-compact.beside-warning .nav-work-rail-icon {
    display: block;
  }
}
</style>
