<script setup lang="ts">
/**
 * Who is on an item, as the facts' rows: the holder's row with the card's one action, and the
 * row of the other sessions that follow it. They stand in the facts' block and share its
 * columns, each row drawing no box of its own (`InspectorFactRows.css`).
 *
 * The holder is its conversation, named and opened as everywhere (`SessionLink`), with the sign of
 * what it does now. The lease is a warning dot when nobody is behind it any more, and words for a
 * screen reader: a detail of the holder, not a fact of its own. The other sessions that follow
 * the item are a row under it.
 *
 * A goal or a stage is held by nobody: its work is its tasks. Where the read says who works
 * on it, the row says «Участники: N» and names those sessions, each with the tasks it holds.
 * Empty containers omit this row.
 *
 * The action follows the holder directly. Its place is exposed so the host can
 * show the action again in the bar once this one has scrolled away.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import InspectorWriteActions from '@/widgets/work-item-inspector/components/InspectorWriteActions.vue'
import { canClaim, isBlocked } from '@/widgets/work-item-inspector/utils/openBlockers.ts'

import FacetMarks from '@/entities/work-item/components/FacetMarks.vue'
import { holderRef } from '@/entities/work-item/utils/facets.ts'
import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { isWebAuthor } from '@/shared/api/webAuthor.ts'
import { actorName } from '@/shared/lib/actor.ts'
import { useSessionNames } from '@/shared/lib/sessionNames.ts'
import { sessionFamilyOf } from '@/shared/lib/settings.ts'
import { useMoment } from '@/shared/lib/useMoment.ts'
import RichText from '@/shared/ui/RichText.vue'
import SemanticState from '@/shared/ui/SemanticState.vue'
import SessionLink from '@/shared/ui/SessionLink.vue'
import { vTooltip } from '@/shared/ui/tooltipAnchors.ts'

const props = defineProps<{
  actionPinned: boolean
  busy: boolean
  item: WorkItem
  writable: boolean
}>()

const emit = defineEmits<{
  claim: []
  release: []
}>()

const { t } = useI18n()
const { signature } = useSessionNames()

/** The action's place on the card, which the bar takes over from once it has scrolled away. */
const actionCell = ref<HTMLElement | null>(null)

/**
 * Whether anyone is still behind another holder's claim, and until when.
 * Not on a finished item, whose holder is history, nor on this client's own
 * claim, which no session ever stands behind.
 */
const lease = computed(() => {
  const claim = props.item.claim
  return !props.item.open || !claim || isWebAuthor(claim.holder) ? null : claim
})
const leaseText = computed(() => {
  const claim = lease.value
  if (!claim) return ''
  let detail = t('workItem.lease.unconfirmedDetail')
  // A live lease with no date is one an open question to the owner holds: it names none.
  if (claim.state === 'live')
    detail = claim.expires_at
      ? t('workItem.lease.liveDetail', { date: when(claim.expires_at) })
      : ''
  else if (claim.state === 'stale') detail = t('workItem.lease.staleDetail')
  const state = t(`workItem.lease.${claim.state}`)
  const said = `${t('workItem.lease.label')}: ${state}`
  return detail ? `${said} — ${detail}` : said
})
const claimMenu = computed(() => props.writable && canClaim(props.item))
const holder = computed(() => holderRef(props.item))
/** What a holder nothing is known of signed with; the reader's own hold is theirs, «You». */
const holderWords = computed(() => signature('', '', actorName(holder.value ?? '')))
/** The session behind the holder: its claim's, or on finished work its last claim's. */
const showActivity = computed(() => props.item.open && props.item.claim?.state === 'live')
const holderExecutor = computed(() =>
  props.item.open ? props.item.claim?.executor : props.item.last_claim_executor,
)
/**
 * Who works on a goal or a stage, as the read of the one item gives it.
 */
