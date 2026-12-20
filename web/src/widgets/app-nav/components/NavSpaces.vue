<script setup lang="ts">
/**
 * A space name opens its board, independently of the fold beside it. data-nav-space
 * identifies a space and data-nav-session the conversation opened by a row in it.
 * data-nav-spaces is the scrollable list, separate from the live queue.
 * Searching temporarily reveals matches beyond both folds and the preview limit.
 */
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { NavOpen } from '@/widgets/app-nav/composables/useNavOpen.ts'
import { useNavOrder } from '@/widgets/app-nav/composables/useNavOrder.ts'
import { useSpaceGroups } from '@/widgets/app-nav/composables/useSpaceGroups.ts'
import type {
  NavShown,
  NavTarget,
  SpaceGroup,
} from '@/widgets/app-nav/composables/useSpaceGroups.ts'

import { spaceActions, useSpaceWindow } from '@/features/space-window/spaceWindowHost.ts'

import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { takeLinkPress } from '@/shared/lib/linkPress.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { holdsTerm, termOf } from '@/shared/lib/textFold.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'
import OrderGrip from '@/shared/ui/OrderGrip.vue'
import SessionSign from '@/shared/ui/SessionSign.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  activeSession: string | null
  currentSpace: PlanningSpaceRef | null
  open: NavOpen
  overview: boolean
  shown: NavShown | null
  target: NavTarget
  touch: boolean
  sectionOrder?: { keys?: string; shortcut: (event: KeyboardEvent) => void }
}>()
const emit = defineEmits<{
  'go': [route: PlatformRoute]
  'home': []
  'open-session': [target: TranscriptTarget, title: string, space: string]
}>()

const PREVIEW = 5
const { t } = useI18n()
const { arrange, announcement } = useNavOrder()
const store = useLiveWorkStore()
const opener = useSpaceWindow()
const createSpace = computed(() => (opener?.creatable() ? opener.create : null))
const actionSize = computed(() => (props.touch ? 'default' : 'inline'))
const prefix = useId()
const expanded = computed(() => props.touch || props.open.isOpen('spaces'))
const spaceAction = computed(() =>
  t(expanded.value ? 'liveWork.hideChats' : 'workspace.showSpaces'),
)
const toggleSpaces = () => props.open.set('spaces', !expanded.value)
const heading = useTemplateRef<HTMLElement>('heading')
const words = ref('')
const searching = ref(false)
const search = useTemplateRef<InstanceType<typeof VTextInput>>('search')
const searchOpen = computed(() => searching.value && expanded.value)
async function toggleSearch() {
  const open = !searchOpen.value
  searching.value = open
  if (open) props.open.set('spaces', true)
  else words.value = ''
  await nextTick()
  placeFocus(
    open
      ? search.value?.control()
      : heading.value?.querySelector<HTMLElement>('[data-chat-search]'),
  )
}
function escapeSearch(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.isComposing) return
  event.preventDefault()
  event.stopPropagation()
  if (words.value) words.value = ''
  else if (!props.touch) void toggleSearch()
}
const query = computed(() => termOf(words.value))
const folded = ref(new Set<string>())
watch(query, () => folded.value.clear())

const listed = useSpaceGroups({
  currentSpace: () => props.currentSpace,
  shown: () => props.shown,
  target: () => props.target,
})
const groups = computed(() => arrange('spaces', listed.value, (group) => group.id))

