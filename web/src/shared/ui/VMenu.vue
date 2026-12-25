<script setup lang="ts">
/**
 * A menu of actions behind one button: «…» in a card's head, a view's settings in a bar.
 *
 * It is the WAI-ARIA APG menu button. The trigger names the menu and says that it opens one;
 * Enter, Space and ArrowDown open it on its first entry, a press opens it too. Inside, the
 * arrows walk the entries and wrap, Home and End go to the ends, a typed letter goes to the
 * entry it starts, Enter and Space choose. Escape, a choice, a press outside or Tab close it,
 * and focus goes back to the trigger, except where a press took it elsewhere; Tab goes on from
 * the trigger to what stands after it, and Shift+Tab to what stands before it. An entry
 * that opens a dialog hands it on from there, and the dialog gives it back on close. Reka's
 * dropdown menu does all of that; this owns how it looks and what it holds (`menuEntries`).
 *
 * A menu is not a choice control. `ChoiceSelect` picks the one value a field has and shows it
 * on its face; a menu does things to what it stands beside, and its face is its sign. A toggle
 * or a choice inside it shows its state with a check, which is why both are entries of a menu
 * and not controls of their own beside it.
 *
 * The trigger is a ghost `VButton`: its sign alone, with the menu's name as its hint and its
 * accessible name, reaching `--size-control-target` under a finger as every icon button does;
 * or its sign and its words where the host says so. A press that was meant for something that
 * stood here before reaches neither the trigger nor an entry (`strayPress`).
 *
 * A host that draws its own trigger hands it in as the `trigger` slot: one button, which takes
 * the trigger's props as the ghost one does, and whose name, hint and look are then the host's.
 * A host that must keep its trigger drawn while its menu is open reads `open`, which the menu
 * sets as it opens and closes.
 *
 * A menu asked for at a place, as the right button asks, has no trigger: `at` says where it
 * stands and what takes the focus back. It is modal, so what it is about neither moves nor
 * answers a press while it is open, and it opens clear of the pointer, whose button may still
 * be down over it.
 *
 * A choice's options stand in one radio group, which carries the entry's `key` as
 * `data-choice`: the hook a test reads one choice's options by, whatever others the menu holds.
 */
import { computed, shallowRef, useId, useTemplateRef, watch } from 'vue'

import {
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItemIndicator,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from 'reka-ui'

import { pressedLast } from '@/shared/lib/pressFocus.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { useArrival } from '@/shared/ui/arrival.ts'
import { leaveByTab } from '@/shared/ui/leaveByTab.ts'
import MenuActionItem from '@/shared/ui/MenuActionItem.vue'
import type { MenuEntry, MenuPlace } from '@/shared/ui/menuEntries.ts'
import { dismissOnSuspension } from '@/shared/ui/overlayScope.ts'
import { stopStrayPresses } from '@/shared/ui/strayPress.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = withDefaults(
  defineProps<{
    entries: readonly MenuEntry[]
    /** What the menu is for: the trigger's accessible name, and its hint while it shows no words. */
    label: string
    /** Which edge of the trigger the menu lines up with. */
    align?: 'start' | 'end'
    /** Where the menu stands when no trigger opens it; the host then opens and closes it. */
    at?: MenuPlace | null
    /** A host's trigger takes the whole of the place the menu stands in, as a tile does. */
    fill?: boolean
    icon?: string
    /** A pointer-only trigger outside a drawer keeps the drawer's focus as entries are clicked. */
    keepFocus?: boolean
    /** Which side of the trigger the menu opens on: under it, or past it, as from the rail. */
    side?: 'bottom' | 'right'
    size?: 'default' | 'compact' | 'inline'
    /** The trigger shows the label as words beside its sign. */
    words?: boolean
  }>(),
  { align: 'end', at: null, icon: 'more', side: 'bottom', size: 'default', words: false },
)

const emit = defineEmits<{
  /** The menu went, whichever way it was closed. */
  close: []
}>()

