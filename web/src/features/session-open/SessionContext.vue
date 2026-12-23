<script setup lang="ts">
/**
 * A session a text or an address named, as the server knows it: which client, in what
 * state, in which folder, a way to link it to an item when it has none, and the same
 * button that opens a session everywhere else. Every line is the dictionary's: the
 * server's `detail` is English for its own log, and an error's text is not for the page.
 */
import { computed, ref, watch } from 'vue'
import type { Component } from 'vue'
import { useI18n } from 'vue-i18n'

import OpenAction from '@/features/session-open/OpenAction.vue'
import { sessionTarget } from '@/features/session-open/sessionTarget.ts'
import TranscriptPanel from '@/features/session-open/TranscriptPanel.vue'

import { attachSession } from '@/shared/api/executionApi.ts'
import { WORK_ITEM_REFERENCE } from '@/shared/api/planningModel.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { sessionFamilyOf } from '@/shared/lib/settings.ts'
import type { ResolvedRef } from '@/shared/types/reference.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import SessionCopy from '@/shared/ui/SessionCopy.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{
  context: ResolvedRef
  actor?: TranscriptTarget | null
  canFollow?: boolean
  detailsOnly?: boolean
  reader?: Component
  transcriptAllowed?: boolean
}>()
const emit = defineEmits<{ close: []; follow: [target: TranscriptTarget] }>()
const { t } = useI18n()
const failure = ref('')
const busy = ref(false)
const reference = ref('')
const canonicalReference = computed(() => reference.value.trim().toUpperCase())
const attachable = computed(() => WORK_ITEM_REFERENCE.test(canonicalReference.value) && !busy.value)

const details = ref(false)
const target = computed<TranscriptTarget | null>(() => {
  const { context, actor } = props
  return props.transcriptAllowed ? sessionTarget(context, actor) : null
})
watch(
  () => props.context,
  () => {
    details.value = false
    reference.value = ''
    failure.value = ''
  },
)

const transcriptKey = computed(() => JSON.stringify(target.value))
const contextTitle = computed(() => t(target.value ? 'transcript.details' : 'reference.session'))

function closeDetails() {
  if (target.value && !props.detailsOnly) details.value = false
  else emit('close')
}

const STATE_WORDS = new Set(['active', 'ended', 'failed'])

/** The session as the record has it, or why no one session answers to this id. */
const description = computed(() => {
  const { client, cwd, resolved, session, status = '' } = props.context
  if (!resolved) {
    if (status !== 'ambiguous') return t('open.context.missing')
    return t(session ? 'open.context.spaces' : 'open.context.several')
  }
  const state = STATE_WORDS.has(status) ? t(`open.context.${status}`) : ''
  return [client, state, cwd || t('open.context.noFolder')].filter(Boolean).join(' · ')
})

async function attach() {
  if (!attachable.value) return
  busy.value = true
  failure.value = ''
  try {
    await attachSession(canonicalReference.value, props.context.session ?? props.context.value)
    emit('close')
  } catch (error) {
    failure.value = t('open.context.attachFailed')
    console.error(error)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <component
    :is="reader ?? TranscriptPanel"
    v-if="target && !detailsOnly"
    :key="transcriptKey"
    :target="target"
    :active="!details"
    @close="emit('close')"
  >
    <template #actions>
      <VButton
        v-if="canFollow"
        v-tooltip.name="t('transcript.openTab')"
        size="compact"
        variant="text"
        :aria-label="t('transcript.openTab')"
        icon
        @click="emit('follow', target)"
        ><VIcon
          name="external-link"
          :size="16"
      /></VButton>
      <VButton
        v-tooltip.name="t('transcript.details')"
        variant="text"
        size="compact"
        :aria-label="t('transcript.details')"
        icon
        @click="details = true"
      >
        <VIcon
          name="info"
          :size="16"
        />
      </VButton>
    </template>
  </component>
  <DialogFrame
    v-if="!target || details || detailsOnly"
    :open="true"
    :title="contextTitle"
    :context="context.value"
    :close-label="t('drawer.close')"
    :busy="busy"
    :error="failure"
    @close="closeDetails"
    @submit="attach"
  >
    <div class="session-context">
      <p class="session-context-line">{{ description }}</p>
      <div
        v-if="context.resolved && !context.work_item"
        class="session-context-attach"
      >
        <VTextInput
          v-model="reference"
          :label="t('workItem.linkOther')"
          :maxlength="20"
        />
        <VButton
          type="submit"
          :disabled="!attachable"
          >{{ t('platform.actions.relation.attach') }}</VButton
        >
      </div>
    </div>
    <template
      v-if="context.resolved"
      #actions
    >
      <VButton
        v-if="target && canFollow && !detailsOnly"
        size="compact"
        variant="text"
        :disabled="busy || Boolean(reference)"
        @click="emit('follow', target)"
        >{{ t('transcript.openTab') }}</VButton
      >
      <SessionCopy
        v-if="context.session"
        :session="context.session"
      />
      <OpenAction
        v-if="!target"
        size="compact"
        variant="ghost"
        :transcript="false"
        :session="context.session ?? context.value"
        :family="context.client_family ?? sessionFamilyOf(context.client ?? '')"
        :action="t('session.open')"
      />
    </template>
  </DialogFrame>
</template>

<style scoped>
.session-context {
  display: grid;
  gap: var(--space-heading-content);
}

.session-context-line {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

/* A button beside a field lines up with its control, not with its label. */
.session-context-attach {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: var(--space-2);
  align-items: end;
}
</style>
