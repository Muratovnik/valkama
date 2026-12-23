<script setup lang="ts">
/** A subscriber or participant. Only a session the record identifies can open its journal. */
import { computed } from 'vue'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { actorSession, holderName, splitActor } from '@/shared/lib/actor.ts'
import { useSessionLabel } from '@/shared/lib/sessionReading.ts'
import { sessionFamilyOf } from '@/shared/lib/settings.ts'
import SessionCopy from '@/shared/ui/SessionCopy.vue'
import SessionStart from '@/shared/ui/SessionStart.vue'

type Person = NonNullable<WorkItem['participants'] | WorkItem['subscribers']>[number]
const props = defineProps<{ comma: boolean; person: Person }>()
const sessionLabel = useSessionLabel()

const identity = computed(() => {
  const { person } = props
  const { name, session } = splitActor(person.label)
  const client = sessionFamilyOf(person.client ?? '')
  if (!session || session !== person.session || name === person.label.trim() || client === 'other')
    return null
  return {
    session_id: session,
    client,
    ...('agent' in person && person.agent ? { agent_id: person.agent } : {}),
  }
})
// Keep the dot with the preceding word and the comma with the final one. The copy button stands
// after the comma: before it, its room read as a space in front of the comma.
const words = computed(() =>
  holderName(props.person.label, sessionLabel?.(actorSession(props.person.label)))
    .split(/ (?!·)/)
    .map((text, at, all) => ({
      before: at ? ' ' : '',
      text,
      identity: at === all.length - 1 ? identity.value : null,
      after: at === all.length - 1 && props.comma ? ',' : '',
    })),
)
</script>

<template>
  <span class="card-subscriber"
    ><template
      v-for="(word, at) in words"
      :key="at"
      >{{ word.before
      }}<span class="card-subscriber-word"
        ><SessionStart
          v-if="word.identity"
          :session="word.identity.session_id"
          :identity="word.identity"
          hide-copy /><template v-else>{{ word.text }}</template
        >{{ word.after
        }}<SessionCopy
          v-if="person.session && at === words.length - 1"
          :session="person.session" /></span></template
  ></span>
</template>

<style scoped>
.card-subscriber {
  flex: 0 1 auto;
  min-width: 0;
  color: var(--color-text);
  font: var(--font-detail);
}

/* A word moves to the next line whole; only one wider than the line breaks inside itself. */
.card-subscriber-word {
  display: inline-block;
  max-width: 100%;
  overflow-wrap: anywhere;
}
</style>