const open = defineModel<boolean>('open', { default: false })
watch(open, (now) => {
  if (!now) emit('close')
})
/** A menu asked for at a place is drawn open, by the press that asked. */
const arrival = useArrival(() => open.value, 'side', { mounted: true })
const listOpen = shallowRef(false)
const listArrival = useArrival(() => listOpen.value, 'side')

/** A note says what the menu has to say before its entries, so the open menu is described by it. */
const noteId = useId()
const described = computed(() =>
  props.entries.some((entry) => entry.kind === 'note') ? noteId : undefined,
)

/**
 * Over the card or the dialog it stands in, as every list portalled out of one is: Reka lifts
 * its positioning wrapper to the z-index of the element it is given, which a scoped class does
 * not reach (`SearchCombobox`).
 */
const LAYER = { zIndex: 120 }

/** Without words the trigger is its sign alone, and the label is its hint and its name. */
const hint = computed(() => (props.words ? undefined : props.label))
/** A caption tells one choice from the menu's other entries; alone, the button has named it. */
const captioned = computed(() => props.entries.length > 1)
const glyphSize = computed(() => (props.size === 'default' ? 20 : 16))

type Entry<Kind extends MenuEntry['kind']> = Extract<MenuEntry, { kind: Kind }>

/** The entry that `opens`, chosen and waiting for the menu to go (`closed`). */
let opening: (() => void) | null = null
/**
 * What choosing an entry does is the entry's own: the menu keeps no copy of a setting's or a
 * choice's state, and reads both off the entries it is handed again.
 */
const act = (entry: Entry<'action'>) => {
  if (entry.opens) opening = entry.select
  else entry.select()
}
const toggle = (entry: Entry<'toggle'>, value: boolean | 'indeterminate') =>
  entry.select(value === true)
const choose = (entry: Entry<'choice'>, value: unknown) => entry.select(String(value))
/** A choice's caption is set apart by a rule from whatever stands before it, and so is a group. */
const ruledOff = (entry: MenuEntry, index: number) =>
  index > 0 && (entry.kind === 'choice' || ('apart' in entry && entry.apart === true))

/** Modal where it stands at a place. */
const placed = computed(() => props.at !== null)

/** How the menu stands: off its trigger, or at its place, named by its label as no trigger names it. */
const standing = computed(() =>
  props.at
    ? ({
        'align': 'start',
        'aria-label': props.label,
        'aria-labelledby': undefined,
        'reference': props.at,
        'side': 'bottom',
        // Clear of the pointer, and lined up with it: a window short of room moves the menu along.
        'sideOffset': 2,
      } as const)
    : ({ align: props.align, side: props.side, sideOffset: 4 } as const),
)

/** The trigger, and the entries while the menu is open: a stray press reaches neither. */
const trigger = useTemplateRef<HTMLElement>('trigger')
const list = useTemplateRef<HTMLElement>('list')
watch(trigger, stopStrayPresses, { flush: 'post' })
watch(list, stopStrayPresses, { flush: 'post' })

/**
 * Reka returns focus on a timer that can take it from a reopened menu or a new dialog.
 * Return it as the menu goes, before opening a dialog, unless a press or Tab took it
 * elsewhere or the host keeps focus in a drawer.
 */
let interactedOutside = false
const triggerControl = () =>
  props.at ? props.at.returnTo() : trigger.value?.querySelector<HTMLElement>('[aria-haspopup]')
function closed(event: Event) {
  event.preventDefault()
  const run = opening
  opening = null
  const restore = !props.keepFocus && !interactedOutside
  interactedOutside = false
  if (restore) placeFocus(triggerControl())
  run?.()
}

/** Closes the menu and leaves focus where it is going, rather than back on the trigger. */
function closeAway() {
  interactedOutside = true
  open.value = false
}

dismissOnSuspension(() => open.value, closeAway)

const leave = (event: KeyboardEvent) => leaveByTab(event, triggerControl(), closeAway)

