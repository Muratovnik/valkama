<script lang="ts">
/**
 * How far a space's name stands in from the list's start in the phone's panel: the head's
 * padding, the fold's finger-wide lead and the gap after it, as the style below lays out.
 */
export const NAME_INDENT_TOUCH = 'calc(var(--size-control-target) + var(--space-1) * 2)'
</script>

<script setup lang="ts">
/**
 * The side panel's list: each space the frame names, folded or open, with its work under it,
 * and after them the sessions that are under no space.
 *
 * Under a space's head stands the work to follow now, items and the sessions on no item in
 * one run, a row that asks first and then the freshest, each on two lines (`liveList`). Then
 * up to four rows fold the rest, each drawn only when it holds something and named by what
 * it holds: other tasks in the same sessions, the items held by a session at work on others, what has waited for over four
 * hours, and the items silent for over a day. Each starts folded, opens in place and keeps
 * its place when it does, so nothing above it moves. Last, under a caption of their own, the
 * pinned items not on view. The sessions under no space stand under a head of their own,
 * with their own fold of long waits.
 *
 * Every row's number stands in a column as wide as the list's longest number, folded rows
 * included, so the titles start at one x and opening a fold widens nothing.
 *
 * A space's head is its key and name, which lead to its board, and a fold before them in
 * the lead's column. With nothing to show the list says that nobody is working, quietly,
 * in the room a row takes, as a caption of what holds it: under the rail entry's label,
 * which the rail's group hands down as `--nav-label-start` (`AppNav`), and in the
 * phone's panel where the spaces' names would start, which is where its heading starts
 * (`NAME_INDENT_TOUCH`).
 *
 * On the rail Escape folds the fold or the space around focus and gives focus to its fold;
 * folded, the next Escape goes on to the one around it, and past the spaces to the list
 * itself (`NavWorkGroup`). In the phone's panel Escape closes the panel. Each space and each
 * fold says which it is (`data-nav-node`: `space:<key>`, or the fold's kind and its space's key),
 * which is how Escape finds the one around focus, and the pinned stand in a group of their own
 * (`role="group"`), so the work to follow now is what a space holds outside both.
 */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import NavWorkFold from '@/widgets/app-nav/components/NavWorkFold.vue'
import NavWorkRows from '@/widgets/app-nav/components/NavWorkRows.vue'
import type { NavNode, NavOpen } from '@/widgets/app-nav/composables/useNavOpen.ts'
import { liveList, matchingWork, rowNumber } from '@/widgets/app-nav/utils/liveList.ts'
import type { LiveEntry, LiveList } from '@/widgets/app-nav/utils/liveList.ts'
import { longFoldLabel } from '@/widgets/app-nav/utils/liveWords.ts'

import type { LiveSession } from '@/shared/api/liveFrameModel.ts'
import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import type { ShownSpace } from '@/shared/lib/liveWorkRows.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'
import CountBadge from '@/shared/ui/CountBadge.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

/** Which space and card are on show, so their rows can say so. */
export interface NavShown {
  key: string
  reference: string | null
}

/** Where a space or one of its rows leads, as the shell routes it. */
export type NavTarget = (place: { key: string; reference: string | null }) => PlatformRoute | null

const props = defineProps<{
  /** The sessions whose folder lies under no space. */
  elsewhere: readonly LiveSession[]
  open: NavOpen
  prefix: string
  shown: NavShown | null
  size: 'rail' | 'touch'
  spaces: readonly ShownSpace[]
  target: NavTarget
}>()

const emit = defineEmits<{ go: [route: PlatformRoute] }>()

const { t } = useI18n()
const store = useLiveWorkStore()

/** Search opens matching branches temporarily. Ending it restores the device's folds. */
const search = useTemplateRef<InstanceType<typeof VTextInput>>('search')
const words = ref('')
const query = computed(() => words.value.trim().toLowerCase())
const folded = ref(new Set<NavNode>())
watch(query, () => folded.value.clear())

const isOpen = (node: NavNode) => (query.value ? !folded.value.has(node) : props.open.isOpen(node))
function setOpen(node: NavNode, open: boolean) {
  if (!query.value) props.open.set(node, open)
  else if (open) folded.value.delete(node)
  else folded.value.add(node)
}

/** A row that folds some of a space's work away, and the rows it folds. */
interface Fold {
  entries: readonly LiveEntry[]
  fold: string
  id: string
  node: NavNode
  open: boolean
  words: string
}

/** A space, or the sessions under none (`space` null): its head, its rows and its folds. */
interface SpaceTree {
  branch: string
  count: number
  fold: string
  folded: boolean
  folds: Fold[]
  href: string | undefined
  key: string
  label: string
  list: LiveList
  node: NavNode
  pinnedHeading: string
  route: PlatformRoute | null
  space: ShownSpace | null
  rowRoute: (reference: string) => PlatformRoute | null
}

