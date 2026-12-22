<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useNavOrder } from '@/widgets/app-nav/composables/useNavOrder.ts'

import type { ModuleId, ModuleManifest } from '@/shared/api/platformModuleContract.ts'
import CountBadge from '@/shared/ui/CountBadge.vue'
import OrderGrip from '@/shared/ui/OrderGrip.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

const props = withDefaults(
  defineProps<{
    /** The section showing; null when the address names none. */
    active: ModuleId | null
    modules: readonly ModuleManifest[]
    badges?: Partial<Record<ModuleId, number>>
    compact?: boolean
    folded?: boolean
    /** Shown above the entries, and hidden from sight — never from readers — on a narrow rail. */
    heading?: string
    reorderable?: boolean
    /**
     * What a module has to say that nobody looked at yet, in words. Its entry bears a dot, and
     * the words are the entry's hint and its description for a reader.
     */
    signals?: Partial<Record<ModuleId, string>>
    /**
     * The page on show is one of the entry's own rows, which says it is the page: the entry
     * then says only that the reader is inside it, so one element of the rail is the page.
     */
    within?: boolean
  }>(),
  { badges: () => ({}), heading: '', signals: () => ({}), within: false },
)

const emit = defineEmits<{
  navigate: [module: ModuleId]
  prefetch: [module: ModuleId, trigger: 'hover' | 'focus']
}>()

const { t, te } = useI18n()

function moduleTitle(module: ModuleManifest): string {
  return te(module.title_key) ? t(module.title_key) : module.module_id
}

const { arrange, announcement } = useNavOrder()
const actionSize = computed(() => (props.compact ? 'inline' : 'default'))

// A personal order can split a group. Keep one flat list until the original
// order returns, without replacing the button or menu that has focus.
const entries = computed(() => {
  const order = props.reorderable
    ? arrange('modules', props.modules, (module) => module.module_id)
    : undefined
  const rows = order?.rows ?? props.modules
  const personal = rows.some((row, index) => row.module_id !== props.modules[index]?.module_id)
  return rows.map((module, index) => {
    const group = module.navigation_group
    const title = moduleTitle(module)
    const heading = order ? t(`platform.navigation.groups.${group}`) : props.heading
    const controls = order?.controls(index, title)
    return {
      module,
      title,
      groupHeading: personal || rows[index - 1]?.navigation_group === group ? '' : heading,
      echo: rows[index + 1]?.navigation_group !== group && title === heading,
      controls,
      shortcut: controls?.shortcut,
      moveLabel: t('liveWork.move', { name: title }),
    }
  })
})

/** How many things want attention in a module, or nothing when none do. */
function moduleBadge(module: ModuleManifest): number {
  return props.badges[module.module_id] ?? 0
}

/**
 * Whether this entry is the destination showing, as the two marks that say so.
 *
 * `aria-current` has to be absent rather than false on the other entries — every
 * entry claiming to be the current page names none of them — and the class and
 * the attribute cannot be allowed to disagree about which one it is.
 */
function currentState(module: ModuleManifest) {
  const current = props.active === module.module_id
  const within = props.within && module.module_id === 'planning'
  const mark = within ? ('true' as const) : ('page' as const)
  return { 'class': { active: current }, 'aria-current': current ? mark : undefined }
}
</script>

<template>
  <section
    class="nav-group"
    :class="{ compact }"
  >
    <template
      v-for="{ module, title, groupHeading, echo, controls, shortcut, moveLabel } in entries"
      :key="module.module_id"
    >
      <h2
        v-if="groupHeading"
        class="nav-group-heading"
        :class="{ 'nav-group-heading-echo': echo || compact }"
      >
        {{ groupHeading }}
      </h2>
      <div
        class="nav-entry reveal-row"
        :data-order-scope="controls?.drag?.bucket"
        :data-order-index="controls?.drag?.index"
        data-order-row
      >
        <button
          v-tooltip.detail="{ text: signals[module.module_id], words: title }"
          type="button"
          class="nav-item"
          :class="`module-${module.module_id}`"
          v-bind="currentState(module)"
          :aria-keyshortcuts="controls?.keys"
          @keydown="shortcut"
          @pointerenter="emit('prefetch', module.module_id, 'hover')"
          @focus="emit('prefetch', module.module_id, 'focus')"
          @click="emit('navigate', module.module_id)"
        >
          <VIcon
            class="nav-item-icon"
            :name="module.icon_key"
            :size="20"
          />
          <span class="nav-item-label one-line">{{ title }}</span>
          <CountBadge
            v-if="moduleBadge(module)"
            class="nav-item-count"
            placement="inline"
            :value="moduleBadge(module)"
          />
          <SemanticState
            v-if="signals[module.module_id]"
            class="nav-item-signal"
            dimension="integration-health"
            state="degraded"
            variant="dot"
            label=""
            aria-hidden="true"
          />
        </button>
        <OrderGrip
          v-if="!folded && controls?.actions.length"
          class="reveal"
          :drag="controls.drag"
          :size="actionSize"
          :label="moveLabel"
          :entries="controls.actions"
        />
      </div>
    </template>
    <span
      v-if="reorderable"
      class="visually-hidden"
      role="status"
      >{{ announcement }}</span
    >
  </section>
