<script setup lang="ts">
/**
 * The space's projects in its window: one row each, the default chosen among them, a way to
 * add a registered project and a way to register one from a folder.
 *
 * Each row is a radio of one group, which picks the default, then the project's name, its folder
 * and its remove; the rows stand in the order of their names, as the interface's language orders
 * them. The rows share their columns, so every folder
 * starts at one edge; a long name wraps within its share of the row rather than taking the
 * folder's room, and the radio stands on the name's first line. A folder too long for its row is
 * cut in its middle, so its last folder, which tells one project from the next, stays whole while
 * the row has room for it; it is shown whole in its hint. The radio is named by the project's name
 * and described by its folder, which tells one project from the next to a reader as well, and
 * focus a key brings onto the radio lays a cut folder whole (`focusAnchorOf`). On a narrow window
 * the folder goes under the name.
 *
 * The start of a cut folder is as wide as what it shows of itself and its «…», worked out from
 * the room its row leaves it (`ellipsisFit`), so the «…» stands against the last folder in every
 * row: given all that room, the start hid whole letters and left what remained of one empty
 * after its «…», from none to some 8px a row. A last folder cut too leaves the start its first
 * letter and the whole «…» (`ellipsisLeast`): a fixed 1.5em left some starts less, and the
 * browser drew the letter and one dot of the «…».
 *
 * «Add project» (data-part="add-project") reveals a search over registered projects
 * outside this space: those in no space first, then those of other spaces, which say what moving one means. What is typed
 * finds a project by its name before one only its folder matches. The default of a space that
 * keeps other projects is listed and not choosable, with its reason. «New project from folder…»
 * opens `SpaceFolderProject`.
 *
 * Every row carries `data-project` with its id; its parts are `data-part` `default`, `name`,
 * `root` (what comes before its last folder `root-head`, its last folder `root-tail`), `fresh`,
 * `remove`.
 */
import { computed, nextTick, onMounted, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useResizeObserver } from '@vueuse/core'

import {
  byName,
  namesFirst,
  pathParts,
  withDefault,
  withoutProject,
  withProject,
} from '@/features/space-window/spaceDraft.ts'
import type { ProjectChoice, SpaceDraft } from '@/features/space-window/spaceDraft.ts'
import SpaceFolderProject from '@/features/space-window/SpaceFolderProject.vue'

import { ellipsisFit, ellipsisLeast } from '@/shared/lib/ellipsisFit.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import type { ChoiceOption } from '@/shared/ui/choiceControls.ts'
import ChoiceSelect from '@/shared/ui/ChoiceSelect.vue'
import ConfirmStrip from '@/shared/ui/ConfirmStrip.vue'
import SearchCombobox from '@/shared/ui/SearchCombobox.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  choices: readonly ProjectChoice[]
  disabled: boolean
  /** The ids every registered project has, which a folder's new project cannot take. */
  takenIds: readonly string[]
  focusAdd?: boolean
  savedIds?: readonly string[]
}>()
const draft = defineModel<SpaceDraft>({ required: true })
const { locale, t } = useI18n()
const group = useId()

/** What is typed in «Add project», which puts the projects it names first. */
const query = ref('')
const saved = computed(() => new Set(props.savedIds))
const rows = computed(() =>
  byName(draft.value.projects, locale.value).map((project) => ({
    ...project,
    path: pathParts(project.root),
    saved: saved.value.has(project.project_id),
  })),
)

const options = computed<ChoiceOption[]>(() =>
  namesFirst(props.choices, query.value).map(({ project, from, held }) => {
    const key = from?.space_key
    let description = t('spaceWindow.inNoSpace', { root: project.root })
    if (key !== undefined) description = t(held ? 'spaceWindow.held' : 'spaceWindow.moves', { key })
    return {
      value: project.project_id,
      label: project.display_name,
      description,
      disabled: held,
      icon: 'client',
    }
  }),
)

/** The search holds nothing between additions: a chosen project becomes a row, not a value. */
const picked = ref('')
const isDefault = (id: string) => draft.value.default === id

function add(id: string) {
  const choice = props.choices.find((one) => one.project.project_id === id)
  picked.value = ''
  if (choice === undefined || choice.held) return
  const { project } = choice
  draft.value = withProject(draft.value, {
    project_id: project.project_id,
    display_name: project.display_name,
    root: project.root,
    fresh: false,
  })
}

const rowsBox = useTemplateRef<HTMLElement>('rowsBox')
const addBox = useTemplateRef<HTMLElement>('addBox')
const expanded = ref(props.focusAdd)
const addIcon = computed(() => (expanded.value ? 'chevron-up' : 'plus'))

function focusSearch() {
  moveFocus(addBox.value?.querySelector<HTMLInputElement>('input'))
  addBox.value?.scrollIntoView?.({ block: 'nearest' })
}

