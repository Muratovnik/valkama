<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import type { PlanningViewMode } from '@/pages/planning/PlanningWorkspace.vue'

import { WORK_COMMANDS } from '@/entities/work-item/utils/workCommands.ts'
import type { WorkCommandId } from '@/entities/work-item/utils/workCommands.ts'

import { holdsTerm, termOf } from '@/shared/lib/textFold.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  open: boolean
  writable: boolean
  paired?: boolean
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
  'create',
  'find',
  'panes',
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

const symbols: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
}
function keys(id: WorkCommandId) {
  return id === 'create' && locale.value === 'ru'
    ? [WORK_COMMANDS.create.keys[0], 'Т']
    : WORK_COMMANDS[id].keys.map((key) => symbols[key] ?? key)
}
const shortcuts = (id: WorkCommandId) => keys(id).join(' / ')

const commands = computed(() => {
  const search = termOf(query.value)
  const shortcut = search.replaceAll(' ', '')
  return order.filter((id) => {
    if (id === 'create' && !props.writable) return false
    if (id === 'panes' && !props.paired) return false
    if (!props.view && id !== 'find' && id !== 'panes') return false
    if (LIST_ONLY.has(id) && props.view !== 'list') return false
    if (id === 'horizontal' && props.view === 'list') return false
    if (holdsTerm(t(WORK_COMMANDS[id].label), search)) return true
    return [...WORK_COMMANDS[id].keys, ...keys(id)].some((key) => holdsTerm(key, shortcut))
  })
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
    <dl
      v-if="commands.length"
      class="key-guide"
    >
      <template
        v-for="id in commands"
        :key="id"
      >
        <dt>{{ t(WORK_COMMANDS[id].label) }}</dt>
        <dd class="key-guide-keys">{{ shortcuts(id) }}</dd>
      </template>
    </dl>
    <p
      v-else
      role="status"
    >
      {{ t('workCommands.empty') }}
    </p>
  </DialogFrame>
</template>

<style scoped>
.key-guide {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-2) var(--space-4);
  margin: var(--space-3) 0 0;
  overflow-wrap: anywhere;
}

.key-guide-keys {
  margin: 0;
  text-align: end;
}
</style>
