<script setup lang="ts">
/**
 * Whose values the scoped settings under it are: those every space shares, or those of the space
 * chosen at the top of the section, and how a row with a value of its own is told there.
 *
 * It offers no choice of its own. A second one beside the choice at the top, «Shared values |
 * Space MAIN», was that same choice again under another name.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

const props = defineProps<{
  /** The name of the space chosen at the top; null for all spaces. */
  space: string | null
}>()

const { t } = useI18n()

const words = computed(() =>
  props.space === null
    ? t('settings.scoped.scope.pickSpace')
    : t('settings.scoped.scope.inSpace', { space: props.space }),
)
</script>

<template>
  <p
    class="settings-scope-note"
    data-part="scope-note"
  >
    {{ words }}
  </p>
</template>

<style scoped>
.settings-scope-note {
  padding: var(--space-3) var(--space-4) 0;
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}
</style>