async function toggleAdd() {
  expanded.value = !expanded.value
  query.value = ''
  if (expanded.value) {
    await nextTick()
    focusSearch()
  }
}

/**
 * Takes the project's row away. A focused remove leaves with its row, and the focus goes to the
 * remove of the next row, else of the one before, else to «Add project», ringed as the last input
 * asks (`moveFocus`): left to the page, it stood nowhere and unringed until the next Tab.
 */
async function remove(id: string) {
  const successor = replacement.value
  excluding.value = false
  const order = rows.value.map((row) => row.project_id)
  const at = order.indexOf(id)
  const held = document.activeElement
  draft.value = withoutProject(successor ? withDefault(draft.value, successor) : draft.value, id)
  await nextTick()
  if (!(held instanceof HTMLElement) || held.isConnected) return
  const near = [...order.slice(at + 1), ...order.slice(0, at).reverse()]
    .map((one) =>
      rowsBox.value?.querySelector<HTMLElement>(
        `[data-project="${CSS.escape(one)}"] [data-part="remove"]`,
      ),
    )
    .find(Boolean)
  moveFocus(near ?? addBox.value?.querySelector<HTMLElement>('[data-part="add-project"]'))
}

const folderOpen = defineModel<boolean>('folderOpen', { default: false })

const excluding = defineModel<boolean>('excluding', { default: false })
const departing = ref('')
const replacement = ref('')
const details = ref(false)
const helpHint = computed(() => (details.value ? '' : t('spaceWindow.defaultHint')))

const primary = computed(() => rows.value.find((row) => isDefault(row.project_id)))
const alternatives = computed(() =>
  rows.value
    .filter((row) => row.project_id !== departing.value)
    .map((row) => ({ value: row.project_id, label: row.display_name, description: row.root })),
)

function propose(id: string) {
  departing.value = id
  const next = rows.value.findIndex((row) => row.project_id === id) + 1
  const suggested = rows.value[next] ?? rows.value[0]
  replacement.value =
    isDefault(id) && rows.value.length > 1 && suggested ? suggested.project_id : ''
  excluding.value = true
}

function consequence(name: string) {
  const after = rows.value.find(
    (row) => row.project_id === (replacement.value || draft.value.default),
  )
  return t(rows.value.length === 1 ? 'spaceWindow.lastProject' : 'spaceWindow.excludeProject', {
    name,
    count: rows.value.length - 1,
    project: after?.display_name,
    root: after?.root,
  })
}

watch(
  () => draft.value.projects,
  async (now, before) => {
    const joined = now.find((row) => !before.some((old) => old.project_id === row.project_id))
    if (!joined) return
    expanded.value = false
    query.value = ''
    await nextTick()
    const row = rowsBox.value?.querySelector<HTMLElement>(
      `[data-project="${CSS.escape(joined.project_id)}"]`,
    )
    moveFocus(row?.querySelector<HTMLInputElement>('input'))
    row?.scrollIntoView({ block: 'nearest' })
  },
)

onMounted(() => {
  if (props.focusAdd) focusSearch()
})

async function closeFolder() {
  folderOpen.value = false
  await nextTick()
  if (expanded.value)
    moveFocus(addBox.value?.querySelector<HTMLElement>('[data-part="from-folder"]'))
}

/**
 * How wide each cut folder's start stands, by its project: what it shows of itself and its «…»
 * in the room the row leaves it beside the last folder, the «…» measured on one drawn in the
 * folders' type (`dots`); and the least a start shows, its first letter and its «…», which a
 * last folder cut too leaves it. Read again whenever a folder's box or its last folder's
 * changes, which covers another width, another row and the fonts arriving.
 */
const dots = useTemplateRef<HTMLElement>('dots')
const roots = useTemplateRef<HTMLElement[]>('roots')
const tails = useTemplateRef<HTMLElement[]>('tails')
const headFits = shallowRef<Partial<Record<string, number>>>({})
const headLeasts = shallowRef<Partial<Record<string, number>>>({})
function fitHeads() {
  const fits: Partial<Record<string, number>> = {}
  const leasts: Partial<Record<string, number>> = {}
  for (const root of roots.value ?? []) {
    const words = root.querySelector('[data-part="root-head"]')?.firstChild
    const tail = root.querySelector<HTMLElement>('[data-part="root-tail"]')
    const project = root.closest<HTMLElement>('[data-project]')?.dataset.project
    if (!(words instanceof Text) || !tail || !dots.value || project === undefined) continue
    const room = root.getBoundingClientRect().width - tail.getBoundingClientRect().width
    const dotsWidth = dots.value.getBoundingClientRect().width
    leasts[project] = ellipsisLeast(words, dotsWidth)
    const fit = ellipsisFit(words, room, dotsWidth)
    if (fit !== null) fits[project] = fit
  }
  headFits.value = fits
  headLeasts.value = leasts
}
useResizeObserver(() => [...(roots.value ?? []), ...(tails.value ?? [])], fitHeads)
const headFit = (project: string) => {
  const fit = headFits.value[project]
  return fit === undefined ? undefined : { '--root-head-fit': `${String(fit)}px` }
}
const headLeast = (project: string) => {
  const least = headLeasts.value[project]
  return least === undefined ? undefined : { '--root-head-least': `${String(least)}px` }
}
</script>

