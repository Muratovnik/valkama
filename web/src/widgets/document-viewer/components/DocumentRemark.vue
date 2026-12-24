<script setup lang="ts">
/**
 * A remark on the document shown: from a passage selected in its text (`SelectionActions`), or
 * from the head's button, for the keyboard and for a whole section, on the selection if there is
 * one and else on the section being read. The text is `DocumentText`'s, marked `document`.
 */
import { computed, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { DocumentView } from '@/widgets/document-viewer/composables/useDocumentView.ts'

import TextRemarkDialog from '@/features/text-remark/TextRemarkDialog.vue'
import type { RemarkedPlace } from '@/features/text-remark/TextRemarkDialog.vue'

import { sectionAt } from '@/entities/project-document/planSection.ts'

import { fileAddress } from '@/shared/lib/mentionSuggest.ts'
import type { TaskPassage } from '@/shared/lib/taskFromText.ts'
import { placeLink, writePlace } from '@/shared/lib/textPlace.ts'
import type { TextPlace } from '@/shared/lib/textPlace.ts'
import SelectionActions from '@/shared/ui/SelectionActions.vue'
import type { SelectedText } from '@/shared/ui/SelectionActions.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  body: HTMLElement | null
  view: DocumentView
  /** The top block an element stands in, and the one being read with none named; -1 for none. */
  blockAt: (element: Element | null) => number
}>()
const emit = defineEmits<{ sent: [message: string] }>()
const { t } = useI18n()
const { parsed, place } = props.view
const remarked = shallowRef<RemarkedPlace | null>(null)
const label = computed(() => t('textPlace.remark'))
const action = () => label.value

/** What a remark, or a copied link `named` by the words selected, says of the place. */
function remarkOn(element: Element | null, text = '', words: TextPlace | null = null, named = '') {
  const file = place.value
  if (!file || !parsed.value) return null
  const { anchor, heading, plan } = sectionAt(parsed.value, props.blockAt(element))
  const suffix = `${anchor || words ? '#' : ''}${anchor}${words ? writePlace(words) : ''}`
  const link = placeLink(
    heading ? `${file.path} · ${heading}` : file.path,
    named,
    fileAddress(file.path) + suffix,
  )
  return {
    heading,
    link,
    path: file.path,
    plan,
    project: file.project,
    text,
  } satisfies RemarkedPlace
}
const linkTo = ({ place: words, start, text }: SelectedText) =>
  remarkOn(start, text, words, text)?.link ?? ''
function taskFrom({ place: words, start, text }: SelectedText): TaskPassage | null {
  const found = remarkOn(start, text, words)
  if (!found) return null
  const { link, path, plan, project } = found
  return { link, origin: { kind: 'document', path, plan, project }, text }
}
function open({ place: words, start, text }: SelectedText) {
  remarked.value = remarkOn(start, text, words)
}
function sent(reference: string) {
  remarked.value = null
  emit('sent', t('textPlace.form.sent', { reference }))
}
</script>

<template>
  <VButton
    v-tooltip.name="label"
    variant="ghost"
    :aria-label="label"
    icon
    @click="remarked = remarkOn(null)"
  >
    <VIcon name="message-square" />
  </VButton>
  <SelectionActions
    :action="action"
    :link="linkTo"
    :task="taskFrom"
    :within="body"
    @act="open"
  />
  <TextRemarkDialog
    :place="remarked"
    @close="remarked = null"
    @sent="sent"
  />
</template>