const visible = computed(() =>
  groups.value.rows.flatMap((group, index) => {
    const { key, label, id } = group
    const order = query.value ? undefined : groups.value.controls(index, label)
    const chats = arrange(`chats:${id}`, group.rows, (row) => row.target.session_id)
    const rows = chats.rows
    const scope = group.route?.scope
    const match = holdsTerm(`${key} ${label}`, query.value)
    const found = match
      ? rows
      : rows.filter((row) => row.keywords.some((word) => holdsTerm(word, query.value)))
    if (!match && !found.length) return []
    const all = props.open.isOpen(`more:${id}`)
    const preview = found.map((row, i) => ({
      row,
      i,
      shown: i < PREVIEW || row.pinned || row.target.session_id === props.activeSession,
    }))
    return [
      {
        ...group,
        order,
        menuLabel: group.route
          ? t('spaceWindow.menuNamed', { key: group.key })
          : t('liveWork.move', { name: group.label }),
        actions: [
          ...(scope?.kind === 'space' ? spaceActions(opener, scope.space_ref, t) : []),
          ...(order?.actions ?? []),
        ],
        rows: preview
          .filter(({ shown }) => all || query.value || shown)
          .map(({ row, i }) => ({
            ...row,
            order: query.value
              ? undefined
              : chats.controls(i, row.label, () => {
                  if (rows.length > PREVIEW) props.open.set(`more:${id}`, true)
                }),
            sign: row.status === 'turnComplete' ? ('waiting' as const) : row.status,
            complete: row.status === 'turnComplete',
          })),
        expanded: query.value ? !folded.value.has(id) : props.open.isOpen(`chats:${id}`),
        more: query.value ? 0 : preview.filter(({ shown }) => !shown).length,
        all,
      },
    ]
  }),
)

function toggle(id: string, expanded: boolean) {
  if (!query.value) props.open.set(`chats:${id}`, !expanded)
  else if (expanded) folded.value.add(id)
  else folded.value.delete(id)
}

const searchSize = computed(() => (props.touch ? 'default' : 'compact'))
const arrow = (expanded: boolean) => (expanded ? 'chevron-down' : 'chevron-right')
const markedSpace = (group: SpaceGroup) =>
  group.current && !props.activeSession ? 'location' : undefined
const currentSession = (id: string) => (props.activeSession === id ? 'page' : undefined)
const moreLabel = (all: boolean, count: number) =>
  t(all ? 'liveWork.less' : 'liveWork.more', { count }, count)
const toggleAll = (id: string, all: boolean) => props.open.set(`more:${id}`, !all)

function describe(row: SpaceGroup['rows'][number]) {
  const state = row.status && t(`liveWork.doing.${row.status}`)
  return [store.stale ? t('liveWork.stale') : state, row.pinned && t('liveWork.pinnedGroup')]
    .filter(Boolean)
    .join(' · ')
}
function shortcut(event: KeyboardEvent, order?: { shortcut: (event: KeyboardEvent) => void }) {
  order?.shortcut(event)
}

defineExpose({ focusHeading: () => placeFocus(heading.value?.querySelector('button')) })
</script>

