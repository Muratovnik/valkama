<script setup lang="ts">
/** The last row of a list of the panel that shows its first rows: the rest, or the first again. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  /** How many rows are out of sight now. */
  hidden: number
}>()
const all = defineModel<boolean>({ required: true })
const { t } = useI18n()
const label = computed(() =>
  all.value ? t('liveWork.less') : t('liveWork.more', { count: props.hidden }),
)
</script>

<template>
  <button
    class="nav-more"
    type="button"
    :aria-expanded="all"
    @click="all = !all"
  >
    {{ label }}
  </button>
</template>

<style scoped>
.nav-more {
  width: 100%;
  min-height: var(--size-control-height);
  padding: 0;
  padding-inline: var(--space-nav-lead) var(--space-1);
  border: 0;
  color: var(--color-navigation-text-muted);
  font: var(--font-detail);
  text-align: start;
  background: none;
  border-radius: var(--radius-control);
  cursor: pointer;

  &:hover {
    color: var(--color-text-on-dark);
    background: var(--color-navigation-raised);
  }
}
</style>
