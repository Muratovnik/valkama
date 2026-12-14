<script setup lang="ts">
/**
 * A space name opens its board, independently of the fold beside it. data-nav-space
 * identifies a space and data-nav-session the conversation opened by a row in it.
 * data-nav-spaces is the scrollable list, separate from the live queue.
 * Searching temporarily reveals matches beyond both folds and the preview limit.
 */
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { NavShown, NavTarget } from '@/widgets/app-nav/components/NavWorkTree.vue'
import type { NavOpen } from '@/widgets/app-nav/composables/useNavOpen.ts'
import { conversations } from '@/widgets/app-nav/utils/conversations.ts'

import { spaceActions, useSpaceWindow } from '@/features/space-window/spaceWindowHost.ts'

import { planningSpaceRoute } from '@/shared/api/planningTarget.ts'
import { sameSpace } from '@/shared/api/platformPlanningRefs.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { distinguishedSpaceName, useSpaceNames } from '@/shared/lib/spaceNames.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'
import SessionSign from '@/shared/ui/SessionSign.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  activeSession: string | null
  currentSpace: PlanningSpaceRef | null
  open: NavOpen
  shown: NavShown | null
  target: NavTarget
  touch: boolean
}>()
const emit = defineEmits<{
  'go': [route: PlatformRoute]
  'open-session': [target: TranscriptTarget, title: string, space: string]
}>()

const PREVIEW = 5
const { t } = useI18n()
const store = useLiveWorkStore()
const opener = useSpaceWindow()
const createSpace = computed(() => (opener?.creatable() ? opener.create : null))
const actionSize = computed(() => (props.touch ? 'default' : 'inline'))
const spaces = useSpaceNames()
const prefix = useId()
const expanded = computed(() => props.touch || props.open.isOpen('spaces'))
const toggleSpaces = () => props.open.set('spaces', !expanded.value)
const words = ref('')
const query = computed(() => words.value.trim().toLowerCase())
const folded = ref(new Set<string>())
watch(query, () => folded.value.clear())

interface Group {
  current: boolean
  id: string
  key: string
  label: string
  route: PlatformRoute | null
  rows: ReturnType<typeof conversations>
}

function isCurrent(route: PlatformRoute | null, key: string) {
  return props.currentSpace && route?.scope.kind === 'space'
    ? sameSpace(route.scope.space_ref, props.currentSpace)
    : props.shown?.key === key
}

const groups = computed(() => {
  const turns = store.frame?.turns
  const unnamed = t('liveWork.unnamed')
  const bySpace = new Map<string, Group>()
  for (const space of spaces.value) {
    const { data_scope_id, space_key: key } = space
    const id = `${data_scope_id}-${key}`
    const primary = props.target({ key, reference: null })
    const local =
      primary?.scope.kind === 'space' && primary.scope.space_ref.data_scope_id === data_scope_id
    bySpace.set(id, {
      id,
      key,
      label: distinguishedSpaceName(spaces.value, space),
      current: props.currentSpace
        ? sameSpace(space, props.currentSpace)
        : local && props.shown?.key === key,
      route: local ? primary : planningSpaceRoute({ data_scope_id, space_key: key }),
      rows: [],
    })
  }
  for (const space of store.spaces) {
    if (space.rows.length && !space.sessions.length && space.rows.every((row) => row.fading))
      continue
    const key = space.key
    const route = props.target({ key, reference: null })
    const id = route?.scope.kind === 'space' ? `${route.scope.space_ref.data_scope_id}-${key}` : key
    bySpace.set(id, {
      id,
      key,
      label: bySpace.get(id)?.label ?? space.name,
      route,
      current: isCurrent(route, key),
      rows: conversations(space.rows, space.sessions, turns, unnamed),
    })
  }
  if (store.elsewhere.length) {
    bySpace.set('elsewhere', {
      id: 'elsewhere',
      key: '',
      label: t('liveWork.elsewhere'),
      route: null,
      current: false,
      rows: conversations([], store.elsewhere, turns, unnamed),
    })
  }
  return [...bySpace.values()].sort((a, b) => Number(b.current) - Number(a.current))
})