</template>

<style scoped src="@/shared/ui/reveal.css"></style>
<style scoped>
.nav-group {
  display: flex;
  flex-direction: column;
  gap: var(--space-half);
  min-height: 0;
}

.nav-entry {
  position: relative;
  display: flex;
  flex: none;
  gap: var(--space-half);
  align-items: center;
}

/* 13px, not 12px. A group heading is read to decide where to go, which is the
   side of the floor the reading size is on; 12px is for chrome minutiae like a
   column count. */
.nav-group-heading {
  padding: 0 var(--space-3) var(--space-2);
  margin: 0;
  color: var(--color-navigation-text-muted);
  font: var(--font-group-heading);
}

/* Kept in the document for readers, out of the layout: the entry beneath it
   already prints the same word. */
.nav-group-heading-echo {
  position: absolute;
  width: 1px;
  height: 1px;
  padding: 0;
  white-space: nowrap;
  overflow: hidden;
  clip-path: inset(50%);
}

/* Icon, label, count — and the count belongs to the label, not to the far edge
   of the rail. It sat in a track pushed to the end, so a two-word entry put its
   own number an inch away from itself and six numbers lined up in a column that
   meant nothing. A label track that sizes to its content keeps the pair
   together, and the free space goes after both of them. */
.nav-item {
  /* For the count, which becomes a corner mark when the rail has no room for a
     line. */
  position: relative;
  display: grid;
  grid-template-columns: var(--size-nav-icon) minmax(0, auto);
  grid-auto-flow: column;
  gap: var(--space-nav-gap);
  justify-content: start;
  align-items: center;
  width: 100%;
  min-width: 0;
  min-height: var(--size-control-height);
  padding: 0 var(--space-3) 0 var(--space-nav-inset);
  border: 0;
  color: var(--color-text-on-dark-muted);
  text-align: left;
  background: transparent;
  border-radius: var(--radius-control);
  cursor: pointer;

  &:hover {
    color: var(--color-text-on-dark);
    background: var(--color-navigation-raised);
  }

  /* The selected row is a lighter ground, nothing more. An accent rail beside it
     spends the product's one chromatic color on a fact the fill already states. */
  &.active {
    color: var(--color-text-on-dark);
    background: var(--color-navigation-active);

    .nav-item-label {
      font-weight: 600;
    }

    /* A forced palette clears the ground, which leaves the weight alone to say where you
       are. The row takes the palette's selected pair instead, out of its reach as a pressed
       `SegmentedControl` segment is; the count it carries goes back into reach, and the
       ring outside the row takes the palette's colour, not the app's. */
    @media (forced-colors: active) {
      color: HighlightText;
      background: Highlight;
      forced-color-adjust: none;

      .nav-item-count {
        forced-color-adjust: auto;
      }

      &:focus-visible {
        outline-color: Highlight;
      }
    }
  }

  /* The grip keeps its target when hidden so hover cannot move the destination. */
  @container nav (150px <= width < 260px) {
    padding-inline-end: var(--space-1);
  }

  .compact & {
    min-height: var(--size-control-height-compact);
  }
}

.nav-item-icon {
  justify-self: center;
}

.nav-item-count {
  justify-self: start;
}

.nav-item-label {
  font: var(--font-name);
}

/* The rail declares the `nav` container and every part of it answers for itself,
   which is what lets this file own the narrow form of its own entries instead of
   the shell reaching down into them by class name.
   A group heading needs room for its longest word. When the rail has none, the
   heading stays for screen readers and gives up its line rather than being
   sliced at the rail edge. */
@container nav (width < 150px) {
  .nav-group-heading {
    position: absolute;
    width: 1px;
    height: 1px;

    /* Without this the heading keeps its 24px of padding under border-box, so
       the "1px" box is really 24px of clipped text rather than nothing. */
    padding: 0;
    white-space: nowrap;
    overflow: hidden;
    clip-path: inset(50%);
  }

  .nav-item {
    grid-template-columns: 1fr;
    justify-items: center;
    padding: 0;
  }

  /* Out of sight, never out of the name. The entry is named by its content —
     label and count, exactly what a sighted reader sees beside the icon — so
     the label stays for a reader once the rail has no line for it. */
  .nav-item-label {
    position: absolute;
    width: 1px;
    height: 1px;
    white-space: nowrap;
    overflow: hidden;
    clip-path: inset(50%);
  }

  /* No line to print a number on, so the count shares the icon's cell and rides
     its top corner. Left in the single column it took a row of its own and made
     the one entry that has a count 44px tall beside five that are 40px. A rule
     for this existed in `shell.css` and was dead: it hung off a `.collapsed`
     class no template had rendered in a long time, so the container query is the
     first thing that has actually asked the question.

     One cell rather than `position: absolute`, because the badge declares its own
     `position` and `inset` for the inline placement and declares them at a higher
     specificity than a host can reach with one class. Placing the two in the same
     grid cell overrides nothing the badge said — a host that has to outrank a
     child's own rule is a host reaching past what the child agreed to. */
  :is(.nav-item-icon, .nav-item-count, .nav-item-signal) {
    grid-area: 1/1;
  }

  :is(.nav-item-count, .nav-item-signal) {
    place-self: start end;
  }
}
</style>
