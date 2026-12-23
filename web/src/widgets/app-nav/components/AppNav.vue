<script setup lang="ts">
/**
 * The navigation rail: the brand, the destinations, and whether the app is live.
 *
 * A pair keeps its two panes when the rail can move above them. Beside a pair the folded rail's
 * spaces button opens the spaces in a menu at the rail when the open rail would not fit, so
 * asking for them never moves the panes. The rail and the menu each declare a
 * `nav` container so their entries can respond to the width actually available.
 *
 * Its width is the reader's: its right edge is a window splitter, dragged or stepped
 * with the arrow keys between the narrowest and the widest the window leaves it, and
 * kept for the next visit (`useDrawerWidth`, as a drawer's edge is). A narrow
 * window opens the same labelled destinations from the top bar.
 */
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import NavConnectionButton, {
  connectionTroubled,
} from '@/widgets/app-nav/components/NavConnectionButton.vue'
import NavListHeading from '@/widgets/app-nav/components/NavListHeading.vue'
import NavModuleList from '@/widgets/app-nav/components/NavModuleList.vue'
import NavSpaces from '@/widgets/app-nav/components/NavSpaces.vue'
import NavWorkActions from '@/widgets/app-nav/components/NavWorkActions.vue'
import NavWorkGroup from '@/widgets/app-nav/components/NavWorkGroup.vue'
import { useDiagnosticsSignal } from '@/widgets/app-nav/composables/useDiagnosticsSignal.ts'
import { useNavOpen } from '@/widgets/app-nav/composables/useNavOpen.ts'
import { useNavOrder } from '@/widgets/app-nav/composables/useNavOrder.ts'
import { useSpaceGroups } from '@/widgets/app-nav/composables/useSpaceGroups.ts'
import type { NavShown, NavTarget } from '@/widgets/app-nav/composables/useSpaceGroups.ts'

import type { PendingCount } from '@/features/input-requests/composables/useInputRequests.ts'
import { REQUESTS_MODULE } from '@/features/input-requests/utils/requestsAddress.ts'

import type {
  ModuleId,
  ModuleManifest,
  NavigationGroup,
} from '@/shared/api/platformModuleContract.ts'
import type { PlanningSpaceRef } from '@/shared/api/platformPlanningRefs.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { focusOnNothing } from '@/shared/lib/focusRight.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import {
  NAV_DEFAULT_WIDTH,
  NAV_ICON_WIDTH,
  NAV_MAX_WIDTH,
  NAV_MIN_WIDTH,
  NAV_TOP_BAR_WIDTH,
  NAV_WIDTH_STORAGE_KEY,
  NAV_WORKSPACE_ROOM,
  WORKSPACE_PAIR_WIDTH,
} from '@/shared/lib/shellLayout.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'
import BrandMark from '@/shared/ui/BrandMark.vue'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import OrderGrip from '@/shared/ui/OrderGrip.vue'
import OverlayResizer from '@/shared/ui/OverlayResizer.vue'
import { overlayAllowsPagePointer } from '@/shared/ui/overlayStack.ts'
import { vScrimOpening } from '@/shared/ui/scrimOpenings.ts'
import SemanticState from '@/shared/ui/SemanticState.vue'
import SidePanel from '@/shared/ui/SidePanel.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import { useDrawerWidth } from '@/shared/ui/useDrawerWidth.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'

const props = withDefaults(
  defineProps<{
    /** The section showing; null when the address names none. */
    active: ModuleId | null
    modules: readonly ModuleManifest[]
    activeSession?: string | null
    badges?: Partial<Record<ModuleId, number>>
    connection?: 'connecting' | 'live' | 'reconnecting'
    currentSpace?: PlanningSpaceRef | null
    /** The space and card on show, for the list of work going on now. */
    liveShown?: NavShown | null
    /** Where a row of that list leads; without it the list is not drawn. */
    liveTarget?: NavTarget | null
    paired?: boolean
    pendingRequestCount?: PendingCount | null
    refreshing?: boolean
    workspaceMinimum?: number
  }>(),
  {
    paired: false,
    workspaceMinimum: WORKSPACE_PAIR_WIDTH,
    currentSpace: null,
    activeSession: null,
    badges: () => ({}),
    connection: 'connecting',
    liveShown: null,
    liveTarget: null,
    refreshing: false,
    pendingRequestCount: null,
  },
)

