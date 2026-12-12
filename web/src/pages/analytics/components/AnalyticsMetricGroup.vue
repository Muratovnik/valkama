<script setup lang="ts">
/**
 * A group of analytics readings. Every item has a label, a primary value and optional detail,
 * which stays with its own value. The row aligns the readings below the longest label, and
 * the columns give way to a readable single column in a narrow panel. Each item exposes
 * data-part="metric-label", data-figure (the reading's key), and, within the definition,
 * data-part="metric-value" and data-part="metric-detail".
 */
defineProps<{
  figures: readonly {
    key: string
    name: string
    text: string
    detail?: string
  }[]
  surface?: boolean
}>()
</script>

<template>
  <dl class="metric-group">
    <div
      v-for="figure in figures"
      :key="figure.key"
      class="metric"
      :class="{ 'analytic-metric-surface': surface }"
    >
      <dt
        class="metric-label"
        data-part="metric-label"
      >
        {{ figure.name }}
      </dt>
      <dd
        class="metric-value"
        :data-figure="figure.key"
      >
        <span data-part="metric-value">
          {{ figure.text }}
        </span>
        <span
          v-if="figure.detail"
          class="metric-detail"
          data-part="metric-detail"
        >
          {{ figure.detail }}
        </span>
      </dd>
    </div>
  </dl>
</template>

<style scoped src="@/shared/ui/metricGroup.css"></style>

<style scoped>
.analytic-metric-surface {
  padding: var(--space-3);
  background: var(--color-surface);
  border-radius: var(--radius-card);
}
</style>
