<script setup lang="ts">
/**
 * What a section shows while it is read for the first time (`WaitBlock`), and then what came,
 * in the slot. It keeps the rule every wait keeps (`loadingPresence`): nothing is painted for
 * the first moments, and an outline once seen stays long enough to be seen.
 */
import { useLoadingPresence } from '@/shared/ui/loadingPresence.ts'
import WaitBlock from '@/shared/ui/wait/WaitBlock.vue'
import type { WaitForm } from '@/shared/ui/wait/waitForms.ts'

const props = withDefaults(
  defineProps<{ waiting: boolean; announced?: boolean; form?: WaitForm }>(),
  { form: 'lines', announced: false },
)
const { held, shown } = useLoadingPresence(() => props.waiting)
</script>

<template>
  <WaitBlock
    v-if="held"
    :form="form"
    :shown="shown"
    :announced="announced"
  />
  <slot v-else />
</template>