<template>
  <section
    class="space-projects"
    :aria-label="t('spaceWindow.projects')"
  >
    <div class="projects-heading">
      <h3 class="projects-head">{{ t('spaceWindow.projects') }}</h3>
      <VButton
        v-if="primary"
        v-tooltip.detail="helpHint"
        variant="ghost"
        size="compact"
        :aria-label="t('spaceWindow.defaultGroup')"
        :aria-expanded="details"
        icon
        @click="details = !details"
      >
        <VIcon
          name="info"
          :size="15"
        />
      </VButton>
    </div>
    <span
      ref="dots"
      class="root-dots"
      aria-hidden="true"
      >…</span
    >
    <p
      :id="`${group}-purpose`"
      class="project-purpose"
      :hidden="!details || !primary"
    >
      {{ t('spaceWindow.defaultHint') }}
    </p>
    <div
      v-if="draft.projects.length"
      ref="rowsBox"
      class="project-rows"
      role="radiogroup"
      :aria-label="t('spaceWindow.defaultGroup')"
      :aria-describedby="`${group}-purpose`"
    >
      <div
        v-for="project in rows"
        :key="project.project_id"
        class="project-row"
        :data-project="project.project_id"
      >
        <input
          :id="`${group}-choice-${project.project_id}`"
          class="project-default"
          data-part="default"
          type="radio"
          :name="group"
          :value="project.project_id"
          :checked="isDefault(project.project_id)"
          :disabled="disabled || excluding || folderOpen"
          :aria-describedby="`${group}-root-${project.project_id}`"
          @change="draft = withDefault(draft, project.project_id)"
        />
        <label
          class="project-name"
          data-part="name"
          :for="`${group}-choice-${project.project_id}`"
          >{{ project.display_name }}</label
        >
        <span
          :id="`${group}-root-${project.project_id}`"
          ref="roots"
          v-tooltip.clipped="project.root"
          class="project-root"
          data-part="root"
          :style="headLeast(project.project_id)"
          ><span
            v-if="project.path.head"
            class="root-head one-line"
            data-part="root-head"
            :style="headFit(project.project_id)"
            >{{ project.path.head }}</span
          ><span
            ref="tails"
            class="root-tail one-line"
            data-part="root-tail"
            :class="{ 'is-whole': !project.path.head }"
            >{{ project.path.tail }}</span
          ></span
        >
        <span class="project-marks">
          <span
            v-if="draft.default === project.project_id"
            class="project-mark"
            >{{ t('spaceWindow.default') }}</span
          >
          <span
            v-if="!project.saved"
            class="project-mark"
            data-part="fresh"
            >{{ t('spaceWindow.fresh') }}</span
          >
        </span>
        <VButton
          v-tooltip.name="t('spaceWindow.removeProject', { name: project.display_name })"
          class="project-remove"
          data-part="remove"
          variant="ghost"
          size="compact"
          :disabled="disabled || excluding || folderOpen"
          :aria-label="t('spaceWindow.removeProject', { name: project.display_name })"
          icon
          @click="propose(project.project_id)"
        >
          <VIcon
            name="close"
            :size="15"
          />
        </VButton>
        <div
          v-if="excluding && project.project_id === departing"
          class="project-confirm"
          data-part="exclude"
        >
          <ChoiceSelect
            v-if="replacement"
            v-model="replacement"
            :label="t('spaceWindow.defaultGroup')"
            :options="alternatives"
          />
          <ConfirmStrip
            :message="consequence(project.display_name)"
            :cancel-label="t('spaceWindow.keepProject')"
            :confirm-label="t('spaceWindow.exclude')"
            @cancel="excluding = false"
            @confirm="remove(project.project_id)"
          />
        </div>
      </div>
    </div>
    <div
      v-if="!folderOpen"
      ref="addBox"
      class="projects-add"
    >
      <VButton
        data-part="add-project"
        variant="ghost"
        :disabled="disabled || excluding"
        :aria-expanded="expanded"
        @click="toggleAdd"
      >
        <VIcon
          :name="addIcon"
          :size="15"
        />
        {{ t('spaceWindow.add') }}
      </VButton>
      <template v-if="expanded">
        <SearchCombobox
          class="projects-search"
          :model-value="picked"
          :options="options"
          :label="t('spaceWindow.add')"
          :placeholder="t('spaceWindow.addPlaceholder')"
          :empty-label="t('spaceWindow.addEmpty')"
          :disabled="disabled || excluding"
          hide-label
          @update:model-value="add"
          @search="query = $event"
        />
        <VButton
          variant="ghost"
          data-part="from-folder"
          :disabled="disabled || excluding"
          @click="folderOpen = true"
          >{{ t('spaceWindow.fromFolder') }}</VButton
        >
      </template>
    </div>
    <SpaceFolderProject
      v-if="folderOpen"
      v-model="draft"
      :taken-ids="takenIds"
      @close="closeFolder"
    />
  </section>
