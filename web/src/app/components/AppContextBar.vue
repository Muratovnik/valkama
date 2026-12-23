<script setup lang="ts">
/**
 * The top of the chrome: the module, and the scope its work is looked at in.
 *
 * It is not a band of its own — it takes the same ground as the rail beside it, so
 * the corner where the two meet is continuous. It used to paint a step lighter and
 * stop at a rule, which left the shell with three greys meeting in one corner and
 * no zone anyone could name.
 *
 * The module's name and nothing else about it. A line under it describing what
 * the module is said what the rail and the screen already show, and it took a
 * second row of the header to say it.
 *
 * The scope is chosen in two steps: «All spaces» or one space, and then, in a space
 * with more than one project to choose, one of them. A project of another space that
 * items of this one name stands in that list with its own space's key under its name.
 *
 * In a tab the tab identifies the module. A board's toolbar, a report's bar and the head of
 * Participation each keep a place (`inlineTarget`) for one button that opens the same choices in
 * a dialog, with actions for this space together and creation separate. On a report the button
 * says the scope itself (`saysScope`), and the dialog has actions only for a space it acts on.
 * `data-scope-choice` identifies that trigger (`board`, or `section`), the space and project
 * selectors and the space-menu of the full bar, which stands while no tab is open yet.
 */
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { createReusableTemplate } from '@vueuse/core'

import { spaceActions, useSpaceWindow } from '@/features/space-window/spaceWindowHost.ts'

import type { ShellSpace } from '@/shared/api/platformApiTypes.ts'
import { sameSpace } from '@/shared/api/platformPlanningRefs.ts'
import type { OperatingScope } from '@/shared/api/platformRoute.ts'
import { spaceKeyLabel } from '@/shared/lib/spaceNames.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import { provideOverlayScope } from '@/shared/ui/overlayScope.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VMenu from '@/shared/ui/VMenu.vue'

const props = defineProps<{
  /** Null while the shell does not yet know which scope it stands in. */
  scope: OperatingScope | null
  /** Null until the spaces have been read: a scope is named by its space. */
  spaces: readonly ShellSpace[] | null
  /** Empty while the module is not yet known; the line keeps its height. */
  title: string
  hideProjects?: boolean
  hideScopes?: boolean
  inlineTarget?: HTMLElement | null
  /** The report reads only the main store while the picker also offers attached spaces. */
  primaryOnly?: boolean
  /** The button names the scope chosen: a page that is read by it says which one it is. */
  saysScope?: boolean
  suspended?: boolean
  /** A compact workspace already names this pane on its selected tab. */
  titleInTab?: boolean
}>()

const emit = defineEmits<{ scope: [value: OperatingScope] }>()
defineOptions({ inheritAttrs: false })

const { t } = useI18n()
const [DefineChoices, Choices] = createReusableTemplate()
// The header is a sibling of the module. Its portals need the same tab visibility.
provideOverlayScope(() => Boolean(props.suspended))
const inline = computed(() => (props.hideScopes ? null : props.inlineTarget))
const choosing = ref(false)
// A retained board keeps its toolbar in place. Only its open chooser leaves on a tab switch.
watch([inline, () => props.suspended], () => {
  choosing.value = false
})
type SpaceAction = Extract<MenuEntry, { kind: 'action' }>
async function run(action: SpaceAction) {
  choosing.value = false
  await nextTick()
  action.select()
}

const GLOBAL = 'global'
const ALL_PROJECTS = 'all'
const spaceValue = (dataScopeId: string, key: string) => `space:${dataScopeId}/${key}`
const projectValue = (id: string) => `project:${id}`

/**
 * The selector is drawn once it can name the scope. Before that it keeps its box and paints
 * nothing: it said «All spaces» over a space's address until the spaces had been read, and
 * an empty frame that then filled in would be a state of its own.
 */
const scopeKnown = computed(() => props.scope !== null && props.spaces !== null)
/** With no space to choose there is no choice to show: the work area says there are none. */
const spaceChoiceShown = computed(
  () => !scopeKnown.value || props.scope?.kind === 'space' || Boolean(props.spaces?.length),
)
/** An empty heading is no heading: a reader is not told of one with nothing in it. */
const titleHidden = computed(() => (props.title ? undefined : 'true'))

