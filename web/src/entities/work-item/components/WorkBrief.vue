<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { workBrief } from '@/entities/work-item/utils/workBrief.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { useCopyNote } from '@/shared/lib/copyNote.ts'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'

const props = defineProps<{ item: WorkItem; target?: PlanningTarget }>()
const { t } = useI18n()
const { clear, copy, note } = useCopyNote()
const open = ref(false)
const draft = ref('')
const revision = ref(0)
function prepare() {
  draft.value = workBrief(props.item, location.origin, t, props.target)
  revision.value = props.item.revision
  clear()
}
watch(open, (shown) => {
  if (shown) prepare()
})
function copyDraft() {
  if (!draft.value.trim() || revision.value !== props.item.revision) return
  void copy(draft.value, t('workBrief.copied'), t('workBrief.refused'))
}
const emptyDraft = computed(() => !draft.value.trim())
</script>

<template>
  <VDisclosure v-model:open="open">
    <template #summary>{{ t('workBrief.title') }}</template>
    <div
      v-if="open"
      class="work-brief"
    >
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
  </VDisclosure>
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