const emit = defineEmits<{
  'find': []
  'go': [route: PlatformRoute]
  'home': []
  'navigate': [module: ModuleId]
  'open-session': [target: TranscriptTarget, title: string, space: string]
  'prefetch': [module: ModuleId, trigger: 'hover' | 'focus']
  'refresh': []
  'requests': []
}>()

const { t } = useI18n()
const GROUPS: readonly NavigationGroup[] = ['work', 'understand', 'capabilities']

/** «Needs my answer» has a row of its own over the sections, with its count. */
const destinations = computed(() =>
  GROUPS.flatMap((group) =>
    props.modules.filter(
      (module) => module.navigation_group === group && module.module_id !== REQUESTS_MODULE,
    ),
  ),
)
const onRequests = computed(() => props.active === REQUESTS_MODULE)
const planningIcon = computed(
  () =>
    destinations.value.find((module) => module.module_id === 'planning')?.icon_key ??
    'layout-dashboard',
)

const systemModules = computed(() =>
  props.modules.filter((module) => module.navigation_group === 'system'),
)

const diagnosticsSignal = useDiagnosticsSignal()
const signals = computed(() =>
  diagnosticsSignal.value ? { settings: diagnosticsSignal.value } : undefined,
)

const navOpen = useNavOpen()
function openSession(target: TranscriptTarget, title: string, space: string) {
  menuOpen.value = false
  emit('open-session', target, title, space)
}
const liveListId = `nav-live-${useId()}`
const liveFoldId = `${liveListId}-fold`
const liveExpanded = computed(() => navOpen.isOpen('work'))
const overview = computed(() => props.active === 'planning' && !props.currentSpace)
const queueAction = computed(() =>
  t(liveExpanded.value ? 'liveWork.hideQueue' : 'liveWork.showQueue'),
)
const liveStore = useLiveWorkStore()
const liveControls = computed(() => (liveStore.frame === null ? undefined : liveListId))
const liveLabel = computed(() => (liveStore.stale ? t('liveWork.stale') : t('liveWork.queue')))
const liveCount = computed(() => (liveStore.stale ? 0 : liveStore.count))
const liveName = computed(() =>
  liveStore.stale || !liveStore.frame
    ? liveLabel.value
    : t('liveWork.open', { count: liveStore.count }),
)
/** A row of the list, or its space's name, is the page on show. */
const liveWithin = computed(() => {
  const shown = props.liveShown
  const space = shown ? liveStore.spaces.find((each) => each.key === shown.key) : undefined
  return Boolean(
    shown &&
    space &&
    (shown.reference === null || space.rows.some((row) => row.reference === shown.reference)),
  )
})
const toggleLive = () => navOpen.set('work', !liveExpanded.value)

const railId = `nav-rail-${useId()}`
const menuId = `${railId}-menu`
const menuOpen = ref(false)
const helpOpen = ref(false)
function closeHelp() {
  helpOpen.value = false
}
const menuBody = useTemplateRef<HTMLElement>('menu-body')
const menuControls = computed(() => (menuBody.value ? menuId : undefined))
const menuTarget = computed(() => menuBody.value ?? undefined)
const {
  beginResize,
  collapsed,
  drawerMaximum,
  drawerMinimum,
  drawerWidth,
  preferredDrawerWidth,
  resizeFromKeyboard,
  resizeStartWidth,
  resizing,
  restoreDrawerWidth,
  toggleCollapsed,
  viewportWidth,
} = useDrawerWidth({
  active: () => !across.value,
  collapsible: true,
  defaultWidth: () => NAV_DEFAULT_WIDTH,
  edge: 'end',
  foldedWidth: NAV_ICON_WIDTH,
  maxWidth: (viewport) =>
    Math.min(
      NAV_MAX_WIDTH,
      Math.max(
        NAV_MIN_WIDTH,
        viewport - (props.paired ? props.workspaceMinimum : NAV_WORKSPACE_ROOM),
      ),
    ),
  minWidth: () => NAV_MIN_WIDTH,
  resizable: () => true,
  storageKey: () => NAV_WIDTH_STORAGE_KEY,
})
restoreDrawerWidth()
// Use the reader's choice here. The width available to a drag already
// stops at the edge of the two panes and would always appear to fit.
const openWidth = computed(() =>
  Math.min(NAV_MAX_WIDTH, Math.max(NAV_MIN_WIDTH, preferredDrawerWidth.value)),
)
const besidePair = (width: number) => viewportWidth.value >= props.workspaceMinimum + width
const across = computed(() => {
  if (viewportWidth.value <= NAV_TOP_BAR_WIDTH) return true
  if (!props.paired) return false
  return !besidePair(collapsed.value ? NAV_ICON_WIDTH : openWidth.value)
})
const folded = computed(() => !across.value && collapsed.value)
const widthIcon = computed(() => (folded.value ? 'chevron-right' : 'chevron-left'))
const minimum = computed(() => (folded.value ? NAV_ICON_WIDTH : drawerMinimum.value))
const toggleName = computed(() => t(folded.value ? 'workspace.expandNav' : 'workspace.foldNav'))
/**
 * The folded rail fits beside the two panes and the open one would not: opening it would move
 * navigation to the top and the panes with it, for good. The spaces open in a menu at the
 * folded rail instead, and the rail, its stored width and the panes stay as they are.
 */