/** The folds in the order they stand, and the words each is named by. */
const FOLDS = [
  ['related', 'liveWork.relatedMore'],
  ['held', 'liveWork.heldMore'],
  ['long', 'liveWork.longMore'],
  ['quiet', 'liveWork.quietMore'],
] as const

// The header total includes current work once per session. A departing
// task may still be fading in place, and the long-wait folds remain usable.
const visibleCount = (list: LiveList) =>
  list.live.filter((entry) => entry.kind === 'session' || !entry.row.fading).length

/** The folds of a list, each drawn only when it holds something; `at` makes their ids. */
function foldsOf(list: LiveList, key: string, at: string): Fold[] {
  return FOLDS.filter(([kind]) => list[kind].length > 0).map(([kind, words]) => {
    const node: NavNode = `${kind}:${key}`
    const id = `${props.prefix}-${kind}-${at}`
    const count = list[kind].length
    const open = isOpen(node)
    const said =
      kind === 'long' ? longFoldLabel(t, list.long, store.frame?.turns) : t(words, { count }, count)
    return { entries: list[kind], fold: `${id}-fold`, id, node, open, words: said }
  })
}

function spaceTree(space: ShownSpace, ordered: LiveList): SpaceTree {
  const node: NavNode = `space:${space.key}`
  const route = props.target({ key: space.key, reference: null })
  const list = matchingWork(ordered, query.value, `${space.key} ${space.name}`)
  return {
    branch: `${props.prefix}-space-${space.key}`,
    count: visibleCount(list),
    fold: `${props.prefix}-space-${space.key}-fold`,
    folded: !isOpen(node),
    folds: foldsOf(list, space.key, space.key),
    href: route === null ? undefined : serializePlatformRoute(route),
    key: space.key,
    label: t('liveWork.space', { key: space.key, name: space.name }),
    list,
    node,
    pinnedHeading: `${props.prefix}-pinned-${space.key}`,
    route,
    rowRoute: (reference: string) => props.target({ key: space.key, reference }),
    space,
  }
}

/** The sessions under no space, as a space of their own with no board and no items. */
function elsewhereTree(): SpaceTree {
  const list = matchingWork(elsewhere.value, query.value, t('liveWork.elsewhere'))
  return {
    branch: `${props.prefix}-elsewhere`,
    count: visibleCount(list),
    fold: `${props.prefix}-elsewhere-fold`,
    folded: !isOpen('elsewhere'),
    folds: foldsOf(list, '', 'elsewhere'),
    href: undefined,
    key: '',
    label: t('liveWork.elsewhere'),
    list,
    node: 'elsewhere',
    pinnedHeading: '',
    route: null,
    rowRoute: () => null,
    space: null,
  }
}

/** Ordering is a property of the frame. Typing only filters it. */
const ordered = computed(() =>
  props.spaces.map((space) => ({
    space,
    list: liveList(space.rows, space.sessions),
  })),
)
const elsewhere = computed(() => liveList([], props.elsewhere))
const trees = computed<SpaceTree[]>(() =>
  [
    ...ordered.value.map(({ space, list }) => spaceTree(space, list)),
    ...(props.elsewhere.length > 0 ? [elsewhereTree()] : []),
  ].filter(({ list, folds }) => list.live.length || folds.length || list.pinned.length),
)
const touch = computed(() => props.size === 'touch')
const searchSize = computed(() => (touch.value ? 'default' : 'compact'))
const empty = computed(() => trees.value.length === 0)
const emptyNote = useTemplateRef<HTMLElement>('emptyNote')
const showSearch = computed(() => !empty.value || Boolean(words.value))
watch(showSearch, async (visible) => {
  if (visible || document.activeElement !== search.value?.control()) return
  await nextTick()
  placeFocus(emptyNote.value)
})
const emptyLabel = computed(() => {
  if (query.value) return t('liveWork.noMatches')
  return t(store.stale ? 'liveWork.stale' : 'liveWork.empty')
})
/** A sizing sample as long as the widest number in the tree, including folded items. */
const numberColumn = computed(() => {
  const entries = trees.value.flatMap(({ list }) => Object.values(list).flat())
  let digits = 1
  for (const entry of entries) {
    if (entry.kind === 'item') digits = Math.max(digits, rowNumber(entry.row.reference).length)
  }
  return digits > 1 ? { '--nav-row-width-digits': `"${'0'.repeat(digits)}"` } : undefined
})

/** A name cut short says itself beside the rail; the phone's panel has no room beside it. */
const nameHint = (entry: SpaceTree) => (touch.value ? null : entry.label)
const foldLabel = (entry: SpaceTree) => t('liveWork.group', { name: entry.label })
const currentIn = (entry: SpaceTree) =>
  entry.space !== null && props.shown?.key === entry.key ? props.shown.reference : null
