<script setup lang="ts">
/**
 * A change of state that a comment came with, under the comment: one quiet line that says where
 * the work went, and on request who moved it, why, and the way to the event in «History». The
 * comment is what is read here, so the line is in the quiet ink and the plain weight: in a
 * control's weight and with the event's number it stood out more than the words over it.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { stateNamer, transitionParts } from '@/widgets/work-item-inspector/utils/eventWords.ts'
import { useInspectorHistory } from '@/widgets/work-item-inspector/utils/inspectorHistory.ts'
import type { ThreadMove } from '@/widgets/work-item-inspector/utils/threadRows.ts'

import { isWebAuthor } from '@/shared/api/webAuthor.ts'
import { actorName, actorSession } from '@/shared/lib/actor.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import { usePutOffDay } from '@/shared/lib/usePutOffDay.ts'
import { useStateName } from '@/shared/lib/useStateName.ts'
import MetaLine from '@/shared/ui/MetaLine.vue'
import RichText from '@/shared/ui/RichText.vue'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'

const props = defineProps<{ move: ThreadMove }>()
const { t } = useI18n()
const moment = useMoment()
const day = usePutOffDay()
const history = useInspectorHistory()
const nameState = history?.name ?? stateNamer(undefined, useStateName())
const author = computed(() =>
  isWebAuthor(props.move.author) ? t('requests.you') : actorName(props.move.author),
)
const session = computed(() => actorSession(props.move.author))
/** The conversation the call was proved to come from, named as every surface names one. */
const identity = computed(() => {
  const { session_id, agent_id } = props.move.identity
  return session_id ? { session_id, ...(agent_id ? { agent_id } : {}) } : null
})
const show = () => history?.show(props.move.eventId)
const when = computed(() => moment(props.move.at))
const moveText = computed(() => transitionParts(props.move.detail, nameState, t, day))
</script>

<template>
  <div class="comment-move">
    <VDisclosure>
      <template #summary
        ><span class="comment-move-words">{{
          t('history.moved', { state: moveText.state })
        }}</span></template
      >
      <MetaLine
        :session="session"
        :identity="identity"
        :when="when"
        :who="author"
      />
      <RichText
        v-if="moveText.reason"
        :source="moveText.reason"
      />
      <VButton
        v-if="history"
        variant="text"
        size="inline"
        flush
        @click="show"
        >{{ t('history.showEvent') }}</VButton
      >
    </VDisclosure>
  </div>
</template>

<style scoped>
.comment-move {
  --font-disclosure: var(--font-line);

  display: grid;
  padding-block: var(--space-2);
  overflow-wrap: anywhere;
}

.comment-move-words {
  color: var(--color-text-tertiary);
}
</style>
