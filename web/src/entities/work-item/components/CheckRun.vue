<script setup lang="ts">
/** One recorded check: its command, when it ran, on which revision and commit, and how it ended. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  run: {
    command: string
    exit_code: number | null
    head: string
    recorded_at: string
    revision: number
  }
}>()
const { t, d } = useI18n()

/** When it was recorded; a value that is no time is shown as it came, not as «Invalid Date». */
const recorded = computed(() => {
  const moment = new Date(props.run.recorded_at)
  return Number.isNaN(moment.valueOf()) ? props.run.recorded_at : d(moment, 'numericMoment')
})
const facts = computed(() => {
  const { revision, head, exit_code: code } = props.run
  return [
    recorded.value,
    t('workItem.checkRevision', { n: revision }),
    ...(head ? [head.slice(0, 12)] : []),
    ...(code === null ? [] : [t('workItem.checkExit', { n: code })]),
  ]
})
</script>

<template>
  <p class="check-run">
    <code>{{ run.command }}</code>
    <span
      v-for="fact in facts"
      :key="fact"
      >{{ fact }}</span
    >
  </p>
</template>

<style scoped>
.check-run {
  display: flex;
  flex-wrap: wrap;
  gap: 0 var(--space-3);
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}
</style>