/** The space the scope names, as the context lists it; undefined at the top or when absent. */
const openSpace = computed(() => {
  const { scope, spaces } = props
  return scope?.kind === 'space'
    ? spaces?.find((item) => sameSpace(item, scope.space_ref))
    : undefined
})

/**
 * A space the address names that this workstation does not have. The selector stood blank
 * over a page saying it was not found; it names the space the address asked for, marked as
 * missing and not choosable.
 */
const missingSpace = computed<ChoiceOption[]>(() => {
  const { scope } = props
  if (!scopeKnown.value || scope?.kind !== 'space' || openSpace.value) return []
  const { data_scope_id, space_key } = scope.space_ref
  return [
    {
      value: spaceValue(data_scope_id, space_key),
      label: space_key,
      description: t('platform.scope.spaceMissing'),
      icon: 'board',
      disabled: true,
    },
  ]
})

const spaceOptions = computed<ChoiceOption[]>(() => [
  {
    value: GLOBAL,
    label: props.primaryOnly ? t('platform.scope.mainStore') : t('platform.scope.global'),
    icon: 'client',
  },
  ...(props.spaces ?? []).map((space) => ({
    value: spaceValue(space.data_scope_id, space.space_key),
    label: spaceKeyLabel(props.spaces ?? [], space),
    description: space.name,
    icon: 'board' as const,
  })),
  ...missingSpace.value,
])

/**
 * A list long enough that finding an entry beats reading them all. Below seven the search
 * field is a second control asking to be skipped.
 */
const spaceSearchable = computed(() => spaceOptions.value.length > 7)

const selectedSpaceValue = computed(() => {
  const { scope } = props
  if (scope === null) return ''
  return scope.kind === 'global'
    ? GLOBAL
    : spaceValue(scope.space_ref.data_scope_id, scope.space_ref.space_key)
})

/**
 * The projects the open space can be narrowed to: its own, the default first, then those
 * of other spaces its items name, each with its own space's key. A project whose space the
 * registry does not name carries no key, and its hint says where it belongs. The others
 * stand under a heading of their own.
 */
const projectChoices = computed(() => {
  const space = openSpace.value
  if (space === undefined) return { own: [], others: [] }
  const own: ChoiceOption[] = space.projects.map((project) => ({
    value: projectValue(project.project_id),
    label: project.display_name,
    icon: 'client' as const,
  }))
  const others: ChoiceOption[] = space.other_space_projects.map((project) => ({
    value: projectValue(project.project_id),
    label: project.display_name,
    icon: 'client' as const,
    group: t('platform.scope.otherSpaces'),
    description:
      project.space_key === null
        ? t('platform.scope.externalUnknown', { key: space.space_key })
        : t('platform.scope.externalFilter', { key: space.space_key, source: project.space_key }),
  }))
  return { own, others }
})
const listedProjects = computed(() => [...projectChoices.value.own, ...projectChoices.value.others])

/** The project the address narrows to when the space does not list it. */
const missingProject = computed<ChoiceOption[]>(() => {
  const { scope } = props
  if (scope?.kind !== 'space' || scope.project_ref === undefined) return []
  const value = projectValue(scope.project_ref.project_id)
  if (listedProjects.value.some((option) => option.value === value)) return []
  return [
    {
      value,
      label: scope.project_ref.project_id,
      description: t('platform.bindings.missing'),
      icon: 'client',
      disabled: true,
    },
  ]
})

/**
 * The second choice is there only where it chooses something: a space with one project has
 * nothing to narrow. An address that narrows to a project keeps it on show, so a reader sees
 * what the work on screen is narrowed to.
 */
const projectChoiceShown = computed(
  () =>
    openSpace.value !== undefined &&
    (listedProjects.value.length > 1 ||
      (props.scope?.kind === 'space' && props.scope.project_ref !== undefined)),
)

