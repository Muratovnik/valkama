<script setup lang="ts">
/**
 * With noopener, even a successful open returns null. Only the new page showing
 * this revision can confirm the move, and only for the latest request.
 */
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useBroadcastChannel, useTimeoutFn } from '@vueuse/core'

import { DOCUMENT_WINDOW, documentPageHref } from '@/shared/api/documentPage.ts'
import type { DocumentPageAddress } from '@/shared/api/documentPage.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VButton from '@/shared/ui/VButton.vue'
import VIcon from '@/shared/ui/VIcon.vue'

const props = defineProps<{
  place: DocumentPageAddress
  revision: string
  suffix: () => string
}>()
const emit = defineEmits<{ opened: []; unconfirmed: [] }>()

const { t } = useI18n()
const label = computed(() => t('documentLinks.viewer.newWindow'))
const { data, isSupported } = useBroadcastChannel<string, never>({ name: DOCUMENT_WINDOW })
let expected = ''
const wait = useTimeoutFn(unconfirmed, 5000, { immediate: false })

function cancel() {
  expected = ''
  wait.stop()
}

function unconfirmed() {
  cancel()
  emit('unconfirmed')
}

watch([() => props.place, () => props.revision], cancel)
watch(data, (receipt) => {
  if (!expected || receipt !== expected) return
  cancel()
  emit('opened')
})

function open() {
  cancel()
  const href = documentPageHref({ ...props.place, suffix: props.suffix() })
  const url = new URL(href, location.href)
  if (isSupported.value) {
    const request = crypto.randomUUID()
    url.searchParams.set(DOCUMENT_WINDOW, request)
    expected = `${request}:${props.revision}`
  }
  try {
    window.open(`${url.pathname}${url.search}${url.hash}`, '_blank', 'noopener')
    if (expected) wait.start()
    else unconfirmed()
  } catch {
    unconfirmed()
  }
}
</script>

<template>
  <VButton
    v-tooltip.name="label"
    variant="ghost"
    :aria-label="label"
    icon
    @click="open"
  >
    <VIcon name="external-link" />
  </VButton>
</template>
