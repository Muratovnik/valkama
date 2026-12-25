<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { workBrief } from '@/entities/work-item/utils/workBrief.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { useCopyNote } from '@/shared/lib/copyNote.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'
import VButton from '@/shared/ui/VButton.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{ item: WorkItem; target?: PlanningTarget }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const { clear, copy, failed, note } = useCopyNote()
const draft = ref('')
/** The words the draft holds nothing over: as they were composed, or as they were last copied. */
const kept = ref('')
const revision = ref(0)
function prepare() {
  draft.value = workBrief(props.item, location.origin, t, props.target)
  kept.value = draft.value
  revision.value = props.item.revision
  clear()
}
prepare()
async function copyDraft() {
  if (!draft.value.trim() || revision.value !== props.item.revision) return
  const text = draft.value
  await copy(text, t('workBrief.copied'), t('workBrief.refused'))
  if (!failed.value) kept.value = text
}
const edited = computed(() => draft.value !== kept.value)
const emptyDraft = computed(() => !draft.value.trim())
</script>

<template>
  <DialogFrame
    :open="true"
    :title="t('workBrief.title')"
    :close-label="t('drawer.close')"
    :unsaved="edited"
    @close="emit('close')"
  >
    <div class="work-brief">
      <slot name="destination" />
      <VTextInput
        v-model="draft"
        class="work-brief-field"
        :label="t('workBrief.preview')"
        :rows="5"
      />
      <p
        v-if="revision !== item.revision"
        role="status"
      >
        {{ t('workBrief.changed') }}
      </p>
      <VButton
        v-if="revision !== item.revision"
        @click="prepare"
        >{{ t('workBrief.refresh') }}</VButton
      >
      <VButton
        v-else
        :disabled="emptyDraft"
        @click="copyDraft"
        >{{ t('workBrief.copy') }}</VButton
      >
      <p
        v-if="note"
        role="status"
      >
        {{ note }}
      </p>
    </div>
  </DialogFrame>
</template>

<style scoped>
.work-brief {
  display: grid;
  gap: var(--space-2);
  justify-items: start;
}

.work-brief-field {
  width: 100%;
}
</style>