<template>
  <section
    class="spaces-panel"
    :class="{ 'spaces-panel-touch': touch, 'spaces-folded': !expanded }"
    :aria-label="t('liveWork.spaces')"
  >
    <div
      ref="heading"
      class="spaces-heading reveal-row"
      data-order-row
    >
      <VButton
        v-if="!touch"
        v-tooltip.name="spaceAction"
        class="spaces-toggle"
        variant="text"
        size="inline"
        :aria-label="spaceAction"
        :aria-expanded="expanded"
        :aria-controls="prefix"
        :aria-keyshortcuts="sectionOrder?.keys"
        icon
        @keydown="shortcut($event, sectionOrder)"
        @click="toggleSpaces"
      >
        <VIcon
          :name="arrow(expanded)"
          :size="16"
        />
      </VButton>
      <VButton
        v-tooltip.clipped="t('liveWork.spaces')"
        class="spaces-overview"
        variant="text"
        :size="actionSize"
        :aria-label="t('navigation.home')"
        :aria-keyshortcuts="sectionOrder?.keys"
        @keydown="shortcut($event, sectionOrder)"
        @click="emit('home')"
        ><span class="one-line">{{ t('liveWork.spaces') }}</span></VButton
      >
      <VButton
        v-if="!touch"
        v-tooltip.name="t('liveWork.searchSessions')"
        variant="ghost"
        size="inline"
        :aria-label="t('liveWork.searchSessions')"
        :aria-expanded="searchOpen"
        :aria-controls="prefix"
        data-chat-search
        icon
        @click="toggleSearch"
      >
        <VIcon
          name="search"
          :size="16"
        />
      </VButton>
      <VButton
        v-if="createSpace && !overview"
        v-tooltip.name="t('spaceWindow.create')"
        variant="ghost"
        :size="actionSize"
        :aria-label="t('spaceWindow.create')"
        icon
        @click="createSpace"
      >
        <VIcon
          name="plus"
          :size="16"
        />
      </VButton>
      <div
        v-if="!touch"
        class="space-order reveal"
      >
        <slot />
      </div>
    </div>
    <div
      v-show="expanded"
      :id="prefix"
      class="nav-spaces"
      :class="{ 'nav-spaces-touch': touch }"
      data-nav-spaces
    >
      <VTextInput
        v-show="touch || searchOpen"
        ref="search"
        v-model="words"
        class="nav-search"
        type="search"
        autocomplete="off"
        :label="t('liveWork.searchSessions')"
        :placeholder="t('liveWork.searchSessions')"
        :short-placeholder="t('liveWork.searchSessionsShort')"
        :size="searchSize"
        :spellcheck="false"
        hide-label
        @keydown="escapeSearch"
      />
      <p
        v-if="!visible.length && query"
        class="nav-caption"
        role="status"
      >
        {{ t('liveWork.noMatches') }}
      </p>
      <div
        v-for="group in visible"
        :key="group.id"
        :data-nav-space="group.key"
        :data-order-scope="group.order?.drag?.bucket"
        :data-order-index="group.order?.drag?.index"
      >
        <header
          class="space-head reveal-row"
          data-order-row
        >
          <button
            v-if="group.rows.length"
            v-tooltip.name="t('liveWork.conversations', { name: group.label })"
            class="space-fold"
            type="button"
            :aria-label="t('liveWork.conversations', { name: group.label })"
            :aria-controls="`${prefix}-${group.id}`"
            :aria-expanded="group.expanded"
            @click="toggle(group.id, group.expanded)"
          >
            <VIcon
              :name="arrow(group.expanded)"
              :size="14"
            />
          </button>
          <a
            v-if="group.route"
            v-tooltip.clipped="group.label"
            class="space-name one-line"
            :aria-keyshortcuts="group.order?.keys"
            :href="serializePlatformRoute(group.route)"
            :aria-current="markedSpace(group)"
            @keydown="shortcut($event, group.order)"
            @click="takeLinkPress($event) && emit('go', group.route)"
            @auxclick="takeLinkPress($event) && emit('go', group.route)"
            >{{ group.label }}</a
          >
          <span
            v-else
            v-tooltip.clipped="group.label"
            class="space-name one-line"
            >{{ group.label }}</span
          >
          <OrderGrip
            v-if="group.actions.length"
            :class="{ reveal: group.order?.drag }"
            :drag="group.order?.drag"
            :label="group.menuLabel"
            :entries="group.actions"
            :size="actionSize"
          />
        </header>
        <div
          v-if="group.rows.length"
          v-show="group.expanded"
          :id="`${prefix}-${group.id}`"
          class="conversations"
        >
          <div
            v-for="row in group.rows"
            :key="row.target.session_id"
            class="conversation-row reveal-row"
            :data-order-scope="row.order?.drag?.bucket"
            :data-order-index="row.order?.drag?.index"
            data-order-row
          >
            <button
              type="button"
              class="conversation"
              :data-nav-session="row.target.session_id"
              :aria-current="currentSession(row.target.session_id)"
              :aria-description="describe(row)"
              :aria-keyshortcuts="row.order?.keys"
              @keydown="shortcut($event, row.order)"
              @click="emit('open-session', row.target, row.title, group.key)"
            >
              <SessionSign
                v-if="row.sign && !store.stale"
                :sign="row.sign"
                :turn-complete="row.complete"
              />
              <span
                v-tooltip.clipped="row.label"
                class="conversation-label two-lines"
                >{{ row.label }}</span
              >
              <VIcon
                v-if="row.pinned"
                name="pin"
                :size="14"
              />
            </button>
            <OrderGrip
              v-if="row.order?.actions.length"
              class="reveal"
              :drag="row.order.drag"
              :label="t('liveWork.move', { name: row.label })"
              :entries="row.order.actions"
              :size="actionSize"
            />
          </div>
          <button
            v-if="group.more"
            class="conversation-more"
            type="button"
            :aria-expanded="group.all"
            @click="toggleAll(group.id, group.all)"
          >
            {{ moreLabel(group.all, group.more) }}
          </button>
        </div>
      </div>
    </div>
    <span
      role="status"
      class="visually-hidden"
      >{{ announcement }}</span
    >
  </section>