function keepOnPress(event: Event) {
  if (props.keepFocus) event.preventDefault()
}

function focusOnOpen(event: Event) {
  if (props.keepFocus) {
    event.preventDefault()
    return
  }
  if (pressedLast()) return
  // The first trigger can leave when the workspace bar moves. Use the app's input
  // record so the next keyboard opening still reaches the first available entry.
  const first = list.value?.querySelector<HTMLElement>(
    '[role^="menuitem"]:not([aria-disabled="true"])',
  )
  if (!first) return
  event.preventDefault()
  placeFocus(first, { preventScroll: true })
}

function keepOnMove(event: PointerEvent) {
  if (props.keepFocus) event.stopPropagation()
}
</script>

<template>
  <DropdownMenuRoot
    v-model:open="open"
    :modal="placed"
  >
    <span
      v-if="!at"
      ref="trigger"
      class="menu-trigger-box"
      :data-fill="fill"
    >
      <DropdownMenuTrigger as-child>
        <slot name="trigger">
          <VButton
            v-tooltip.name="hint"
            class="menu-trigger"
            variant="ghost"
            :size="size"
            :icon="!words"
            :aria-label="hint"
          >
            <VIcon
              :name="icon"
              :size="glyphSize"
            />
            <template v-if="words">{{ label }}</template>
          </VButton>
        </slot>
      </DropdownMenuTrigger>
    </span>
    <DropdownMenuPortal>
      <DropdownMenuContent
        class="menu-popup"
        :data-arrive="arrival"
        :style="LAYER"
        v-bind="standing"
        :collision-padding="12"
        :aria-describedby="described"
        loop
        @open-auto-focus="focusOnOpen"
        @interact-outside="interactedOutside = true"
        @close-auto-focus="closed"
        @keydown.capture="leave"
        @mousedown.capture="keepOnPress"
        @pointermove.capture="keepOnMove"
      >
        <div
          ref="list"
          class="menu-list"
          :class="{ 'reach-room': placed }"
        >
          <template
            v-for="(entry, index) in entries"
            :key="entry.key"
          >
            <DropdownMenuSeparator
              v-if="ruledOff(entry, index)"
              class="menu-rule"
            />
            <MenuActionItem
              v-if="entry.kind === 'action'"
              :entry="entry"
              @select="act(entry)"
            />
            <DropdownMenuSub
              v-else-if="entry.kind === 'submenu'"
              @update:open="listOpen = $event"
            >
              <DropdownMenuSubTrigger
                class="menu-item"
                :text-value="entry.label"
              >
                <VIcon
                  v-if="entry.icon"
                  class="menu-item-icon"
                  :name="entry.icon"
                  :size="16"
                />
                <span class="menu-item-label">{{ entry.label }}</span>
                <VIcon
                  class="menu-item-check"
                  name="chevron-right"
                  :size="16"
                />
              </DropdownMenuSubTrigger>
              <DropdownMenuPortal>
                <DropdownMenuSubContent
                  class="menu-popup"
                  :data-arrive="listArrival"
                  :style="LAYER"
                  :side-offset="2"
                  :align-offset="-5"
                  :collision-padding="12"
                  loop
                  @keydown.capture="leave"
                >
                  <div
                    class="menu-list"
                    :class="{ 'reach-room': placed }"
                  >
                    <MenuActionItem
                      v-for="inner in entry.entries"
                      :key="inner.key"
                      :entry="inner"
                      @select="act(inner)"
                    />
                  </div>
                </DropdownMenuSubContent>
              </DropdownMenuPortal>
            </DropdownMenuSub>
            <DropdownMenuCheckboxItem
              v-else-if="entry.kind === 'toggle'"
              class="menu-item"
              :model-value="entry.checked"
              :disabled="entry.disabled"
              :text-value="entry.label"
              @update:model-value="(value) => toggle(entry, value)"
            >
              <VIcon
                v-if="entry.icon"
                class="menu-item-icon"
                :name="entry.icon"
                :size="16"
              />
              <span class="menu-item-label">{{ entry.label }}</span>
              <DropdownMenuItemIndicator class="menu-item-check">
                <VIcon
                  name="check"
                  :size="16"
                />
              </DropdownMenuItemIndicator>
            </DropdownMenuCheckboxItem>
            <DropdownMenuLabel
              v-else-if="entry.kind === 'note'"
              :id="noteId"
              class="menu-note"
            >
              <slot name="note">{{ entry.label }}</slot>
              <span
                v-if="entry.detail"
                class="menu-note-detail"
                >{{ entry.detail }}</span
              >
            </DropdownMenuLabel>
            <template v-else>
              <DropdownMenuLabel
                v-if="captioned"
                class="menu-caption"
                >{{ entry.label }}</DropdownMenuLabel
              >
              <DropdownMenuRadioGroup
                :aria-label="entry.label"
                :data-choice="entry.key"
                :model-value="entry.value"
                @update:model-value="(value) => choose(entry, value)"
              >
                <DropdownMenuRadioItem
                  v-for="option in entry.options"
                  :key="option.value"
                  class="menu-item"
                  :value="option.value"
                  :text-value="option.label"
                >
                  <VIcon
                    v-if="option.icon"
                    class="menu-item-icon"
                    :name="option.icon"
                    :size="16"
                  />
                  <span class="menu-item-label">{{ option.label }}</span>
                  <DropdownMenuItemIndicator class="menu-item-check">
                    <VIcon
                      name="check"
                      :size="16"
                    />
                  </DropdownMenuItemIndicator>
                </DropdownMenuRadioItem>
              </DropdownMenuRadioGroup>
            </template>
          </template>
        </div>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>