const spaceCurrent = (entry: SpaceTree) =>
  entry.space !== null && props.shown?.key === entry.key && props.shown.reference === null
    ? 'page'
    : undefined

function toggle(entry: SpaceTree) {
  setOpen(entry.node, entry.folded)
}

function toggleFold(fold: Fold) {
  setOpen(fold.node, !fold.open)
}

function pressSpace(event: MouseEvent, entry: SpaceTree) {
  if (entry.route === null || event.button !== 0) return
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
  event.preventDefault()
  emit('go', entry.route)
}

/** Fold the innermost open node around focus, and give focus to its fold. */
function escape(event: KeyboardEvent) {
  if (event.isComposing) {
    event.stopPropagation()
    return
  }
  if (words.value) {
    event.preventDefault()
    event.stopPropagation()
    words.value = ''
    placeFocus(search.value?.control() ?? null)
    return
  }
  if (props.size !== 'rail' || !(event.target instanceof Element)) return
  let group = event.target.closest<HTMLElement>('[data-nav-node]')
  while (group) {
    const node = group.dataset.navNode as NavNode
    if (props.open.isOpen(node)) {
      event.preventDefault()
      event.stopPropagation()
      props.open.set(node, false)
      placeFocus(group.querySelector<HTMLElement>(`#${CSS.escape(group.dataset.navFold ?? '')}`))
      return
    }
    group = group.parentElement?.closest<HTMLElement>('[data-nav-node]') ?? null
  }
}
</script>

<template>
  <!-- The keys land here on their way up from the controls inside the list. -->
  <!-- eslint-disable-next-line vuejs-accessibility/no-static-element-interactions -->
  <div
    class="nav-tree"
    :class="{ 'nav-tree-touch': touch }"
    @keydown.esc="escape"
  >
    <VTextInput
      v-if="showSearch"
      ref="search"
      v-model="words"
      autocomplete="off"
      type="search"
      class="nav-search nav-tree-search"
      :label="t('liveWork.search')"
      :placeholder="t('liveWork.search')"
      :short-placeholder="t('liveWork.searchShort')"
      :size="searchSize"
      :spellcheck="false"
      hide-label
    />
    <p
      v-if="empty"
      ref="emptyNote"
      role="status"
      tabindex="-1"
      class="nav-tree-note nav-tree-empty"
    >
      <span
        v-tooltip.clipped="emptyLabel"
        class="nav-tree-note-words one-line"
        >{{ emptyLabel }}</span
      >
    </p>
    <ul
      v-else
      class="nav-tree-spaces"
      :style="numberColumn"
      data-hint-walk
    >
      <li
        v-for="entry in trees"
        :key="entry.node"
        class="nav-tree-space"
        :data-nav-node="entry.node"
        :data-nav-fold="entry.fold"
      >
        <div class="nav-tree-head">
          <button
            :id="entry.fold"
            v-tooltip.name="foldLabel(entry)"
            class="nav-tree-fold"
            type="button"
            :aria-expanded="!entry.folded"
            :aria-controls="entry.branch"
            :aria-label="foldLabel(entry)"
            @click="toggle(entry)"
          >
            <VIcon
              class="nav-tree-chevron"
              name="chevron-right"
              :size="14"
            />
          </button>
          <a
            v-if="entry.href"
            v-tooltip.clipped="nameHint(entry)"
            class="nav-tree-space-name nav-tree-space-link one-line"
            :href="entry.href"
            :aria-current="spaceCurrent(entry)"
            @click="pressSpace($event, entry)"
            >{{ entry.label }}</a
          >
          <span
            v-else-if="entry.space"
            v-tooltip.detail="{ text: t('liveWork.noProject'), words: entry.label }"
            class="nav-tree-space-name one-line"
            >{{ entry.label }}</span
          >
          <span
            v-else
            v-tooltip.clipped="nameHint(entry)"
            class="nav-tree-space-name one-line"
            >{{ entry.label }}</span
          >
          <CountBadge
            v-if="entry.count && !store.stale"
            placement="inline"
            :value="entry.count"
            :label="t('liveWork.open', { count: entry.count })"
          />
        </div>
        <div
          v-show="!entry.folded"
          :id="entry.branch"
          class="nav-tree-body"
        >
          <NavWorkRows
            v-if="entry.list.live.length > 0"
            :entries="entry.list.live"
            :current="currentIn(entry)"
            :lines="2"
            :route="entry.rowRoute"
            :size="size"
            @go="(next) => emit('go', next)"
          />
          <NavWorkFold
            v-for="fold in entry.folds"
            :key="fold.node"
            :entries="fold.entries"
            :fold-id="fold.fold"
            :list-id="fold.id"
            :node="fold.node"
            :open="fold.open"
            :words="fold.words"
            :current="currentIn(entry)"
            :route="entry.rowRoute"
            :size="size"
            @toggle="toggleFold(fold)"
            @go="(next) => emit('go', next)"
          />
          <div
            v-if="entry.list.pinned.length > 0"
            class="nav-tree-pinned"
            role="group"
            :aria-labelledby="entry.pinnedHeading"
          >
            <p
              :id="entry.pinnedHeading"
              class="nav-tree-note nav-tree-note-nested"
            >
              <span class="nav-tree-note-words">{{ t('liveWork.pinnedGroup') }}</span>
            </p>
            <NavWorkRows
              :entries="entry.list.pinned"
              :current="currentIn(entry)"
              :lines="1"
              :route="entry.rowRoute"
              :size="size"
              @go="(next) => emit('go', next)"
            />
          </div>
        </div>
      </li>
    </ul>
  </div>
