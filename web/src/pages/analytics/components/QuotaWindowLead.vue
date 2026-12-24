<script setup lang="ts">
/**
 * What a window of the quota leads with: the share spent as its figure and its state after it in
 * the quiet ink; past its reset that it reset, and where nothing reads it now that, each in the
 * text's ink with no figure (`plain`). It stands over the window's bar, or in the window's heading
 * where the window is its account's only one (`QuotaWindow`).
 *
 * What a reader of the page selects it by: `data-lead`, `share`, `ended` or `uncollected`.
 */
import { Translation } from 'vue-i18n'

defineProps<{
  as: 'p' | 'span'
  /** The share and the state after it. */
  share: { share: string; state: string }
  /** What leads in place of the share, and why. */
  plain?: { kind: 'ended' | 'uncollected'; text: string } | null
}>()
</script>

<template>
  <component
    :is="as"
    v-if="plain"
    class="quota-window-lead quota-window-ended"
    :data-lead="plain.kind"
  >
    {{ plain.text }}
  </component>
  <Translation
    v-else
    class="quota-window-lead"
    keypath="analytics.quota.lead"
    scope="global"
    data-lead="share"
    :tag="as"
  >
    <template #share>
      <span class="quota-window-share">{{ share.share }}</span>
    </template>
    <template #state>{{ share.state }}</template>
  </Translation>
</template>

<style scoped>
/* The share as the window's figure, the state after it in the quiet ink, on one baseline. */
.quota-window-lead {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

/* Past its reset the window leads with that, in the text's ink, and no figure leads it. */
.quota-window-ended {
  color: var(--color-text);
}

.quota-window-share {
  color: var(--color-text);
  font: var(--font-heading);
}
</style>
