<script setup lang="ts">
/** The tasks and conversations opened last on this device (`useRecentStore`), the latest first. */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import HomeBlock from '@/pages/planning/home/HomeBlock.vue'
import HomeRow from '@/pages/planning/home/HomeRow.vue'

import { planningTargetRoute } from '@/shared/api/planningTarget.ts'
import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { useTranscriptOpening } from '@/shared/lib/sessionReading.ts'
import { spaceName, useSpaceNames } from '@/shared/lib/spaceNames.ts'
import { useRecentStore } from '@/shared/stores/recentStore.ts'

const emit = defineEmits<{ go: [route: PlatformRoute] }>()
const SHOWN = 5
const { t } = useI18n()
const spaces = useSpaceNames()
const { nameOf } = useSessionNames()
const reader = useTranscriptOpening()
const recent = useRecentStore()
const rows = computed(() =>
  recent.entries.slice(0, SHOWN).map((entry) => {
    const at = new Date(entry.at).toISOString()
    if (entry.kind === 'conversation') {
      const { client, session_id } = entry
      const title = nameOf(session_id) || entry.title || t('liveWork.unnamed')
      const target = { session_id, sessionTitle: title, ...(client ? { client } : {}) }
      return { key: session_id, at, facts: [t('home.conversation')], route: null, target, title }
    }
    const { data_scope_id, reference, space_key } = entry
    const space_ref = { data_scope_id, space_key }
    return {
      key: `${data_scope_id} ${reference}`,
      at,
      facts: [reference, spaceName(spaces.value, space_ref)],
      route: planningTargetRoute({ reference, space_ref, writable: true }),
      target: null,
      title: entry.title || reference,
    }
  }),
)
const state = computed(() => (rows.value.length ? 'ready' : 'empty'))
function open({ route, target }: (typeof rows.value)[number]) {
  if (route) emit('go', route)
  if (target) reader.open?.(target)
}
</script>

<template>
  <HomeBlock
    room="recent"
    :title="t('home.recent')"
    :state="state"
    :empty="t('home.recentEmpty')"
  >
    <div class="home-panel">
      <ul class="home-list">
        <li
          v-for="row in rows"
          :key="row.key"
        >
          <HomeRow
            :at="row.at"
            :facts="row.facts"
            :route="row.route"
            :title="row.title"
            @open="open(row)"
          />
        </li>
      </ul>
    </div>
  </HomeBlock>
</template>

<style scoped src="./home-list.css"></style>