const spacesInMenu = computed(() => folded.value && props.paired && !besidePair(openWidth.value))
const spacesBox = useTemplateRef<HTMLElement>('spaces-box')
const spacesOpen = ref(false)
const { arrange, announcement } = useNavOrder()
const DEFAULT_SECTIONS = ['work', 'spaces'] as const
const sections = computed(() => {
  const order = arrange('sections', DEFAULT_SECTIONS, (key) => key)
  const expanded = !folded.value && !across.value
  return (expanded ? order.rows : DEFAULT_SECTIONS).map((key, index) => {
    const label = t(key === 'work' ? 'liveWork.queue' : 'liveWork.chats')
    const controls = expanded ? order.controls(index, label) : undefined
    return {
      key,
      controls,
      shortcut: controls?.shortcut,
      moveLabel: t('liveWork.move', { name: label }),
    }
  })
})
const spaceGroups = useSpaceGroups({
  currentSpace: () => props.currentSpace,
  shown: () => props.liveShown,
  target: () => props.liveTarget,
})
/** Each space with a board, in the order the spaces list shows them; choosing one opens it. */
const spaceEntries = computed<MenuEntry[]>(() =>
  spacesInMenu.value
    ? arrange('spaces', spaceGroups.value, (group) => group.id).rows.flatMap(
        ({ id, label, route }) =>
          route ? [{ key: id, kind: 'action' as const, label, select: () => go(route) }] : [],
      )
    : [],
)
const spacesToggle = useTemplateRef<{ focusHeading: () => void }[]>('spaces')
/** With room for the open rail, it opens, and focus goes to the spaces' heading in it. */
async function showSpaces() {
  toggleCollapsed()
  navOpen.set('spaces', true)
  await nextTick()
  spacesToggle.value?.[0]?.focusHeading()
}
const navPlacement = computed(() => (across.value ? 'top' : 'side'))
const commandLayout = computed(() => (across.value ? 'menu' : 'rail'))
const homeLabel = computed(() => (across.value || folded.value ? t('navigation.home') : undefined))
// The spaces menu lives outside the rail. Capture its focus before closing it
// because resizing can replace both the menu and the rail in the same render.
watch([across, spacesInMenu], async ([top, menu], [wasTop]) => {
  const active = document.activeElement
  const inSpaces = spacesOpen.value || spacesBox.value?.contains(active)
  const moved = top !== wasTop
  const within = inSpaces || (moved && (menuOpen.value || rail.value?.contains(active)))
  spacesOpen.value = false
  if (!top) menuOpen.value = false
  if (!within) return
  await nextTick()
  if (moved) {
    if (focusOnNothing()) settle()
    return
  }
  if (!folded.value || (document.activeElement !== active && !focusOnNothing())) return
  const selector = menu ? 'button[aria-haspopup]' : 'button:not([aria-haspopup])'
  placeFocus(spacesBox.value?.querySelector<HTMLElement>(selector))
})

// Only the guide moves during a drag. A changing grid track would rewrap every
// visible message and move the reading anchor on every pointer event.
const railWidth = computed(() =>
  resizing.value && !folded.value
    ? Math.min(drawerMaximum.value, Math.max(drawerMinimum.value, resizeStartWidth.value))
    : drawerWidth.value,
)
// A custom property lets the top bar override the rail's width.
const railStyle = computed(() => ({ '--size-navigation-chosen-width': `${railWidth.value}px` }))
const guideStyle = computed(() =>
  resizing.value ? { translate: `${drawerWidth.value - railWidth.value}px` } : undefined,
)