<!-- The menu is portalled out of this component, so its surface is not scoped. -->
<style>
/* The menu floats over what it stands beside, as a choice list does: the surface, its one
   edge and its shadow, never wider than the window. Reka draws the menu's element without
   this component's scope, so a scoped rule never reached it and the menu had no surface.
   Nor taller than the room the window leaves on the side it opens to, which Reka measures
   (`collision-padding` clear of the edge): a longer menu scrolls its entries there, and the
   keys bring the entry they reach into view. Unheld, a long menu ran past the window's foot,
   or, opened upwards, past its top, with entries no pointer could reach. */
.menu-popup {
  position: relative;
  min-width: 200px;
  max-width: min(360px, calc(100vw - 24px));
  max-height: var(--reka-dropdown-menu-content-available-height);
  padding: var(--space-1);
  border: 1px solid var(--color-rule-strong);
  color: var(--color-text);
  background: var(--color-surface);
  overflow-y: auto;
  overscroll-behavior: contain;
  border-radius: var(--radius-control);
  box-shadow: 0 14px 34px var(--color-shadow);
}
</style>

<style scoped src="./menuItem.css"></style>
<style scoped src="./highlightedRow.css"></style>
<style scoped src="./reach.css"></style>

<style scoped>
.menu-trigger-box {
  display: inline-flex;
  flex: none;

  &[data-fill='true'] {
    flex: 1;
    min-inline-size: 0;
  }
}

/* The entries' box adds nothing to the layout; it is where a stray press is stopped. */
.menu-list {
  display: contents;
}

.menu-caption {
  padding: var(--space-2) var(--space-2) var(--space-1);
  color: var(--color-text-muted);
  font: var(--font-detail);
}

/* A note is read, not chosen: plain words, wrapping within the menu's own width. */
.menu-note {
  padding: var(--space-2);
  color: var(--color-text);
  font: var(--font-detail);
}

/* What the menu is about, no longer than two lines: its whole words are the item's own. */
.menu-note-detail {
  display: -webkit-box;
  color: var(--color-text-muted);
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
}

.menu-rule {
  height: 1px;
  margin: var(--space-1) calc(-1 * var(--space-1));
  background: var(--color-rule);
}
</style>
