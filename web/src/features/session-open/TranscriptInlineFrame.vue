<script setup lang="ts">
defineProps<{ title: string }>()
defineOptions({ inheritAttrs: false })
</script>

<template>
  <section
    class="workspace-conversation"
    :aria-label="title"
  >
    <div class="conversation-tools reach-compact-row">
      <slot name="start" />
      <slot name="actions" />
    </div>
    <slot />
  </section>
</template>

<style scoped>
.workspace-conversation {
  display: grid;
  grid-template-rows: auto minmax(0, 1fr);
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  height: 100%;
  min-height: 0;
  container-type: inline-size;
}

.conversation-tools {
  --size-control-height-compact: var(--size-control-target);

  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  align-items: center;
  min-height: var(--size-control-target);
  padding-inline: var(--space-dialog-inset);
}
</style>

<style scoped src="@/shared/ui/reach.css"></style>
