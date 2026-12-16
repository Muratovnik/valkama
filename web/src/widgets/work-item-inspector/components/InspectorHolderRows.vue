<script setup lang="ts">
/**
 * Who is on an item, as the facts' rows: the holder's row with the card's one action, and the
 * row of the other sessions that follow it. They stand in the facts' block and share its
 * columns, each row drawing no box of its own (`InspectorFactRows.css`).
 *
 * The holder's words are bare, a way to the session where there is one: a plate of the same
 * weight as the chips above it made the row one more chip. The lease is a tooltip and, when
 * nobody is behind it any more, a warning dot: a detail of the holder, not a fact of its own.
 * The other sessions that follow the item are a row under it, each printed as its claim's
 * holder would be and kept whole on its line.
 *
 * A goal or a stage is held by nobody: its work is its tasks. Where the read says who works
 * on it, the row says «Участники: N» and names those sessions, each with the tasks it holds in
 * its hint. With nobody listed, the row points to assignments on the individual tasks.
 *
 * The action ends the holder's row where the drawer is wide and stands at full width under
 * everything else where it is not, within reach of a thumb. Its place is exposed: the host
 * shows the action again in the bar once this one has scrolled away.
 */
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import InspectorSessionName from '@/widgets/work-item-inspector/components/InspectorSessionName.vue'
import InspectorWriteActions from '@/widgets/work-item-inspector/components/InspectorWriteActions.vue'
import { isBlocked } from '@/widgets/work-item-inspector/utils/openBlockers.ts'

import ExecutorLink from '@/features/session-open/ExecutorLink.vue'

import FacetMarks from '@/entities/work-item/components/FacetMarks.vue'
import { holderRef } from '@/entities/work-item/utils/facets.ts'
import { WORK_ITEM_TREE } from '@/entities/work-item/utils/workTree.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { isWebAuthor } from '@/shared/api/webAuthor.ts'
import { actorName, actorSession, holderName, sessionStart } from '@/shared/lib/actor.ts'
import { useSessionLabel } from '@/shared/lib/sessionReading.ts'
import SemanticState from '@/shared/ui/SemanticState.vue'
import SessionCopy from '@/shared/ui/SessionCopy.vue'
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

const { t, d } = useI18n()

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
const holder = computed(() => holderRef(props.item))
const sessionLabel = useSessionLabel() ?? sessionStart
const visibleId = computed(() => sessionLabel(actorSession(holder.value)))
/** What the row calls its holder: who is on it, or on finished work who was. */
const holderLabel = computed(() => {
  if (!props.item.open) return t('workItem.previousOwner')
  return isBlocked(props.item) ? t('workItem.head.taskOwner') : t('workItem.head.holder')
})
/**
 * A name's hint says what the line does not: the whole session id where the line prints its
 * start, never the name again. The name itself is said only while the line cuts it.
 */
function nameHint(raw: string, ...more: string[]) {
  const session = actorSession(raw)
  const label = sessionLabel(session)
  const whole = session === label ? '' : session
  return { text: [whole, ...more].filter(Boolean).join('\n'), words: holderName(raw, label) }
}
/** The holder's hint: its whole session and the lease behind the claim. */
const holderHint = computed(() => nameHint(holder.value ?? '', leaseText.value))

/** The session behind the holder: its claim's, or on finished work its last claim's. */
const showActivity = computed(() => props.item.open && props.item.claim?.state === 'live')
const holderExecutor = computed(() =>
  props.item.open ? props.item.claim?.executor : props.item.last_claim_executor,
)
/** Keep the agent and its session legible as separate identifiers in the holder row. */
const holderCaption = computed(() => {
  const agent = holderExecutor.value?.agent
  const raw = holder.value
  return agent && actorName(raw).endsWith(` ${agent}`)
    ? raw.replace(` ${agent}`, ` ${sessionStart(agent)}`)
    : raw
})
const executorDetail = computed(() =>
  [holderCaption.value === holder.value ? '' : holder.value, leaseText.value]
    .filter(Boolean)
    .join('\n'),
)

/**
 * Who works on a goal or a stage, as the read of the one item gives it.
 */
const container = computed(() => WORK_ITEM_TREE.isContainer(props.item))
const working = computed(() => (container.value ? (props.item.participants ?? []) : []))
/** The row is the holder's on a task, and says how many work on a goal that has any. */
const rowFact = computed(() => (container.value ? 'participants' : 'holder'))
const rowLabel = computed(() => {
  if (!container.value) return holderLabel.value
  return working.value.length
    ? t('workItem.facts.participants', { count: working.value.length })
    : t('workItem.head.assignment')
})
/** A participant's hint: its whole session, then the tasks it holds where it holds any. */
function participantHint(participant: NonNullable<WorkItem['participants']>[number]) {
  const holds = participant.holds.length
    ? t('workItem.facts.holds', { references: participant.holds.join(', ') })
    : ''
  return nameHint(participant.label, holds)
}

/** The holder's row names its own session. */
const followers = computed(() =>
  (props.item.subscribers ?? []).filter(({ label }) => label !== holder.value),
)

function hasNext(index: number, names: readonly unknown[]) {
  return index < names.length - 1
}

function when(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.valueOf()) ? value : d(date, 'activity')
}

defineExpose({ actionCell })
</script>

<template>
  <div
    v-if="!container || item.open || working.length"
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
      <InspectorSessionName
        v-for="(participant, index) in working"
        :key="participant.label"
        v-tooltip.detail="participantHint(participant)"
        :person="participant"
        :comma="hasNext(index, working)"
        data-participant
      />
    </p>
    <p
      v-else-if="container"
      class="card-row-value card-container-work"
    >
      {{ t('workItem.head.containerWork') }}
    </p>
    <div
      v-else
      class="card-owner-tools"
    >
      <div class="card-row-value card-holder-value">
        <!-- A session's link says the holder in its own hint; a bare name carries it here. -->
        <ExecutorLink
          v-if="holderExecutor?.session"
          class="card-holder-link"
          :holder="holderCaption"
          :executor="holderExecutor"
          :activity="showActivity"
          :detail="executorDetail"
        />
        <span
          v-else-if="holder"
          v-tooltip.detail="holderHint"
          class="card-holder-name"
          >{{ holderHint.words }}</span
        >
        <FacetMarks
          v-else
          surface="card"
          :item="item"
          :facets="['holder']"
        />
        <SessionCopy
          v-if="!holderExecutor?.session && visibleId"
          :session="visibleId"
          visible-only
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
      <InspectorSessionName
        v-for="(follower, index) in followers"
        :key="follower.label"
        v-tooltip.detail="nameHint(follower.label)"
        :person="follower"
        :comma="hasNext(index, followers)"
      />
    </p>
  </div>
</template>

<style scoped src="./InspectorFactRows.css"></style>

<style scoped src="./InspectorHolderRows.css"></style>
