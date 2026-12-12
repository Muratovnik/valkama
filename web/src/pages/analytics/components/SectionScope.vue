<script setup lang="ts">
/** Readers navigating directly to a section still hear its scope. The page header shows it once. */
import { useScopeWords } from '@/pages/analytics/composables/useScopeWords.ts'

const words = useScopeWords()
</script>

<template>
  <span
    v-if="words"
    class="visually-hidden"
    data-part="scope"
    >{{ words.short }}</span
  >
</template>
