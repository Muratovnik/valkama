<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { buildDigest, serverUiBuild } from '@/shared/api/runtimeBuild.ts'
import VButton from '@/shared/ui/VButton.vue'

const { t } = useI18n()
const loaded = ref('')
const available = ref('')
const confirming = ref(false)
const versions = computed(() => ({
  loaded: loaded.value.slice(0, 12),
  available: available.value.slice(0, 12),
}))
let interval: ReturnType<typeof setInterval> | undefined
let request: AbortController | null = null

async function check() {
  if (!loaded.value || request || document.visibilityState === 'hidden') return
  const controller = new AbortController()
  request = controller
  const timeout = setTimeout(() => controller.abort(), 8000)
  try {
    const build = await serverUiBuild(controller.signal)
    if (!controller.signal.aborted && build) {
      available.value = build === loaded.value ? '' : build
      if (!available.value) confirming.value = false
    }
  } catch {
    // A restart can leave the endpoint temporarily unreachable.
  } finally {
    clearTimeout(timeout)
    request = null
  }
}

onMounted(() => {
  loaded.value = buildDigest(
    document.querySelector<HTMLMetaElement>('meta[name="valkama-ui-build"]')?.content,
  )
  if (!loaded.value) return
  void check()
  window.addEventListener('focus', check)
  document.addEventListener('visibilitychange', check)
  interval = setInterval(check, 60_000)
})
onBeforeUnmount(() => {
  request?.abort()
  clearInterval(interval)
  window.removeEventListener('focus', check)
  document.removeEventListener('visibilitychange', check)
})

function reload() {
  if (confirming.value && available.value) window.location.reload()
}
</script>

<template>
  <div
    v-if="available"
    class="build-notice"
  >
    <p
      class="build-notice-text"
      role="status"
    >
      {{ t('buildNotice.available', versions) }}
    </p>
    <template v-if="confirming">
      <p class="build-notice-text">{{ t('buildNotice.drafts') }}</p>
      <VButton @click="confirming = false">{{ t('buildNotice.later') }}</VButton>
      <VButton @click="reload">{{ t('buildNotice.confirm') }}</VButton>
    </template>
    <VButton
      v-else
      @click="confirming = true"
      >{{ t('buildNotice.reload') }}</VButton
    >
  </div>
</template>

<style scoped>
.build-notice {
  display: flex;
  flex: none;
  flex-wrap: wrap;
  gap: var(--space-2);
  align-items: center;
  padding: var(--space-2) var(--space-4);
  color: var(--color-text);
  background: var(--color-surface);
}

.build-notice-text {
  margin: 0;
  overflow-wrap: anywhere;
}
</style>
