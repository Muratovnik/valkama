<script setup lang="ts">
defineProps<{ layout: 'card' | 'diagnostics' }>()
</script>

<template>
  <div
    class="wait-outline"
    aria-hidden="true"
    :data-outline="layout"
  >
    <span
      class="outline-title"
      data-part="wait-line"
    />
    <span
      class="outline-summary"
      data-part="wait-line"
    />
    <div
      v-for="group in 3"
      :key="group"
      class="outline-group"
    >
      <span
        class="outline-label"
        data-part="wait-line"
      />
      <span
        class="outline-value"
        data-part="wait-line"
      />
    </div>
  </div>
</template>

<style scoped>
.wait-outline {
  display: grid;
  grid-column: 1 / -1;
  gap: var(--space-4);
  width: 100%;
  padding-block: var(--space-4);
}

.outline-group {
  display: grid;
  gap: var(--space-3);
  padding-block: var(--space-2);
}

.outline-title,
.outline-summary,
.outline-label,
.outline-value {
  height: var(--space-3);
  background: var(--color-rule-strong);
  border-radius: var(--radius-card);
}

.outline-title {
  width: 70%;
  height: var(--space-6);
}

.outline-summary {
  width: 46%;
}

.outline-label {
  width: 32%;
}

.outline-value {
  width: 86%;
}

.wait-outline[data-outline='diagnostics'] {
  .outline-group {
    grid-template-columns: 2fr 1fr;
    align-items: center;
  }

  .outline-title {
    width: 42%;
  }

  .outline-label {
    width: 90%;
  }

  .outline-value {
    justify-self: end;
    width: 60%;
  }
}

@media (forced-colors: active) {
  .outline-title,
  .outline-summary,
  .outline-label,
  .outline-value {
    background: CanvasText;
    forced-color-adjust: none;
  }
}
</style>