const projectOptions = computed<ChoiceOption[]>(() => [
  {
    value: ALL_PROJECTS,
    label: t('platform.scope.allProjects'),
    description: t('platform.scope.inSpace', { key: openSpace.value?.space_key ?? '' }),
    icon: 'filters',
  },
  ...projectChoices.value.own,
  ...missingProject.value,
  ...projectChoices.value.others,
])

const projectSearchable = computed(() => projectOptions.value.length > 7)

const selectedProjectValue = computed(() => {
  const { scope } = props
  return scope?.kind === 'space' && scope.project_ref !== undefined
    ? projectValue(scope.project_ref.project_id)
    : ALL_PROJECTS
})

function chooseSpace(value: string) {
  choosing.value = false
  if (value === GLOBAL) {
    emit('scope', { kind: 'global' })
    return
  }
  const space = props.spaces?.find(
    (item) => spaceValue(item.data_scope_id, item.space_key) === value,
  )
  if (space)
    emit('scope', {
      kind: 'space',
      space_ref: { data_scope_id: space.data_scope_id, space_key: space.space_key },
    })
}

function chooseProject(value: string) {
  choosing.value = false
  const { scope } = props
  if (scope?.kind !== 'space') return
  const space_ref = scope.space_ref
  emit(
    'scope',
    value === ALL_PROJECTS
      ? { kind: 'space', space_ref }
      : { kind: 'space', space_ref, project_ref: { project_id: value.replace(/^project:/u, '') } },
  )
}

const NEW_SPACE = 'new-space'
const spaceWindow = useSpaceWindow()
const spaceEntries = computed<SpaceAction[]>(() => {
  const { scope } = props
  if (!spaceWindow) return []
  const actions =
    scope?.kind === 'space' && openSpace.value ? spaceActions(spaceWindow, scope.space_ref, t) : []
  if (!spaceWindow.creatable()) return actions
  return [
    ...actions,
    {
      key: NEW_SPACE,
      kind: 'action',
      label: t('spaceWindow.createEntry'),
      icon: 'plus',
      opens: true,
      select: spaceWindow.create,
    },
  ]
})

/**
 * On a page's bar the menu is of the space chosen there. With none, or with one this window
 * cannot edit, it would open on «New space…» alone, which a report is no place for.
 */
const menuShown = computed(() => spaceEntries.value.some(({ key }) => key !== NEW_SPACE))

const selectedProject = computed(() =>
  selectedProjectValue.value === ALL_PROJECTS
    ? undefined
    : projectOptions.value.find(({ value }) => value === selectedProjectValue.value),
)
const scopeDescription = computed(() =>
  [
    spaceOptions.value.find(({ value }) => value === selectedSpaceValue.value)?.label,
    selectedProject.value?.label,
  ]
    .filter(Boolean)
    .join(' · '),
)

/** What the inline button is called, the scope it says among it. */
const choicesLabel = computed(() =>
  t(props.hideProjects ? 'platform.scope.label' : 'platform.scope.choices'),
)
const inlineName = computed(() =>
  props.saysScope ? `${choicesLabel.value}: ${scopeDescription.value}` : choicesLabel.value,
)
/** The one name a bar short of room says: what the page is narrowed to, the project before the
 * space, so figures of one project never stand under the space's name alone. */
const shortScope = computed(() => {
  const { scope } = props
  if (selectedProject.value) return selectedProject.value.label
  return scope?.kind === 'space' ? scope.space_ref.space_key : t('platform.scope.globalShort')
})
const inlineEntries = computed(() =>
  props.saysScope && !menuShown.value ? [] : spaceEntries.value,
)

const spaceChoice = useTemplateRef<{ show: () => void }>('spaceChoice')
/** Opens the choice of a space, for a page whose way out is to choose one. */
defineExpose({ chooseSpace: () => spaceChoice.value?.show() })
</script>