</template>

<style scoped src="./navSearch.css"></style>
<style scoped src="@/shared/ui/reveal.css"></style>
<style scoped>
.spaces-panel {
  display: flex;
  flex: 1 1 42%;
  flex-direction: column;
  min-height: calc(3 * var(--size-control-height));
}

.spaces-folded,
.spaces-panel-touch {
  flex: none;
  min-height: 0;
}

.spaces-heading {
  display: flex;
  flex: none;
  justify-content: space-between;
  align-items: center;
  padding-top: var(--space-1);
  font: var(--font-control);
}

@container nav (width < 248px) {
  .spaces-overview {
    padding-inline: var(--space-1);
  }
}

.spaces-overview {
  flex: 1;
  justify-content: flex-start;
  min-width: 0;
}

.nav-spaces {
  --nav-row-height: var(--size-control-inline);

  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-half);
  align-content: start;
  min-height: 0;
  padding: var(--space-1);
  overflow-y: auto;
  overscroll-behavior: contain;
}

.nav-spaces-touch {
  --nav-row-height: var(--size-control-target);

  overflow: visible;
}

.space-head,
.conversation-row,
.conversation {
  display: flex;
  align-items: center;
}

.space-name,
.space-fold,
.conversation,
.conversation-more {
  min-height: var(--nav-row-height);
  padding: 0;
  border: 0;
  color: var(--color-navigation-text-muted);
  font: var(--font-group-heading);
  text-align: left;
  text-decoration: none;
  background: transparent;
  border-radius: var(--radius-control);
  cursor: pointer;

  &:hover {
    color: var(--color-text-on-dark);
    background: var(--color-navigation-raised);
  }

  &[aria-current] {
    color: var(--color-text-on-dark);
    background: var(--color-navigation-active);

    @media (forced-colors: active) {
      color: HighlightText;
      background: Highlight;
      forced-color-adjust: none;

      &:focus-visible {
        outline-color: HighlightText;
      }
    }
  }

  &:focus-visible {
    outline-offset: -2px;
  }
}

.space-name {
  flex: 1;
  align-content: center;
  min-width: 0;
  padding-inline: var(--space-1);

  &:not([href]) {
    background: transparent;
    cursor: default;
  }

  &:first-child {
    margin-inline-start: calc(var(--nav-row-height));
  }
}

.space-fold {
  display: grid;
  flex: 0 0 var(--nav-row-height);
  place-items: center;
}

.conversations {
  padding-inline-start: var(--space-1);
  margin-inline-start: var(--space-3);
}

.conversation {
  flex: 1;
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-1);
  color: var(--color-text-on-dark);
  font: var(--font-detail);
}

.conversation-label {
  flex: 1;
  min-width: 0;
}

.nav-caption,
.conversation-more {
  padding-inline: var(--space-2);
  margin: 0;
  color: var(--color-navigation-text-muted);
  font: var(--font-note);
}
</style>
