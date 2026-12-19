<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { eventWords, stateNamer } from '@/widgets/work-item-inspector/utils/eventWords.ts'
import type { ThreadMove } from '@/widgets/work-item-inspector/utils/threadRows.ts'

import { actorName, actorSession } from '@/shared/lib/actor.ts'
import { usePutOffDay } from '@/shared/lib/usePutOffDay.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'
import MetaLine from '@/shared/ui/MetaLine.vue'
import RichText from '@/shared/ui/RichText.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ move: ThreadMove }>()
const { t, d } = useI18n()
const day = usePutOffDay()
const nameState = stateNamer(undefined, useStateName())
const when = computed(() => d(new Date(props.move.at), 'activity'))
const detail = computed(() => eventWords(props.move, { comments: [], t, day, nameState }))
</script>

<template>
  <div class="comment-move">
    <strong>{{ t('activity.transitioned') }}</strong>
    <RichText
      :source="detail"
      inline
    />
    <VDisclosure>
      <template #summary>{{ t('requests.hub.origin', { id: move.eventId }) }}</template>
      <MetaLine
        :session="actorSession(move.author)"
        :when="when"
        >{{ actorName(move.author) }}</MetaLine
      >
      <p>{{ move.detail }}</p>
    </VDisclosure>
  </div>
</template>

<style scoped>
.comment-move {
  display: grid;
  gap: var(--space-1);
  overflow-wrap: anywhere;
}
</style>
