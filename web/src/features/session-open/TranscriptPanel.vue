<script setup lang="ts">
import { computed, nextTick, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import TranscriptConversation from '@/features/session-open/TranscriptConversation.vue'

import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { moveFocus } from '@/shared/lib/moveFocus.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import VButton from '@/shared/ui/VButton.vue'
const props = defineProps<{ target: TranscriptTarget }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const trail = shallowRef([props.target])
const activePage = (index: number) => index === trail.value.length - 1
const selected = computed(() => trail.value.at(-1) ?? props.target)
const context = computed(() =>
  [selected.value.client, selected.value.session_id, selected.value.agent_id]
    .filter(Boolean)
    .join(' · '),
)
const panel = useTemplateRef<HTMLElement>('panel')
const triggers: (HTMLElement | null)[] = []
function same(a: TranscriptTarget, b: TranscriptTarget) {
  return (
    a.session_id === b.session_id &&
    a.agent_id === b.agent_id &&
    a.via === b.via &&
    (!a.client || !b.client || a.client === b.client)
  )
}
async function go(target: TranscriptTarget, trigger: HTMLElement) {
  const prior = trail.value.findIndex((row) => same(target, row))
  if (prior >= 0) {
    await back(prior)
    return
  }
  triggers.push(trigger)
  trail.value = [...trail.value, target]
  await nextTick()
  moveFocus(
    panel.value?.querySelector<HTMLElement>('[data-transcript-active="true"] [role="region"]'),
  )
}
async function back(index: number) {
  const trigger = triggers[index]
  trail.value = trail.value.slice(0, index + 1)
  triggers.splice(index)
  await nextTick()
  if (trigger?.isConnected) moveFocus(trigger, { preventScroll: true })
}
</script>
<template>
  <DialogFrame
    :open="true"
    :title="t('transcript.title')"
    :context="context"
    :close-label="t('drawer.close')"
    @close="emit('close')"
  >
    <div
      ref="panel"
      class="transcript-pages"
    >
      <TranscriptConversation
        v-for="(at, index) in trail"
        v-show="activePage(index)"
        :key="index"
        :data-transcript-active="activePage(index)"
        :target="at"
        :active="activePage(index)"
        @child="go"
      />
    </div>
    <template
      v-if="trail.length > 1"
      #footer
    >
      <VButton
        variant="text"
        size="compact"
        @click="back(trail.length - 2)"
        >{{ t('transcript.parent') }}</VButton
      >
    </template>
  </DialogFrame>
</template>
<style scoped>
.transcript-pages {
  display: grid;
  min-width: 0;
  height: min(60dvh, 42rem);
  min-height: 0;
}
</style>