/** The foot draws its rule only while it holds the lost connection's control. */
const troubled = computed(() => connectionTroubled(props.connection))
const rail = useTemplateRef<HTMLElement>('rail')
const railPointerOpen = computed(overlayAllowsPagePointer)
/** The connection came back under focus: focus goes to the entry on show, else the first one. */
function settle() {
  if (across.value && !menuOpen.value) {
    placeFocus(rail.value?.querySelector<HTMLElement>('.nav-destinations'))
    return
  }
  const nav = menuBody.value ?? rail.value
  const entries = nav?.querySelectorAll<HTMLElement>('.app-nav-frame button, .app-nav-frame a')
  const current = nav?.querySelector<HTMLElement>('.app-nav-frame [aria-current]')
  placeFocus(current ?? entries?.[0])
}

/** A list reports what was chosen; the shell above decides what to do about it. */
function forwardNavigate(module: ModuleId) {
  menuOpen.value = false
  emit('navigate', module)
}

function home() {
  menuOpen.value = false
  emit('home')
}

function go(route: PlatformRoute) {
  menuOpen.value = false
  emit('go', route)
}

function openCommand(action: 'find' | 'requests' | 'help') {
  menuOpen.value = false
  if (action === 'help') {
    helpOpen.value = true
    return
  }
  if (action === 'find') {
    emit('find')
    return
  }
  emit('requests')
}

function forwardPrefetch(module: ModuleId, trigger: 'hover' | 'focus') {
  emit('prefetch', module, trigger)
}
</script>

