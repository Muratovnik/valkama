<script setup lang="ts">
/**
 * The drafts whose question is not in Valkama any more, over the list, which can hold no row for
 * them: a line that says so, the words of each, the only copy of them, and the press that deletes
 * it. Until then the section holds something unsent and asks before it is left.
 */
import { useI18n } from 'vue-i18n'

import CollapsibleText from '@/shared/ui/CollapsibleText.vue'
import VButton from '@/shared/ui/VButton.vue'

defineProps<{ drafts: readonly { key: string; text: string }[] }>()
const emit = defineEmits<{ drop: [key: string] }>()
const { t } = useI18n()
</script>

<template>
  <div class="lost-drafts">
    <section
      v-for="{ key, text } in drafts"
      :key="key"
      class="lost-draft"
      data-lost-draft
    >
      <p class="lost-draft-note">{{ t('requests.hub.lostDraft') }}</p>
      <CollapsibleText
        class="lost-draft-text"
        format="plain"
        :lines="3"
        :text="text"
      />
      <VButton
        class="lost-draft-drop"
        size="inline"
        @click="emit('drop', key)"
      >
        {{ t('requests.hub.dropDraft') }}
      </VButton>
    </section>
  </div>
</template>

<style scoped>
/* However much was written, half of the section stays the list's: the rest scrolls here. */
.lost-drafts {
  position: relative;
  display: grid;
  flex: none;
  gap: var(--space-3);
  max-block-size: 50%;
  overflow: hidden auto;
}

.lost-draft {
  display: grid;
  gap: var(--space-1);
  min-width: 0;
  max-inline-size: var(--size-reading-column);
}

.lost-draft-note {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
}

.lost-draft-text {
  font: var(--font-reading);
}

.lost-draft-drop {
  justify-self: start;
}
</style>