</template>

<style scoped>
.space-projects {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.project-confirm {
  display: grid;
  grid-column: 1 / -1;
  gap: var(--space-2);
  min-width: 0;
}

.projects-head {
  margin: 0;
  font: var(--font-label);
}

.projects-heading {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}

.project-purpose {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-note);
  overflow-wrap: anywhere;
}

/* The radio, the name, the folder, the marks and the remove on one line. The rows borrow the
   list's columns, so the longest name sets where every folder starts, up to its share of the
   row: a longer one wraps there. The folder takes what the line has left. Sized to its longest
   name alone, the name's column took the whole row and left every folder none. */
.project-rows {
  --project-name-share: 40%;

  display: grid;
  grid-template-columns:
    auto fit-content(var(--project-name-share)) minmax(0, 1fr) auto
    var(--size-control-height);
  gap: var(--space-1) var(--space-3);
  min-width: 0;
}

/* Each part stands on the row's first line, the middle of a control's height, however many
   lines a long name wraps to: centred on the whole row, the radio stood between a wrapped
   name's lines. Words are set down by half of what their line leaves of that height. */
.project-row {
  display: grid;
  grid-template-columns: subgrid;
  grid-column: 1 / -1;
  row-gap: var(--space-2);
  align-items: start;
  min-height: var(--size-control-height);
}

.project-default {
  inline-size: var(--font-size-interface);
  block-size: var(--font-size-interface);
  margin: calc(var(--size-control-height) / 2 - var(--font-size-interface) / 2) 0 0;
}

.project-name,
.project-root {
  padding-block: calc(var(--size-control-height) / 2 - 0.5lh);
}

.project-name {
  font-weight: 600;
  overflow-wrap: anywhere;
}

/* Cut in its middle: what comes before its last folder gives way first, ending in «…», and
   the last folder, with the separator before it, stays whole while the row has room for it,
   then is cut at its end too. The start's first letter and its whole «…» are always left
   (`--root-head-least`, measured), so the «…» says a part is missing. A cut start is as wide
   as what it shows (`--root-head-fit`), so its «…» stands against the last folder. */
.project-root {
  --root-head-least: 1.5em;

  display: flex;
  min-width: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-dense);
  white-space: nowrap;
}

/* A «…» in the folders' type, never seen, that a cut start is measured with. */
.root-dots {
  position: absolute;
  font-size: var(--font-size-dense);
  white-space: pre;
  pointer-events: none;
  visibility: hidden;
}

.root-head {
  --root-head-fit: none;

  flex: 0 1 auto;
  min-width: 0;
  max-width: var(--root-head-fit);
}

.root-tail {
  flex: 0 0 auto;
  max-width: calc(100% - var(--root-head-least));

  &.is-whole {
    max-width: 100%;
  }
}

/* Smaller words than the name's, centred on the same middle: a line of the control's height. */
.project-marks {
  display: grid;
  gap: var(--space-2);
  align-content: center;
  align-items: center;
  min-height: var(--size-control-height);
}

.project-mark {
  justify-self: end;
  padding-inline: var(--space-2);
  color: var(--color-text);
  font-size: var(--font-size-meta);
  font-weight: 600;
  background: var(--color-surface-muted);
  border-radius: var(--radius-card);

  &[data-part='fresh'] {
    color: var(--color-accent);
  }
}

.project-remove {
  justify-self: end;
  margin-block-start: calc(var(--size-control-height) / 2 - var(--size-control-height-compact) / 2);
}

.projects-add {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
  min-width: 0;
}

.projects-search {
  justify-self: stretch;
  min-width: 0;
}

/* A narrow window: the folder goes under the name, beside the radio's column. */
@container overlay (width < 520px) {
  .project-rows {
    grid-template-columns: auto minmax(0, 1fr) auto var(--size-control-height);
  }

  .project-row {
    grid-template-areas:
      'radio name marks remove'
      '. root root .';
    row-gap: 0;
  }

  .project-default {
    grid-area: radio;
  }

  .project-name {
    grid-area: name;
  }

  .project-root {
    grid-area: root;
    padding-block: 0;
  }

  .project-marks {
    grid-area: marks;
  }

  .project-remove {
    grid-area: remove;
  }
}
</style>
