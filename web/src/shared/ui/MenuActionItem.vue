<script setup lang="ts">
/** One action of a menu (`VMenu`) or of its submenu: its sign, its words and why it is there. */
import { DropdownMenuItem } from 'reka-ui'

import type { MenuAction } from '@/shared/ui/menuEntries.ts'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'
import VIcon from '@/shared/ui/VIcon.vue'

defineProps<{ entry: MenuAction }>()
const emit = defineEmits<{ select: [] }>()
</script>

<template>
  <DropdownMenuItem
    class="menu-item"
    :disabled="entry.disabled"
    :text-value="entry.label"
    @select="emit('select')"
  >
    <VIcon
      v-if="entry.icon"
      class="menu-item-icon"
      :name="entry.icon"
      :size="16"
    />
    <span
      v-if="entry.oneLine"
      v-tooltip.clipped="entry.label"
      class="menu-item-label one-line"
      >{{ entry.label }}</span
    >
    <span
      v-else
      class="menu-item-label"
      >{{ entry.label
      }}<span
        v-if="entry.detail"
        class="menu-item-detail"
        >{{ entry.detail }}</span
      ></span
    >
  </DropdownMenuItem>
</template>

<style scoped src="./menuItem.css"></style>
<style scoped src="./highlightedRow.css"></style>
