<script setup lang="ts">
/**
 * A space name opens its board, independently of the fold beside it. data-nav-space
 * identifies a space and data-nav-session the conversation opened by a row in it.
 * data-nav-spaces is the scrollable list, separate from the live queue.
 * A space starts folded to the number of its conversations, which stands beside its name
 * (`data-nav-count`), and while it is folded over the conversation on screen its name is marked.
 * Searching temporarily reveals matches beyond both folds and the preview limit.
 */
import { computed, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import NavList from '@/widgets/app-nav/components/NavList.vue'
import NavListHeading from '@/widgets/app-nav/components/NavListHeading.vue'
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
import { holdsTerm, termOf } from '@/shared/lib/textFold.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'
import CountBadge from '@/shared/ui/CountBadge.vue'
import InfoTip from '@/shared/ui/InfoTip.vue'
import LineEnd from '@/shared/ui/LineEnd.vue'
import OrderGrip from '@/shared/ui/OrderGrip.vue'
import SessionSign from '@/shared/ui/SessionSign.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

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
function toggleSpaces() {
  if (!props.touch) props.open.set('spaces', !expanded.value)
}
const list = useTemplateRef<InstanceType<typeof NavList>>('list')
const words = ref('')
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
        holdsActive: rows.some((row) => row.target.session_id === props.activeSession),
        count: rows.length,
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

const arrow = (expanded: boolean) => (expanded ? 'chevron-down' : 'chevron-right')
/** The space on screen, or the one folded over the conversation on screen. */
const markedSpace = (group: SpaceGroup & { expanded: boolean; holdsActive: boolean }) =>
  (group.current && !props.activeSession) || (group.holdsActive && !group.expanded)
    ? 'location'
    : undefined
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

defineExpose({ focusHeading: () => list.value?.focusHeading() })
</script>

<template>
  <section
    class="spaces-panel"
    :class="{ 'spaces-panel-touch': touch, 'spaces-folded': !expanded }"
    :aria-label="t('liveWork.chats')"
  >
    <NavList
      ref="list"
      v-model="words"
      section="spaces"
      :list-id="prefix"
      :open="open"
      :touch="touch"
    >
      <template #heading>
        <NavListHeading
          class="spaces-toggle"
          icon="conversations"
          :label="t('liveWork.chats')"
          :action="spaceAction"
          :expanded="expanded"
          :controls="prefix"
          :fixed="touch"
          :aria-keyshortcuts="sectionOrder?.keys"
          @keydown="shortcut($event, sectionOrder)"
          @click="toggleSpaces"
        />
      </template>
      <template #actions>
        <InfoTip :label="t('liveWork.chatScope')">
          <template #trigger="{ toggle: toggleTip, popup }">
            <VButton
              v-tooltip.name="t('liveWork.chatScope')"
              variant="ghost"
              :size="actionSize"
              :aria-label="t('liveWork.chatScope')"
              :aria-expanded="popup.expanded"
              :aria-controls="popup.controls"
              icon
              @click="toggleTip"
            >
              <VIcon
                name="info"
                :size="16"
              />
            </VButton>
          </template>
          {{ t('liveWork.chatRule', { count: PREVIEW }) }}
        </InfoTip>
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
      </template>
      <template #order><slot /></template>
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
            :aria-description="t('liveWork.chatCount', { count: group.count }, group.count)"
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
            class="space-name"
            :aria-keyshortcuts="group.order?.keys"
            :href="serializePlatformRoute(group.route)"
            :aria-current="markedSpace(group)"
            @keydown="shortcut($event, group.order)"
            @click="takeLinkPress($event) && emit('go', group.route)"
            @auxclick="takeLinkPress($event) && emit('go', group.route)"
          >
            <span class="one-line">{{ group.label }}</span>
            <CountBadge
              v-if="group.count"
              placement="inline"
              aria-hidden="true"
              :value="group.count"
              data-nav-count
            />
          </a>
          <span
            v-else
            v-tooltip.clipped="group.label"
            class="space-name"
          >
            <span class="one-line">{{ group.label }}</span>
            <CountBadge
              v-if="group.count"
              placement="inline"
              aria-hidden="true"
              :value="group.count"
              data-nav-count
            />
          </span>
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
              @click="emit('open-session', row.target, row.label, group.key)"
            >
              <LineEnd class="conversation-lead">
                <SessionSign
                  v-if="row.sign && !store.stale"
                  :sign="row.sign"
                  :turn-complete="row.complete"
                />
              </LineEnd>
              <span
                v-tooltip.clipped="row.label"
                class="conversation-label two-lines"
                >{{ row.label }}</span
              >
              <LineEnd v-if="row.pinned"
                ><VIcon
                  name="pin"
                  :size="14"
              /></LineEnd>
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
    </NavList>
    <span
      role="status"
      class="visually-hidden"
      >{{ announcement }}</span
    >
  </section>
</template>

<style scoped src="@/shared/ui/reveal.css"></style>
<style scoped>
.spaces-panel {
  --nav-row-height: var(--space-6);

  display: flex;
  flex: 1 1 50%;
  flex-direction: column;
  min-height: 0;
  max-height: max-content;
}

.spaces-folded,
.spaces-panel-touch {
  flex: none;
}

.spaces-panel-touch {
  --nav-row-height: var(--size-control-target);
}

/* The move handles are as tall as the rows they stand in. */
.space-head,
.conversation-row {
  --size-control-inline: var(--nav-row-height);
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
  display: flex;
  flex: 1;
  gap: var(--space-2);
  align-items: center;
  min-width: 0;
  padding-inline: var(--space-1);
  margin-inline-start: calc(-1 * var(--space-1));

  &:not([href]) {
    background: transparent;
    cursor: default;
  }

  &:first-child {
    margin-inline-start: calc(var(--space-nav-lead) - var(--space-1));
  }
}

.space-fold {
  display: grid;
  flex: 0 0 var(--space-nav-lead);
  place-items: center;
  padding-inline: var(--space-nav-inset) var(--space-nav-gap);
}

.conversation {
  flex: 1;
  gap: var(--space-1);
  align-items: first baseline;
  min-width: 0;
  padding: var(--space-1) var(--space-1) var(--space-1) var(--space-nav-inset);
  color: var(--color-text-on-dark);
  font: var(--font-detail);
}

.conversation-lead {
  flex: 0 0 var(--size-nav-icon);
  justify-content: center;
  margin-inline-end: calc(var(--space-nav-gap) - var(--space-1));
}

.conversation-label {
  flex: 1;
  min-width: 0;
}

.nav-caption,
.conversation-more {
  padding-inline: var(--space-nav-lead) var(--space-1);
  margin: 0;
  color: var(--color-navigation-text-muted);
  font: var(--font-note);
}
</style>