const container = computed(() => WORK_ITEM_TREE.isContainer(props.item))
const working = computed(() => (container.value ? (props.item.participants ?? []) : []))
/** The row is the holder's on a task, and says how many work on a goal that has any. */
const rowFact = computed(() => (container.value ? 'participants' : 'holder'))
const rowLabel = computed(() => {
  return container.value
    ? t('workItem.facts.participants', { count: working.value.length })
    : t('workItem.head.holder')
})
type Person = NonNullable<WorkItem['participants'] | WorkItem['subscribers']>[number]
/** Who a row of names holds: the conversation the record proved, or the words it was signed with. */
const personOf = (person: Person) => ({
  session: person.session,
  agent: 'agent' in person ? person.agent : undefined,
  client: sessionFamilyOf(person.client ?? ''),
  fallback: actorName(person.label),
})

/** The holder's row names its own session. */
const followers = computed(() =>
  (props.item.subscribers ?? []).filter(({ label }) => label !== holder.value),
)

/** The tasks a session holds, whose numbers are links as in any text. */
const heldBy = ({ holds }: { holds?: readonly string[] }) =>
  holds?.length ? ` (${holds.join(', ')})` : ''
/** A comma before the next name. */
const afterName = (index: number, names: readonly unknown[]) =>
  index < names.length - 1 ? ',' : ''

const when = useMoment()

defineExpose({ actionCell })
</script>

<template>
  <div
    v-if="!container || working.length"
    class="card-row card-holder"
    :class="{ 'card-group-start': !isBlocked(item) }"
    :data-fact="rowFact"
  >
    <span class="card-row-label card-holder-label">{{ rowLabel }}</span>
    <p
      v-if="working.length"
      class="card-row-value card-holder-value card-working card-subscriber-list"
      data-hint-walk
    >
      <span
        v-for="(participant, index) in working"
        :key="participant.label"
        class="card-subscriber"
        data-participant
        ><SessionLink
          v-bind="personOf(participant)"
          live
        /><RichText
          v-if="heldBy(participant)"
          :source="heldBy(participant)"
          inline
        />{{ afterName(index, working) }}</span
      >
    </p>
    <div
      v-else
      class="card-owner-tools"
    >
      <div
        v-if="!claimMenu"
        class="card-row-value card-holder-value"
      >
        <SessionLink
          v-if="holderExecutor?.session"
          class="card-holder-name"
          :session="holderExecutor.session"
          :agent="holderExecutor.agent"
          :client="holderExecutor.family"
          :fallback="holderWords"
          :live="showActivity"
        />
        <span
          v-else-if="holder"
          v-tooltip.detail="leaseText"
          class="card-holder-name"
          >{{ holderWords }}</span
        >
        <FacetMarks
          v-else
          surface="card"
          :item="item"
          :facets="['holder']"
        />
        <SemanticState
          v-if="lease?.state === 'stale'"
          class="card-holder-stale"
          dimension="claim-lease"
          state="stale"
          variant="dot"
          :label="t('workItem.lease.mark')"
        />
        <span
          v-if="leaseText"
          class="visually-hidden"
          >{{ leaseText }}</span
        >
      </div>
      <div
        v-if="writable"
        ref="actionCell"
        class="card-action"
        :class="{ 'card-row-value': claimMenu, 'card-holder-value': claimMenu }"
      >
        <InspectorWriteActions
          :inactive="actionPinned"
          :item="item"
          :busy="busy"
          @claim="emit('claim')"
          @release="emit('release')"
        />
      </div>
    </div>
  </div>
  <div
    v-if="followers.length"
    class="card-row card-subscribers"
    data-fact="subscribers"
  >
    <span class="card-row-label">{{ t('workItem.head.subscribers') }}</span>
    <p
      class="card-row-value card-subscriber-list"
      data-hint-walk
    >
      <span
        v-for="(follower, index) in followers"
        :key="follower.label"
        class="card-subscriber"
        ><SessionLink v-bind="personOf(follower)" />{{ afterName(index, followers) }}</span
      >
    </p>
  </div>
</template>

<style scoped src="./InspectorFactRows.css"></style>

<style scoped src="./InspectorHolderRows.css"></style>
