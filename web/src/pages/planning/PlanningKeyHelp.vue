<script lang="ts">
/** What the window has now for the keys of its navigation and its tabs to act on. */
interface ShellKeys {
  /** Two tabs or more stand in one strip. */
  beside: boolean
  closable: boolean
  /** The tab on show is a conversation, which has a find of its own. */
  conversation: boolean
  /** Two groups of tabs are on show. */
  panes: boolean
  /** The navigation stands at the side, where its edge can be moved. */
  rail: boolean
  /** The tab on show is a card, a conversation or a document, not a section. */
  reader: boolean
  /** A notice at the window's corner offers to take back what a press did. */
  undo: boolean
}
</script>

<script setup lang="ts">
/**
 * The keys that work now: those of the view on show, then, opened from the navigation, those of
 * the panel and the tabs. A key that has nothing to act on is left out. `data-key-group` names
 * each group.
 */
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { PlanningViewMode } from '@/pages/planning/PlanningWorkspace.vue'

import { WORK_COMMANDS } from '@/entities/work-item/utils/workCommands.ts'
import type { WorkCommandId } from '@/entities/work-item/utils/workCommands.ts'

import { holdsTerm, termOf } from '@/shared/lib/textFold.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import SectionHeading from '@/shared/ui/SectionHeading.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  open: boolean
  writable: boolean
  /** Which of the shell's own keys do something now; absent in a guide a task opened. */
  shell?: ShellKeys
  view?: PlanningViewMode
}>()
const emit = defineEmits<{ close: [] }>()
const { t, locale } = useI18n()
const subtitle = computed(() => (props.view ? t(`workCommands.scope.${props.view}`) : undefined))
const query = ref('')
watch(
  () => props.open,
  () => {
    query.value = ''
  },
)
const order: readonly WorkCommandId[] = [
  'previous',
  'next',
  'horizontal',
  'page',
  'first',
  'last',
  'open',
  'menu',
  'create',
  'find',
  'findInList',
  'nextMatch',
  'previousMatch',
  'help',
]
const LIST_ONLY: ReadonlySet<WorkCommandId> = new Set([
  'page',
  'findInList',
  'nextMatch',
  'previousMatch',
])

/** The keys of the navigation and of the tabs, in the order of the screen, by what each needs. */
const SHELL: readonly (readonly [WorkCommandId, (keys: ShellKeys) => boolean])[] = [
  ['railMove', () => true],
  ['railWidth', ({ rail }) => rail],
  ['railFold', ({ rail }) => rail],
  ['tabWalk', ({ beside }) => beside],
  ['tabMove', ({ beside }) => beside],
  ['tabClose', ({ closable }) => closable],
  ['findInConversation', ({ conversation }) => conversation],
  ['referenceCard', ({ reader }) => reader],
  ['readerClose', ({ reader }) => reader],
  ['panes', ({ panes }) => panes],
  ['undo', ({ undo }) => undo],
]

const symbols: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
}
const drawn = (key: string) => key.replace(/Arrow(?:Up|Down|Left|Right)$/u, (name) => symbols[name])
function keys(id: WorkCommandId) {
  return id === 'create' && locale.value === 'ru'
    ? [WORK_COMMANDS.create.keys[0], 'Т']
    : WORK_COMMANDS[id].keys.map((key) => drawn(key))
}
const shortcuts = (id: WorkCommandId) => keys(id).join(' / ')

const search = computed(() => termOf(query.value))
function found(id: WorkCommandId) {
  if (holdsTerm(t(WORK_COMMANDS[id].label), search.value)) return true
  const shortcut = search.value.replaceAll(' ', '')
  return [...WORK_COMMANDS[id].keys, ...keys(id)].some((key) => holdsTerm(key, shortcut))
}
const commands = computed(() =>
  order.filter((id) => {
    if (id === 'create' && !props.writable) return false
    if (!props.view && id !== 'find') return false
    if (LIST_ONLY.has(id) && props.view !== 'list') return false
    if (id === 'menu' && props.view !== 'graph') return false
    if (id === 'horizontal' && props.view === 'list') return false
    return found(id)
  }),
)
const groups = computed(() => {
  const { shell } = props
  return [
    { key: 'view', heading: '', ids: commands.value },
    {
      key: 'shell',
      heading: t('workCommands.shell'),
      ids: shell ? SHELL.flatMap(([id, works]) => (works(shell) && found(id) ? [id] : [])) : [],
    },
  ].filter(({ ids }) => ids.length)
})
</script>

<template>
  <DialogFrame
    :open="open"
    :title="t(WORK_COMMANDS.help.label)"
    :subtitle="subtitle"
    :close-label="t('workCommands.close')"
    @close="emit('close')"
  >
    <VTextInput
      v-if="view"
      v-model="query"
      :label="t('workCommands.filter')"
    />
    <template v-if="groups.length">
      <section
        v-for="group in groups"
        :key="group.key"
        class="key-group"
        :data-key-group="group.key"
      >
        <SectionHeading
          v-if="group.heading"
          as="h3"
          rank="group"
          >{{ group.heading }}</SectionHeading
        >
        <dl class="key-guide">
          <template
            v-for="id in group.ids"
            :key="id"
          >
            <dt>{{ t(WORK_COMMANDS[id].label) }}</dt>
            <dd class="key-guide-keys">{{ shortcuts(id) }}</dd>
          </template>
        </dl>
      </section>
    </template>
    <p
      v-else
      role="status"
    >
      {{ t('workCommands.empty') }}
    </p>
  </DialogFrame>
</template>

<style scoped>
.key-group {
  display: grid;
  gap: var(--space-heading-content);
  margin-block-start: var(--space-3);

  & + & {
    margin-block-start: var(--space-5);
  }
}

.key-guide {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-2) var(--space-4);
  margin: 0;
  overflow-wrap: anywhere;
}

.key-guide-keys {
  margin: 0;
  text-align: end;
}
</style>
