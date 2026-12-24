<script setup lang="ts">
/**
 * A card's own controls in its bar, before Close: Back, where this card was opened from
 * another, and «…», where the item is read and in the primary store: what else can be done to it,
 * pin it, take it over or change what it is part of (`InspectorMenu`).
 */
import InspectorBack from '@/widgets/work-item-inspector/components/InspectorBack.vue'
import InspectorMenu from '@/widgets/work-item-inspector/components/InspectorMenu.vue'

import type { MenuEntry } from '@/shared/ui/menuEntries.ts'

defineProps<{
  /** There is a card to go back to. */
  back: boolean
  /** The item is read and in the primary store, whose items a person can pin. */
  menu: boolean
  reference: string
  takeover: MenuEntry | null
  /** The item is being read: «…» keeps its place, with nothing to choose yet. */
  waiting: boolean
  brief?: boolean
}>()
const emit = defineEmits<{ back: []; brief: [] }>()
</script>

<template>
  <InspectorBack
    v-if="back"
    @back="emit('back')"
  />
  <InspectorMenu
    v-if="menu || brief || waiting"
    :brief="brief"
    :waiting="waiting"
    :read-only="!menu"
    :reference="reference"
    :takeover="takeover"
    @brief="emit('brief')"
  />
</template>
