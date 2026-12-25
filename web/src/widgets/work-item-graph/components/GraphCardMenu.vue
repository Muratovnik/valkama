<script setup lang="ts">
/**
 * What a person can do with a card or a goal from the graph itself (`useGraphMenu` opens it):
 * open it, see a chain it is in, link it with another task, keep it in the side panel, copy its
 * number or its link, and fold a goal's frame.
 *
 * It names the item first, since far out the card under the pointer is a block with a cut number.
 * An entry that does nothing here is left out rather than dimmed, and all of them stand in the
 * card too. State is not among them: a move can ask for a reason or a summary, which the card
 * has room for.
 */
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { LINK_VERBS } from '@/widgets/work-item-graph/composables/useGraphLinkPick.ts'
import type { LinkVerb } from '@/widgets/work-item-graph/composables/useGraphLinkPick.ts'
import type { ChainHolder } from '@/widgets/work-item-graph/utils/chainHolders.ts'

import { useOpenNotice } from '@/features/session-open/openNotice.ts'
import { useWorkPin } from '@/features/work-item-pin/useWorkPin.ts'

import FacetMarks from '@/entities/work-item/components/FacetMarks.vue'
import { useWorkItemCopy } from '@/entities/work-item/composables/useWorkItemCopy.ts'

import type { WorkItemBrief } from '@/shared/api/planningModel.ts'
import type { PlanningTarget } from '@/shared/api/planningTarget.ts'
import { standingOf } from '@/shared/lib/standing.ts'
import { useStandingName } from '@/shared/lib/useStateName.ts'
import type { MenuAction, MenuEntry, MenuPlace } from '@/shared/ui/menuEntries.ts'
import SemanticState from '@/shared/ui/SemanticState.vue'
import VMenu from '@/shared/ui/VMenu.vue'

const props = defineProps<{
  at: MenuPlace
  /** The chains it is in; none where this store's chains cannot be read. */
  chains: readonly ChainHolder[]
  item: WorkItemBrief
  /** The space its link is copied for. */
  target: PlanningTarget | null
  writable: boolean
  /** Of a goal's frame that folds: whether it is folded now. */
  folded?: boolean | null
}>()
const emit = defineEmits<{
  chain: [root: string]
  close: []
  fold: []
  link: [verb: LinkVerb]
  open: []
}>()
const { t } = useI18n()
const stateName = useStandingName()
const say = useOpenNotice()

const reference = computed(() => props.item.reference)
const copy = useWorkItemCopy(
  () => reference.value,
  () => props.target,
)
async function copied(write: () => Promise<void>) {
  await write()
  say(copy.note.value, copy.failed.value ? 'refused' : 'done')
}
const pin = useWorkPin(() => reference.value, say)

const chainEntries = computed(() =>
  props.chains.map(({ reference: root, title, why }): MenuAction => {
    const own = why === 'own'
    const words = {
      own: 'graph.menu.chainOwnWhy',
      parent: 'graph.menu.chainParentWhy',
      source: 'graph.menu.chainSourceWhy',
    }
    return {
      key: root,
      kind: 'action',
      label: own ? t('graph.menu.chainOwn', { reference: root }) : root,
      detail: t(words[why], { title }),
      select: () => emit('chain', root),
    }
  }),
)
const verbs = computed(() =>
  LINK_VERBS.map((verb): MenuAction => ({
    key: verb.key,
    kind: 'action',
    label: t(`graph.linkVerb.${verb.key}`),
    select: () => emit('link', verb),
  })),
)

const change = computed<MenuEntry[]>(() => [
  ...(props.writable
    ? ([
        {
          key: 'link',
          kind: 'submenu',
          apart: true,
          icon: 'link',
          label: t('graph.menu.link'),
          entries: verbs.value,
        },
      ] as const)
    : []),
  ...(pin.entry.value ? [pin.entry.value] : []),
  ...(typeof props.folded === 'boolean'
    ? ([
        {
          key: 'fold',
          kind: 'action',
          icon: props.folded ? 'disclosure-closed' : 'disclosure-open',
          label: t(props.folded ? 'graph.menu.unfold' : 'graph.menu.fold'),
          select: () => emit('fold'),
        },
      ] as const)
    : []),
])

const entries = computed<MenuEntry[]>(() => [
  {
    key: 'item',
    kind: 'note',
    label: reference.value,
    detail: props.item.title,
  },
  {
    key: 'open',
    kind: 'action',
    icon: 'card',
    label: t('graph.menu.open'),
    select: () => emit('open'),
  },
  ...(chainEntries.value.length
    ? ([
        {
          key: 'chains',
          kind: 'submenu',
          icon: 'chain',
          label: t('graph.menu.chains'),
          entries: chainEntries.value,
        },
      ] as const)
    : []),
  ...change.value,
  {
    key: 'copy-reference',
    kind: 'action',
    apart: true,
    icon: 'copy',
    label: t('graph.menu.copyReference', { reference: reference.value }),
    select: () => void copied(copy.copyReference),
  },
  {
    key: 'copy-link',
    kind: 'action',
    icon: 'external-link',
    label: t('graph.menu.copyLink'),
    select: () => void copied(copy.copyLink),
  },
])
</script>

<template>
  <VMenu
    :at="at"
    :entries="entries"
    :label="t('graph.menu.of', { reference })"
    :open="true"
    @close="emit('close')"
  >
    <!-- As the card's own head says it: the kind, the number, the state. -->
    <template #note>
      <span class="graph-menu-head">
        <FacetMarks
          surface="graph"
          :item="item"
          :facets="['kind']"
        >
          <span>{{ reference }}</span>
        </FacetMarks>
        <SemanticState
          dimension="work-item-state"
          :state="standingOf(item)"
          :label="stateName(item)"
        />
      </span>
    </template>
  </VMenu>
</template>

<style scoped>
.graph-menu-head {
  display: flex;
  gap: var(--space-2);
  align-items: center;
}
</style>
