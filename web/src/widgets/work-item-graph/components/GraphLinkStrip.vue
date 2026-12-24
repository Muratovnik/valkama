<script setup lang="ts">
/**
 * What the field asks for while a task is being linked: how it is linked, and the two ways out,
 * finding the other task by its title and leaving. It stands over the field's top edge, so
 * nothing the person is about to point at moves, and it is announced as it comes.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { LinkAsk } from '@/widgets/work-item-graph/composables/useGraphLinkPick.ts'

import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ ask: LinkAsk | null }>()
const emit = defineEmits<{ find: []; leave: [] }>()
const { t } = useI18n()

const words = computed(() =>
  props.ask ? t(`graph.linkAsk.${props.ask.key}`, { reference: props.ask.source.reference }) : '',
)
</script>

<template>
  <div
    class="graph-link-strip"
    :class="{ asking: ask }"
  >
    <p
      class="graph-link-words"
      role="status"
    >
      {{ words }}
    </p>
    <template v-if="ask">
      <VButton
        size="compact"
        reach
        @click="emit('find')"
        >{{ t('graph.linkFind') }}</VButton
      >
      <VButton
        size="compact"
        variant="ghost"
        reach
        @click="emit('leave')"
        >{{ t('graph.linkLeave') }}</VButton
      >
    </template>
  </div>
</template>

<style scoped>
/* Its status line stands empty while nothing is asked, so what is asked is announced. */
.graph-link-strip {
  position: absolute;
  top: var(--space-2);
  z-index: 6;
  max-inline-size: calc(100% - 2 * var(--space-2));
  margin-inline: var(--space-2);

  &.asking {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    align-items: center;
    padding: var(--space-2) var(--space-3);
    border: 1px solid var(--color-rule-strong);
    color: var(--color-text);
    background: var(--color-surface);
    border-radius: var(--radius-control);
    box-shadow: 0 14px 34px var(--color-shadow);
  }
}

.graph-link-words {
  margin: 0;
  font: var(--font-line);
}
</style>