<template>
  <!-- The rail is a list of rows: every hint in it stands past its edge, level with its row. -->
  <aside
    :id="railId"
    ref="rail"
    v-scrim-opening="railPointerOpen"
    class="app-nav-shell"
    data-hint-list="rows"
    :class="{ 'is-resizing': resizing, 'nav-across': across, 'nav-icons': folded }"
    :data-navigation="navPlacement"
    :style="railStyle"
  >
    <div
      class="nav-head"
      :class="{ 'has-warning': across && troubled }"
    >
      <button
        v-tooltip.detail="t('navigation.home')"
        class="app-brand"
        type="button"
        :aria-label="homeLabel"
        @click="home"
      >
        <BrandMark
          tone="chrome"
          :size="30"
        />
        <span
          v-tooltip.clipped="t('app.title')"
          class="brand-name one-line"
          >{{ t('app.title') }}</span
        >
      </button>
      <!-- The menu is unmounted when closed. The connection must still announce a loss. -->
      <NavConnectionButton
        v-if="across"
        :connection="connection"
        :refreshing="refreshing"
        top
        @refresh="emit('refresh')"
        @settled="settle"
      />
      <NavWorkGroup
        v-if="across && liveTarget"
        :beside-warning="troubled"
        :fold-id="liveFoldId"
        :list-id="liveListId"
        :open="navOpen"
        :shown="liveShown"
        :target="liveTarget"
        compact
        @go="go"
      />
      <NavWorkActions
        v-if="across"
        layout="top"
        :current="onRequests"
        :pending-count="pendingRequestCount"
        @prefetch="(trigger) => emit('prefetch', REQUESTS_MODULE, trigger)"
        @requests="openCommand('requests')"
      />
      <VButton
        v-if="across"
        v-tooltip.name="{ text: t('modules.label'), note: diagnosticsSignal }"
        class="nav-destinations"
        size="compact"
        variant="ghost"
        :aria-label="t('modules.label')"
        :aria-expanded="menuOpen"
        :aria-controls="menuControls"
        @click="menuOpen = true"
      >
        <VIcon
          class="nav-destinations-icon"
          name="menu"
          :size="18"
        />
        {{ t('modules.compactLabel') }}
        <SemanticState
          v-if="diagnosticsSignal"
          dimension="integration-health"
          state="degraded"
          variant="dot"
          label=""
          aria-hidden="true"
        />
      </VButton>
    </div>

    <SidePanel
      v-if="across"
      :open="menuOpen"
      :title="t('modules.label')"
      :close-label="t('liveWork.close')"
      @close="menuOpen = false"
    >
      <div
        :id="menuId"
        ref="menu-body"
        class="nav-menu-body"
      />
    </SidePanel>

    <!-- One landmark from the actions down to the foot: Settings stands in the foot, so it
         is still a destination of the navigation wherever the list above it ends. -->
    <Teleport
      v-if="!across || menuBody"
      :to="menuTarget"
      :disabled="!across"
    >
      <nav
        class="app-nav-frame"
        :aria-label="t('modules.label')"
      >
        <div
          class="app-nav"
          :class="{ 'app-nav-compact': across }"
        >
          <NavWorkActions
            :current="onRequests"
            :pending-count="pendingRequestCount"
            :layout="commandLayout"
            @find="openCommand('find')"
            @prefetch="(trigger) => emit('prefetch', REQUESTS_MODULE, trigger)"
            @requests="openCommand('requests')"
          />
          <NavModuleList
            :class="{ 'nav-awaiting': !destinations.length }"
            :active="active"
            :badges="badges"
            :compact="!across"
            :folded="folded"
            :modules="destinations"
            :within="liveWithin"
            reorderable
            @navigate="forwardNavigate"
            @prefetch="forwardPrefetch"
          />
          <section
            v-if="liveTarget"
            class="nav-live-group"
            :aria-label="t('liveWork.queue')"
          >
            <template
              v-for="section in sections"
              :key="section.key"
            >
              <NavWorkGroup
                v-if="section.key === 'work' && !across"
                class="nav-live"
                :class="{ 'nav-live-folded': !liveExpanded }"
                :data-order-scope="section.controls?.drag?.bucket"
                :data-order-index="section.controls?.drag?.index"
                :fold-id="liveFoldId"
                :list-id="liveListId"
                :open="navOpen"
                :shown="liveShown"
                :target="liveTarget"
                @go="go"
              >
                <template #heading>
                  <NavListHeading
                    :id="liveFoldId"
                    class="nav-entry-fold"
                    icon="live-work"
                    :label="liveLabel"
                    :name="liveName"
                    :action="queueAction"
                    :count="liveCount"
                    :expanded="liveExpanded"
                    :controls="liveControls"
                    :aria-keyshortcuts="section.controls?.keys"
                    @keydown="section.shortcut"
                    @click="toggleLive"
                  />
                </template>
                <template #order>
                  <OrderGrip
                    v-if="section.controls"
                    size="inline"
                    :drag="section.controls.drag"
                    :label="section.moveLabel"
                    :entries="section.controls.actions"
                  />
                </template>
              </NavWorkGroup>
              <NavSpaces
                v-else-if="section.key === 'spaces'"
                v-show="!folded"
                ref="spaces"
                :data-order-scope="section.controls?.drag?.bucket"
                :data-order-index="section.controls?.drag?.index"
                :overview="overview"
                :section-order="section.controls"
                :active-session="activeSession"
                :current-space="currentSpace"
                :open="navOpen"
                :shown="liveShown"
                :target="liveTarget"
                :touch="across"
                @go="go"
                @open-session="openSession"
              >
                <OrderGrip
                  v-if="section.controls"
                  size="inline"
                  :drag="section.controls.drag"
                  :label="section.moveLabel"
                  :entries="section.controls.actions"
                />
              </NavSpaces>
            </template>
            <span
              class="visually-hidden"
              role="status"
              >{{ announcement }}</span
            >
            <div
              v-if="folded"
              ref="spaces-box"
              class="nav-show-spaces-box"
            >
              <VMenu
                v-model:open="spacesOpen"
                align="start"
                side="right"
                :keep-focus="!spacesInMenu"
                :entries="spaceEntries"
                :label="t('workspace.spacesMenu')"
              >
                <template #trigger>
                  <VButton
                    v-show="spacesInMenu"
                    v-tooltip.name="t('workspace.spacesMenu')"
                    class="nav-show-spaces"
                    variant="ghost"
                    size="compact"
                    :aria-label="t('workspace.spacesMenu')"
                    icon
                  >
                    <VIcon
                      :name="planningIcon"
                      :size="20"
                    />
                  </VButton>
                </template>
              </VMenu>
              <VButton
                v-show="!spacesInMenu"
                v-tooltip.name="t('workspace.showSpaces')"
                class="nav-show-spaces"
                variant="ghost"
                size="compact"
                :aria-label="t('workspace.showSpaces')"
                icon
                @click="showSpaces"
              >
                <VIcon
                  name="conversations"
                  :size="20"
                />
              </VButton>
            </div>
          </section>
        </div>

        <!-- The foot: the connection's state while it is lost, and Settings under it at the
           floor of the rail. Settings stood under the last group, so a long list of work
           going on now carried it down into the middle of the rail and a short one left it
           half way up; at the floor it is where it was the last time, whatever the list holds,
           and a lost connection said above it does not move it. -->
        <div
          class="nav-utility"
          :class="{ 'is-quiet': across || !troubled }"
        >
          <NavConnectionButton
            v-if="!across"
            :connection="connection"
            :refreshing="refreshing"
            @refresh="emit('refresh')"
            @settled="settle"
          />
          <div class="nav-tools">
            <NavModuleList
              v-if="systemModules.length"
              :active="active"
              :badges="badges"
              :modules="systemModules"
              :signals="signals"
              @navigate="forwardNavigate"
              @prefetch="forwardPrefetch"
            />
            <VButton
              v-tooltip.name="t('workCommands.help')"
              class="nav-help"
              size="compact"
              variant="ghost"
              :aria-label="t('workCommands.help')"
              icon
              @click="openCommand('help')"
            >
              <span
                class="nav-help-mark"
                aria-hidden="true"
                >?</span
              >
            </VButton>
            <VButton
              v-if="!across"
              v-tooltip.name="toggleName"
              class="nav-width-toggle"
              size="compact"
              variant="ghost"
              :aria-label="toggleName"
              :aria-controls="railId"
              :aria-expanded="!folded"
              icon
              @click="toggleCollapsed"
            >
              <VIcon
                :name="widthIcon"
                :size="18"
              />
            </VButton>
          </div>
        </div>
      </nav>
    </Teleport>

    <slot
      name="help"
      :open="helpOpen"
      :rail="!across"
      :close="closeHelp"
    />
    <OverlayResizer
      v-if="!across"
      at="after"
      class="nav-resizer"
      :style="guideStyle"
      :label="t('navigation.resize')"
      :controls="railId"
      :minimum="minimum"
      :maximum="drawerMaximum"
      :now="drawerWidth"
      @pointerdown="beginResize"
      @keydown="resizeFromKeyboard"
    />
  </aside>