<template>
  <DefineChoices>
    <div
      v-if="spaceChoiceShown"
      class="operating-scope"
      data-scope-choice="space"
      :class="{ 'is-unknown': !scopeKnown }"
    >
      <span v-if="inline">{{ t('platform.scope.label') }}</span>
      <ChoiceSelect
        ref="spaceChoice"
        :model-value="selectedSpaceValue"
        :options="spaceOptions"
        :label="t('platform.scope.label')"
        :searchable="spaceSearchable"
        :search-label="t('platform.scope.searchSpaces')"
        :empty-label="t('settings.noOptions')"
        @update:model-value="chooseSpace"
      />
    </div>
    <div
      v-if="!hideProjects && scopeKnown && projectChoiceShown"
      class="project-scope"
      data-scope-choice="project"
    >
      <span v-if="inline">{{ t('platform.scope.project') }}</span>
      <ChoiceSelect
        :model-value="selectedProjectValue"
        :options="projectOptions"
        :label="t('platform.scope.project')"
        :searchable="projectSearchable"
        :search-label="t('platform.scope.searchProjects')"
        :empty-label="t('settings.noOptions')"
        @update:model-value="chooseProject"
      />
    </div>
  </DefineChoices>
  <Teleport
    v-if="inline"
    :to="inline"
  >
    <VButton
      v-if="saysScope"
      v-tooltip.name="inlineName"
      class="scope-said"
      size="compact"
      data-scope-choice="section"
      aria-haspopup="dialog"
      :aria-label="inlineName"
      reach
      @click="choosing = true"
    >
      <span class="scope-whole one-line">{{ scopeDescription }}</span>
      <span class="scope-short one-line">{{ shortScope }}</span>
      <VIcon
        name="chevron-down"
        :size="14"
      />
    </VButton>
    <VButton
      v-else
      v-tooltip.name="t('platform.scope.choices')"
      size="compact"
      variant="ghost"
      data-scope-choice="board"
      aria-haspopup="dialog"
      :aria-description="scopeDescription"
      :aria-label="t('platform.scope.choices')"
      reach
      @click="choosing = true"
    >
      <span class="scope-name">{{ t('platform.scope.choices') }}</span>
      <span class="scope-key one-line">{{
        openSpace?.space_key ?? t('platform.scope.label')
      }}</span>
      <VIcon
        name="chevron-down"
        :size="14"
      />
      <span
        v-if="selectedProject"
        v-tooltip.clipped="selectedProject.label"
        class="scope-project-name one-line"
        >{{ selectedProject.label }}</span
      >
    </VButton>
    <DialogFrame
      :open="choosing"
      :title="choicesLabel"
      :close-label="t('spaceWindow.close')"
      :as-form="false"
      @close="choosing = false"
    >
      <div class="scope-choices">
        <Choices />
        <div
          v-if="inlineEntries.length"
          class="scope-actions"
          role="group"
          :aria-label="t('spaceWindow.menu')"
        >
          <strong>{{ t('spaceWindow.menu') }}</strong>
          <VButton
            v-for="action in inlineEntries"
            :key="action.key"
            class="scope-action"
            variant="text"
            :disabled="action.disabled"
            @click="run(action)"
          >
            <VIcon
              v-if="action.icon"
              :name="action.icon"
              :size="16"
            />
            {{ action.label }}
          </VButton>
        </div>
      </div>
    </DialogFrame>
  </Teleport>
  <header
    v-else
    class="context-bar"
    :class="[$attrs.class, { 'context-reserved': hideScopes && !inlineTarget }]"
  >
    <div
      class="context-title"
      :class="{ 'visually-hidden': titleInTab }"
    >
      <h1
        class="module-title"
        :aria-hidden="titleHidden"
      >
        {{ title }}
      </h1>
    </div>
    <div
      v-if="!hideScopes"
      class="context-controls"
    >
      <Choices />
      <div
        v-if="menuShown"
        class="space-menu"
        data-scope-choice="space-menu"
        :class="{ 'is-unknown': !scopeKnown }"
      >
        <VMenu
          icon="more"
          :entries="spaceEntries"
          :label="t('spaceWindow.menu')"
        />
      </div>
    </div>
  </header>
</template>

