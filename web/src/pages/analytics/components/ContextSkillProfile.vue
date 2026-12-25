<script setup lang="ts">
/** Read settings only while open. Changing project discards the previous snapshot and previews. */
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import SkillClientList from '@/pages/analytics/components/SkillClientList.vue'
import type { ContextRead } from '@/pages/analytics/composables/useContextRead.ts'
import { observedSkills } from '@/pages/analytics/utils/contextLines.ts'

import { fetchSkillProfile } from '@/shared/api/skillProfileApi.ts'
import InfoTip from '@/shared/ui/InfoTip.vue'
import VButton from '@/shared/ui/VButton.vue'
import VDisclosure from '@/shared/ui/VDisclosure.vue'
import VTextInput from '@/shared/ui/VTextInput.vue'
import WaitPlace from '@/shared/ui/wait/WaitPlace.vue'

const props = defineProps<{ anew: boolean; project: string; read: ContextRead }>()
const { t } = useI18n()
const say = (key: string) => t(`analytics.context.profile.${key}`)
const open = ref(false)
const query = ref('')
const refreshes = ref(0)
const profile = shallowRef<Awaited<ReturnType<typeof fetchSkillProfile>>>(null)
const status = ref<'failed' | 'loading' | 'missing' | 'ready' | 'refreshing' | 'stale'>('loading')
const firstRead = computed(() => status.value === 'loading')
const pending = computed(() => firstRead.value || status.value === 'refreshing')
const current = computed(() => status.value === 'ready' || status.value === 'refreshing')

const observed = computed(() => {
  const { read, anew } = props
  return anew || read.status !== 'ready' || read.failedAgain || read.refreshing
    ? null
    : observedSkills(read.usage)
})

watch([open, () => props.project, refreshes], async ([show, project], _, onCleanup) => {
  if (!show || !project) {
    profile.value = null
    return
  }
  const controller = new AbortController()
  onCleanup(() => controller.abort())
  if (profile.value?.project !== project) profile.value = null
  status.value = profile.value ? 'refreshing' : 'loading'
  try {
    const next = await fetchSkillProfile(project, controller.signal)
    if (controller.signal.aborted) return
    profile.value = next
    status.value = next ? 'ready' : 'missing'
  } catch {
    if (!controller.signal.aborted) status.value = profile.value ? 'stale' : 'failed'
  }
})
</script>

<template>
  <VDisclosure
    v-model:open="open"
    heading="h3"
  >
    <template #summary>{{ say('title') }}</template>
    <div
      v-if="open"
      class="profile"
    >
      <p
        v-if="!project"
        class="profile-note"
      >
        {{ say('choose') }}
      </p>
      <template v-else>
        <div class="profile-scope">
          <p class="profile-note">{{ t('analytics.context.profile.notes', { project }) }}</p>
          <InfoTip :label="say('help')">
            <ul class="profile-help">
              <li>{{ say('sources') }}</li>
              <li>{{ say('limits') }}</li>
              <li>{{ say('period') }}</li>
            </ul>
          </InfoTip>
        </div>
        <div class="profile-controls">
          <VTextInput
            v-if="profile"
            v-model="query"
            type="search"
            autocomplete="off"
            size="compact"
            class="profile-search"
            :label="say('search')"
            :spellcheck="false"
          />
          <VButton
            size="compact"
            :aria-busy="pending"
            @click="!pending && refreshes++"
            >{{ say('refresh') }}</VButton
          >
        </div>
        <WaitPlace
          form="rows"
          :waiting="firstRead"
          announced
        >
          <p
            v-if="!current"
            role="status"
            class="profile-note"
          >
            {{ say(status) }}
          </p>
          <SkillClientList
            v-for="client in profile?.clients"
            :key="client.client"
            :client="client"
            :query="query"
            :observed="observed"
            :current="current"
          />
        </WaitPlace>
      </template>
    </div>
  </VDisclosure>
</template>

<style scoped>
.profile,
.profile-help {
  display: grid;
  gap: var(--space-3);
  min-width: 0;
}

.profile-note,
.profile-help {
  margin: 0;
  color: var(--color-text-muted);
  font: var(--font-detail);
  overflow-wrap: anywhere;
}

.profile-help {
  padding-inline-start: var(--space-4);
}

.profile-scope,
.profile-controls {
  display: flex;
  gap: var(--space-2) var(--space-3);
  align-items: center;
}

.profile-scope {
  column-gap: var(--space-2);
}

.profile-controls {
  flex-wrap: wrap;
  align-items: flex-end;
}

.profile-search {
  flex: 1 1 14rem;
  min-width: 0;
  max-inline-size: 24rem;
}
</style>
