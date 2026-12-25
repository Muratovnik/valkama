<script setup lang="ts">
/**
 * The way to the rest of a list that begins with its first rows (`useFirstRows`), under them:
 * «Show all N», the N being everything the list counts. One look and one wording for every such list.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import VButton from '@/shared/ui/VButton.vue'

const props = defineProps<{ count: number }>()
const emit = defineEmits<{ press: [] }>()

const { n, t } = useI18n()
const words = computed(() => t('platform.actions.showAll', { count: n(props.count) }))
</script>

<template>
  <VButton
    class="show-all-rows"
    variant="text"
    size="inline"
    @click="emit('press')"
  >
    {{ words }}
  </VButton>
</template>

<style scoped>
/* Its words start where the names of the rows over it do, the press's own room taken off. */
.show-all-rows {
  justify-self: start;
  margin-inline-start: calc(var(--space-3) - var(--space-2));
}
</style>
