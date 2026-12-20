<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { ChainScope } from '@/shared/api/planningChainApi.ts'
import ScopeChip from '@/shared/ui/ScopeChip.vue'

const props = defineProps<{ chain: { reference: string; scope: ChainScope }; count: number }>()
const emit = defineEmits<{ exit: [] }>()
const { t } = useI18n()
const scope = computed(() =>
  t(props.chain.scope === 'tree' ? 'workItem.chain.scopeTree' : 'workItem.chain.scopeChain'),
)
</script>

<template>
  <ScopeChip
    :label="t('graph.chainChip', { scope, reference: chain.reference, count })"
    :exit-label="t('graph.chainExit', { reference: chain.reference })"
    @exit="emit('exit')"
  />
</template>