</template>

<style scoped src="./navSearch.css"></style>
<style scoped>
/* The column the list counts from: the start padding of a space's head and the width of
   the lead its fold stands in. A row indents by one step of 12px from the same start
   (`NavWorkRow`, with the same values), and so does each row that folds work away, so
   their folds and signs stand in one column and their numbers and words in the next. On a
   phone the lead is a finger wide and the arrow keeps to the room before a row's sign. */
.nav-tree {
  --nav-tree-lead: 24px;
  --nav-tree-arrow-end: 0;

  display: grid;
  gap: var(--space-half);
  min-width: 0;
}

.nav-tree-search {
  margin: var(--space-1);
}

.nav-tree-spaces {
  --nav-row-width-digits: '0';

  display: grid;
  gap: var(--space-2);
  padding: 0;
  margin: 0;
  list-style: none;
}

.nav-tree-space,
.nav-tree-body,
.nav-tree-pinned {
  display: grid;
  gap: var(--space-half);
}

.nav-tree-head {
  display: grid;
  grid-template-columns: var(--nav-tree-lead) minmax(0, 1fr) auto;
  gap: var(--space-1);
  align-items: center;
  min-height: var(--size-control-inline);
  padding-inline: var(--space-1);
}

.nav-tree-fold {
  display: inline-flex;
  justify-content: center;
  align-items: center;
  inline-size: var(--nav-tree-lead);
  min-block-size: var(--size-control-inline);
  padding-block: 0;
  padding-inline: 0 calc(var(--nav-tree-arrow-end));
  border: 0;
  color: var(--color-navigation-text-muted);
  background: none;
  border-radius: var(--radius-status);
  cursor: pointer;

  &:hover {
    color: var(--color-text-on-dark);
  }

  &:focus-visible {
    outline-offset: -2px;
  }

  &[aria-expanded='true'] .nav-tree-chevron {
    rotate: 90deg;
  }
}

.nav-tree-chevron {
  transition: rotate var(--duration-quick) var(--ease-out);

  @media (prefers-reduced-motion: reduce) {
    transition: none;
  }
}

.nav-tree-space-name {
  justify-self: start;
  max-width: 100%;
  color: var(--color-navigation-text-muted);
  font: var(--font-group-heading);
  text-decoration: none;
  border-radius: var(--radius-status);
}

.nav-tree-space-link {
  &:hover,
  &[aria-current='page'] {
    color: var(--color-text-on-dark);
  }

  &:focus-visible {
    outline-offset: 0;
  }
}

/* A caption, not a place: its words start where the names of its level do. */
.nav-tree-note {
  display: flex;
  align-items: center;
  min-height: var(--size-control-inline);
  padding-inline: calc(var(--nav-tree-lead) + var(--space-1) * 2) var(--space-1);
  margin: 0;
  color: var(--color-navigation-text-muted);
  font: var(--font-detail);
}

.nav-tree-note-nested {
  padding-inline-start: calc(var(--space-3) + var(--nav-tree-lead) + var(--space-1) * 2);
}

/* With no space to name, the line is a caption of what holds the list: under the rail
   entry's label, and in the phone's panel where a name would start. */
.nav-tree-empty {
  --nav-tree-empty-start: var(--nav-label-start, calc(var(--nav-tree-lead) + var(--space-1) * 2));

  padding-inline-start: calc(var(--nav-tree-empty-start));
}

.nav-tree-touch {
  --nav-tree-lead: var(--size-control-target);
  --nav-tree-arrow-end: var(--size-control-inline);

  .nav-tree-head,
  .nav-tree-note {
    min-height: var(--size-control-target);
  }

  .nav-tree-fold {
    min-block-size: var(--size-control-target);
  }

  .nav-tree-space-link {
    align-content: center;
    align-self: stretch;
    min-inline-size: var(--size-control-target);
  }
}
</style>