</template>

<style scoped>
.app-nav-shell {
  /* The width the reader chose, which the element's own style writes over. */
  --size-navigation-chosen-width: 260px;
  --size-navigation-width: var(--size-navigation-chosen-width);

  position: relative;
  z-index: 40;
  display: flex;
  flex-direction: column;
  grid-row: 1;
  grid-column: 1;
  width: var(--size-navigation-width);
  min-width: var(--size-navigation-width);
  height: 100dvh;
  min-height: 0;
  color: var(--color-text-on-dark);
  background: var(--color-navigation);
  container: nav / inline-size;

  /* While the edge is dragged the pointer crosses the rail's words, which neither select
     nor change the cursor under it. */
  &.is-resizing,
  &.is-resizing * {
    cursor: col-resize;
    user-select: none;
  }
}

/* No rule under the brand and none down the right edge of the rail. The rail,
   the row of tabs and the window are one ground now, so a line inside it divides
   nothing; the only edge worth drawing is the one where the workspace panel
   begins, and the panel draws it. */
.nav-head {
  display: flex;
  gap: var(--space-1);
  align-items: center;
  padding: var(--space-3) var(--space-3) var(--space-3) var(--space-4);
}

.app-brand {
  display: flex;
  flex: 1 1 auto;
  gap: var(--space-3);
  align-items: center;
  min-width: 0;
  padding: 0;
  border: 0;
  color: var(--color-text-on-dark);
  text-align: left;
  background: transparent;
  cursor: pointer;
}

/* Named, because `& > span:last-child` was a rule about where the word sits in
   the markup rather than about what the word is. */
.brand-name {
  font: var(--font-label);
}

/* Everything under the head: the middle, then the foot at the floor of the rail. Every row of it
   starts the same way, an icon, a sign or an arrow in one column (`--size-nav-icon`) and its words
   after it, at `--space-nav-lead`: the entries, the headings of the lists and the rows in them. */
