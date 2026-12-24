<script setup lang="ts">
/**
 * The conversations where the panel has no room for a list: a phone's top bar and the folded
 * rail. One button, with how many are at work now, opens the same list over the page; a row
 * pressed there closes it, and the cross, the scrim and Escape give focus back to the button.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import NavConversations from '@/widgets/app-nav/components/NavConversations.vue'
import type { NavShown, NavTarget } from '@/widgets/app-nav/composables/useNavSpaces.ts'
import { conversations, underWay } from '@/widgets/app-nav/utils/conversations.ts'

import type { PlatformRoute } from '@/shared/api/platformRoute.ts'
import type { TranscriptTarget } from '@/shared/api/sessionTranscriptApi.ts'
import { onTranscriptFollowed } from '@/shared/lib/sessionReading.ts'
import { useLiveWorkStore } from '@/shared/stores/liveWorkStore.ts'
import CountBadge from '@/shared/ui/CountBadge.vue'
import SidePanel from '@/shared/ui/SidePanel.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

defineProps<{
  activeSession: string | null
  shown: NavShown | null
  target: NavTarget
  /** The top bar, which has room for the word beside the sign. */
  words?: boolean
}>()
const emit = defineEmits<{
  'go': [route: PlatformRoute]
  'open-session': [target: TranscriptTarget, title: string, space: string]
}>()
const { t } = useI18n()
const store = useLiveWorkStore()
const open = ref(false)
const close = () => {
  open.value = false
}
onTranscriptFollowed(close)

const count = computed(() =>
  store.stale ? 0 : underWay(conversations(store.spaces, store.elsewhere, store.frame?.turns)),
)
const label = computed(() =>
  store.stale
    ? `${t('liveWork.chats')}, ${t('liveWork.stale')}`
    : t('liveWork.underWay', { count: count.value }),
)
function go(route: PlatformRoute) {
  close()
  emit('go', route)
}
function openSession(target: TranscriptTarget, title: string, space: string) {
  close()
  emit('open-session', target, title, space)
}
</script>

<template>
  <button
    v-tooltip.name="label"
    class="conversations-button"
    type="button"
    aria-haspopup="dialog"
    :class="{ words }"
    :aria-label="label"
    :aria-expanded="open"
    @click="open = true"
  >
    <VIcon
      name="conversations"
      :size="20"
    />
    <span
      v-if="words"
      class="conversations-word one-line"
      >{{ t('liveWork.chats') }}</span
    >
    <CountBadge
      v-if="count"
      class="conversations-count"
      placement="inline"
      :value="count"
    />
  </button>
  <SidePanel
    :open="open"
    :title="t('liveWork.chats')"
    :close-label="t('liveWork.close')"
    @close="close"
  >
    <NavConversations
      class="conversations-sheet"
      :active-session="activeSession"
      :shown="shown"
      :target="target"
      touch
      @go="go"
      @open-session="openSession"
    />
  </SidePanel>
</template>

<style scoped>
/* The sign alone at the folded rail's middle, its count riding the corner as the entries' do. */
.conversations-button {
  display: grid;
  place-items: center;
  width: 100%;
  min-width: 0;
  min-height: var(--size-control-height);
  padding: 0;
  border: 0;
  color: var(--color-text-on-dark-muted);
  font: var(--font-name);
  background: none;
  border-radius: var(--radius-control);
  cursor: pointer;

  & > * {
    grid-area: 1 / 1;
  }

  &:hover {
    color: var(--color-text-on-dark);
    background: var(--color-navigation-raised);
  }

  &.words {
    display: flex;
    gap: var(--space-1);
    align-items: center;
    width: auto;
    min-width: var(--size-control-target);
    min-height: var(--size-control-target);
    padding-inline: var(--space-1);
  }

  &:not(.words) .conversations-count {
    place-self: start end;
  }
}

.conversations-sheet {
  --space-nav-inset: var(--space-1);
  --size-nav-icon: 22px;
  --space-nav-gap: var(--space-2);
  --space-nav-lead: calc(var(--space-nav-inset) + var(--size-nav-icon) + var(--space-nav-gap));
}
</style>