<style scoped>
.context-bar {
  /* A selector in the chrome runs the control grammar on the chrome's own ramp:
     the bar names the two fills and the selector's own state rules read them. */
  --color-choice-trigger-fill: var(--color-navigation-raised);
  --color-choice-trigger-fill-hover: var(--color-navigation-active);

  position: relative;
  z-index: 20;
  display: grid;
  flex: 0 0 auto;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-4);
  align-items: center;
  padding: var(--space-3) var(--space-5);
  color: var(--color-text);
  background: var(--color-navigation);

  /* Choice selectors need space on either side of their visible values. */
  :deep(.choice-trigger) {
    min-height: var(--size-control-height);
    padding: 0 var(--space-3);
  }
}

.scope-key {
  display: none;
}

/* The bar the button stands in says which of the two it has room for. */
.scope-said {
  flex-shrink: 1;
  max-inline-size: 100%;
}

.scope-whole {
  display: var(--scope-whole, inline);
}

.scope-short {
  display: var(--scope-short, none);
}

.scope-project-name {
  max-width: 16cqi;
}

@container workspace (width <= 840px) {
  .scope-key {
    display: inline-block;
    max-width: 12cqi;
  }

  .scope-name,
  .scope-project-name {
    display: none;
  }
}

.scope-actions {
  display: grid;
  gap: var(--space-1);
  padding-block-start: var(--space-3);

  & .scope-action {
    justify-content: flex-start;
  }
}

.scope-choices {
  display: grid;
  gap: var(--space-4);

  & :is(.operating-scope, .project-scope) {
    display: grid;
    gap: var(--space-2);
    min-width: 0;
    max-width: none;
    font: var(--font-label);
  }

  & :deep(.choice-select) {
    width: 100%;
  }
}

.context-bar:has(> .visually-hidden) {
  grid-template-columns: minmax(0, 1fr);

  &:not(:has(.context-controls), .context-reserved) {
    padding: 0;
  }
}

.context-reserved::after {
  content: '';
  min-block-size: var(--size-control-height);
}

.context-title {
  min-width: 0;
}

.module-title {
  /* The line a title stands on, held while it has none. */
  min-height: 1lh;
  margin: 0;
  font: var(--font-title);
  letter-spacing: -0.01em;
}

/* The project's choice stands in the same cluster as the space's, after it, and takes
   space only in a space that has projects to choose. */
.context-controls {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
  justify-content: flex-end;
  justify-self: end;
  align-items: center;
  min-width: 0;
  max-width: 100%;
}

.operating-scope {
  min-width: 220px;
  max-width: 340px;

  &.is-unknown {
    visibility: hidden;
  }
}

.project-scope {
  min-width: 180px;
  max-width: 280px;
}

/* Like the space's choice, the menu keeps its box until the scope is known, so the bar's
   controls stand where they will stay from the first frame, as the skeleton draws them. */
.space-menu.is-unknown {
  visibility: hidden;
}

/* The bar measures the space it was given, not the window: the rail beside it
   is its 64px icons or any width from 200 to 480px the operator drags it to, so
   the same window hands the bar many widths and a viewport threshold could only
   ever describe one of them. */
@container main (width <= 764px) {
  .context-bar {
    grid-template-columns: minmax(0, 1fr) auto;
  }

  .context-controls {
    max-width: min(100%, var(--size-module-column));
  }
}

@container main (width <= 586px) {
  .context-bar {
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-2);
    padding: var(--space-2) var(--space-3);
  }

  .context-controls {
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: var(--space-2);
    justify-self: stretch;
    width: 100%;
    max-width: none;
  }

  :is(.operating-scope, .project-scope) {
    grid-column: 1;
    min-width: 0;
    max-width: none;

    & :deep(.choice-select) {
      width: 100%;
    }
  }

  /* The menu stands beside the space's choice, not on a line of its own under it. */
  .context-controls:has(.space-menu) {
    grid-template-columns: minmax(0, 1fr) auto;

    & :deep(.operating-scope) {
      grid-row: 1;
    }

    & :deep(.project-scope) {
      grid-column: 1 / -1;
    }

    & .space-menu {
      grid-row: 1;
      grid-column: 2;
    }
  }
}
</style>