.app-nav-frame {
  --space-nav-inset: var(--space-3);
  --size-nav-icon: 22px;
  --space-nav-gap: var(--space-3);
  --space-nav-lead: calc(var(--space-nav-inset) + var(--size-nav-icon) + var(--space-nav-gap));

  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
}

/* In a short window the middle can scroll past the fixed brand and footer. It is the
   containing block of what it positions, a visually hidden label among them, so its
   scroll clips those too: placed against the rail, they ran past the window's floor and
   scrolled the whole page. */
.app-nav {
  position: relative;
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  gap: var(--space-3);
  min-width: 0;
  min-height: 0;
  padding: var(--space-2) var(--space-3);
  overflow-y: auto;

  & > * {
    flex: none;
  }

  & > .nav-live-group {
    flex: 1 1 auto;
  }
}

/* The room of the four built-in destinations, so the lists below do not drop when they arrive. */
.nav-awaiting {
  min-height: calc(4 * var(--size-control-height));
}

.nav-live-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  min-height: calc(7 * var(--size-control-height));
}

/* The queue takes five parts of the height and the spaces four, since a session's row is as tall
   as two spaces and more: at 900px that is four whole rows over eight whole spaces. */
.nav-live {
  flex: 5 1 0;
  max-height: max-content;

  &.nav-live-folded {
    flex: none;
  }
}

/* Its entries start where the middle's do. A rule above it only while it says the
   connection is lost: Settings alone is one more entry of the rail, and a line over it
   would divide nothing. */
.nav-utility {
  display: grid;
  flex: none;
  grid-template-columns: minmax(0, 1fr);
  gap: var(--space-2);
  min-width: 0;
  padding: var(--space-3) var(--space-3) var(--space-4);
  margin-top: auto;
  border-top: 1px solid var(--color-rule);

  &.is-quiet {
    padding-top: 0;
    border-top: 0;
  }
}

.nav-help {
  color: var(--color-text-on-dark-muted);
}

.nav-help-mark {
  text-align: center;
}

.nav-tools {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto auto;
  align-items: center;
}

.nav-width-toggle {
  justify-self: center;
  color: var(--color-text-on-dark-muted);
}

.nav-resizer {
  touch-action: none;

  .is-resizing & {
    --size-resizer-grip-min-height: 100%;

    will-change: translate;
  }
}

@container nav (150px <= width < 248px) {
  .app-nav-frame {
    --space-nav-inset: var(--space-1);
    --space-nav-gap: var(--space-2);
  }

  .app-nav:not(.app-nav-compact),
  .nav-utility {
    padding-inline: var(--space-1);
  }
}

.nav-icons {
  .brand-name {
    display: none;
  }

  .nav-live-group,
  .nav-live {
    flex: none;
    min-height: 0;
  }

  /* The spaces' one button, or the menu standing in for them beside a pair, at the strip's middle. */
  .nav-show-spaces-box {
    display: flex;
    justify-content: center;
  }

  .nav-show-spaces {
    color: var(--color-text-on-dark-muted);
  }

  .nav-tools {
    grid-template-columns: minmax(0, 1fr);
  }

  .nav-width-toggle {
    grid-row: 1;
  }
}

.app-nav-shell.nav-across {
  --size-navigation-width: auto;

  height: auto;
}

.nav-across .nav-head {
  min-block-size: calc(var(--size-control-target) + 2 * var(--space-2));
  padding-block: var(--space-2);
}

.nav-across .app-brand {
  flex: 0 0 var(--size-control-target);
  min-block-size: var(--size-control-target);
  margin-inline-end: auto;
}

.nav-across .nav-head .nav-destinations {
  flex: none;
  min-height: var(--size-control-target);
}

@container nav (width <= 384px) {
  .nav-across .nav-head.has-warning {
    padding-inline: var(--space-2);
  }

  .nav-across .nav-head .nav-destinations {
    min-width: var(--size-control-target);
    padding-inline: var(--space-1);
  }

  /* The destinations already have a visible label. Give the room beside it
     to the queue and the waiting-answer count. */
  .nav-destinations-icon {
    display: none;
  }
}

.nav-across .brand-name {
  display: none;
}

.nav-menu-body {
  container: nav / inline-size;
}

.app-nav-compact {
  gap: var(--space-3);
  padding-block: var(--space-2);

  .nav-live-group {
    flex: none;
    min-height: 0;
  }
}
</style>