const visible = computed(() =>
  groups.value.flatMap((group) => {
    const { key, label, rows, id } = group
    const scope = group.route?.scope
    const match = `${key} ${label}`.toLowerCase().includes(query.value)
    const found = match
      ? rows
      : rows.filter((row) => row.keywords.some((word) => word.toLowerCase().includes(query.value)))
    if (!match && !found.length) return []
    const all = props.open.isOpen(`more:${id}`)
    const preview = found.filter(
      (row, i) => i < PREVIEW || row.pinned || row.target.session_id === props.activeSession,
    )
    return [
      {
        ...group,
        actions: scope?.kind === 'space' ? spaceActions(opener, scope.space_ref, t) : [],
        rows: (all || query.value ? found : preview).map((row) => ({
          ...row,
          sign: row.status === 'turnComplete' ? ('waiting' as const) : row.status,
          complete: row.status === 'turnComplete',
        })),
        expanded: query.value ? !folded.value.has(id) : props.open.isOpen(`chats:${id}`),
        more: query.value ? 0 : found.length - preview.length,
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
const markedSpace = (group: Group) =>
  group.current && !props.activeSession ? 'location' : undefined
const currentSession = (id: string) => (props.activeSession === id ? 'page' : undefined)
const moreLabel = (all: boolean, count: number) =>
  all ? t('liveWork.less') : t('liveWork.more', { count })
const toggleAll = (id: string, all: boolean) => props.open.set(`more:${id}`, !all)

function describe(row: Group['rows'][number]) {
  const state = row.status && t(`liveWork.doing.${row.status}`)
  return [store.stale ? t('liveWork.stale') : state, row.pinned && t('liveWork.pinnedGroup')]
    .filter(Boolean)
    .join(' · ')
}
</script>

<template>
  <section
    class="spaces-panel"
    :class="{ 'spaces-panel-touch': touch, 'spaces-folded': !expanded }"
    :aria-label="t('liveWork.spaces')"
  >
    <div class="spaces-heading">
      <span v-if="touch">{{ t('liveWork.spaces') }}</span>
      <VButton
        v-else
        class="spaces-toggle"
        variant="ghost"
        size="inline"
        :aria-expanded="expanded"
        :aria-controls="prefix"
        @click="toggleSpaces"
      >
        {{ t('liveWork.spaces') }}
        <VIcon
          :name="arrow(expanded)"
          :size="16"
        />
      </VButton>
      <VButton
        v-if="createSpace"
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
    </div>
    <div
      v-show="expanded"
      :id="prefix"
      class="nav-spaces"
      :class="{ 'nav-spaces-touch': touch }"
      data-nav-spaces
    >
      <VTextInput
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
      >
        <header class="space-head reveal-row">
          <button
            v-if="group.rows.length"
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
            :href="serializePlatformRoute(group.route)"
            :aria-current="markedSpace(group)"
            @click.exact.prevent="emit('go', group.route)"
            >{{ group.label }}</a
          >
          <span
            v-else
            v-tooltip.clipped="group.label"
            class="space-name one-line"
            >{{ group.label }}</span
          >
          <span
            v-if="group.actions.length"
            :class="{ reveal: !touch }"
          >
            <VMenu
              :label="t('spaceWindow.menuNamed', { key: group.key })"
              :entries="group.actions"
              :size="actionSize"
            />
          </span>
        </header>
        <div
          v-if="group.rows.length"
          v-show="group.expanded"
          :id="`${prefix}-${group.id}`"
          class="conversations"
        >
          <button
            v-for="row in group.rows"
            :key="row.target.session_id"
            type="button"
            class="conversation"
            :data-nav-session="row.target.session_id"
            :aria-current="currentSession(row.target.session_id)"
            :aria-description="describe(row)"
            @click="emit('open-session', row.target, row.label, group.key)"
          >
            <SessionSign
              v-if="row.sign && !store.stale"
              :sign="row.sign"
              :turn-complete="row.complete"
            />
            <span
              v-tooltip.clipped="row.label"
              class="conversation-label one-line"
              >{{ row.label }}</span
            >
            <VIcon
              v-if="row.pinned"
              name="pin"
              :size="14"
            />
          </button>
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
  </section>
</template>

<style scoped src="@/shared/ui/reveal.css"></style>
<style scoped src="./navSearch.css"></style>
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
  font: var(--font-control);
}

.spaces-toggle {
  flex: 1;
  justify-content: flex-start;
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
  padding-inline-start: var(--space-3);
}

.conversation {
  gap: var(--space-2);
  width: 100%;
  padding-inline: var(--space-2);
  color: var(--color-text-on-dark);
  font: var(--font-control);
}

.conversation-label {
  flex: 1;
}

.nav-caption,
.conversation-more {
  padding-inline: var(--space-2);
  margin: 0;
  color: var(--color-navigation-text-muted);
  font: var(--font-note);
}
</style>
