<script setup lang="ts">
/**
 * An attached commit, opened from «Связи» or from its hash in the card's text (`useCommitPeek`).
 *
 * Full attachment identities open the file browser. A legacy abbreviated hash can only
 * be looked up through the Git summary; it cannot safely select a patch.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import InspectorCommitContent from '@/widgets/work-item-inspector/components/InspectorCommitContent.vue'
import { commitName, hasCommitFiles } from '@/widgets/work-item-inspector/utils/commitWords.ts'
import type { AttachedCommit } from '@/widgets/work-item-inspector/utils/commitWords.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import DialogFrame from '@/shared/ui/DialogFrame.vue'

const props = defineProps<{ commit: AttachedCommit; item?: WorkItem; space?: string }>()
const emit = defineEmits<{ close: [] }>()
const { t } = useI18n()
const browsable = computed(() => hasCommitFiles(props.commit, props.item))
const title = computed(() => (browsable.value && props.commit.subject) || t('reference.commit'))
const context = computed(() =>
  browsable.value
    ? props.commit.display_name || props.commit.repository || ''
    : commitName(props.commit),
)
</script>

<template>
  <DialogFrame
    :open="true"
    :reader="browsable"
    :title="title"
    :single-line-title="browsable"
    :context="context"
    :close-label="t('drawer.close')"
    @close="emit('close')"
  >
    <InspectorCommitContent
      :subject-in-head="browsable"
      :commit="commit"
      :item="item"
      :space="space"
    />
  </DialogFrame>
</template>
