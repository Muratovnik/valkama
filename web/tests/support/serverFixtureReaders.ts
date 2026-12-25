/**
 * What reads each of the server's answers the web reads (`serverFixtures.test.ts`): the strict
 * validator of the call that reads it, and the answers only an agent reads.
 */
import { validateActivity } from '@/shared/api/activityApi.ts'
import { settingsSchema as alertSettingsSchema } from '@/shared/api/alertsApi.ts'
import {
  validateQuotaAnswer,
  validateQuotaWindowAnswer,
  validateUsageAnswer,
} from '@/shared/api/analyticsApi.ts'
import { validateContextAnswer } from '@/shared/api/analyticsContextApi.ts'
import { validateMcpActivity } from '@/shared/api/analyticsMcpApi.ts'
import { validatePausesAnswer } from '@/shared/api/analyticsPausesApi.ts'
import { validateTimelineAnswer } from '@/shared/api/analyticsTimelineApi.ts'
import { validateWaitsAnswer } from '@/shared/api/analyticsWaitsApi.ts'
import { validateCommitFiles, validateCommitPatch, validateResolvedRef } from '@/shared/api/api.ts'
import { collectingSchema } from '@/shared/api/backgroundApi.ts'
import { validateCommentWritten } from '@/shared/api/commentWriteModel.ts'
import { validateDecisionsPage } from '@/shared/api/decisionsApi.ts'
import {
  validateDocument,
  validateFound,
  validateRefusal,
  validateResolved,
} from '@/shared/api/documentApi.ts'
import { cancelListSchema, readCancelList } from '@/shared/api/inputRequestAction.ts'
import {
  validateInputRequestDetail,
  validateInputRequestList,
} from '@/shared/api/inputRequestModel.ts'
import { validateLiveFrame } from '@/shared/api/liveFrameModel.ts'
import { validateOpenPlaces, validateOpenPlan } from '@/shared/api/openPlanModel.ts'
import { validateOutcomes } from '@/shared/api/outcomesApi.ts'
import { validateParticipation, validateSpaceRecord } from '@/shared/api/participationApi.ts'
import { validateItemPlanFact, validatePlanFactComparison } from '@/shared/api/planFactApi.ts'
import { validateWorkItemChain } from '@/shared/api/planningChainApi.ts'
import { validateGlobalPlanningSearch } from '@/shared/api/planningGlobalSearchApi.ts'
import {
  validateMovedItem,
  validateReadModel,
  validateWorkItemRecord,
} from '@/shared/api/planningModel.ts'
import { readRefusal } from '@/shared/api/planningRefusal.ts'
import {
  validateItemUsageAnswer,
  validateSessionUsageAnswer,
} from '@/shared/api/planningUsageApi.ts'
import { validatePlatformContextPayload } from '@/shared/api/platformContextPayload.ts'
import { validateModulesPayload } from '@/shared/api/platformModuleContract.ts'
import {
  validatePlanningWorkItemBriefPayload,
  validatePlanningWorkItemPayload,
  validatePlatformPlanningPayload,
} from '@/shared/api/platformPlanningPayload.ts'
import { modelPricesSchema } from '@/shared/api/pricesApi.ts'
import { namesSchema, settingsSchema as quotaSettingsSchema } from '@/shared/api/quotaApi.ts'
import { validateSessionNames } from '@/shared/api/sessionNamesApi.ts'
import { validateOpenContainers, validateSpaceFrame } from '@/shared/api/spaceFrameApi.ts'
import { validateAttachedCommit } from '@/shared/api/unattachedCommitsApi.ts'
import { validateGoalVolumesAnswer, validateVolumesAnswer } from '@/shared/api/volumesApi.ts'

/** A refusal reader answers null for an envelope it cannot read; a fixture must not be one. */
const unread = (value: unknown): never => {
  throw new Error(`the web reads no refusal in ${JSON.stringify(value)}`)
}

/** Each fixture the web reads, with the validator of the call that reads it. */
export const FIXTURE_READERS: Record<string, (value: unknown) => unknown> = {
  'activity-course.json': validateActivity,
  'alerts-settings.json': (value) => alertSettingsSchema.parse(value),
  'analytics-mcp-activity.json': validateMcpActivity,
  'analytics-pauses.json': validatePausesAnswer,
  'analytics-quota.json': validateQuotaAnswer,
  'analytics-quota-window.json': validateQuotaWindowAnswer,
  'analytics-timeline.json': validateTimelineAnswer,
  'analytics-usage.json': validateUsageAnswer,
  'analytics-usage-item.json': validateUsageAnswer,
  'analytics-context-item.json': validateContextAnswer,
  'analytics-usage-seat.json': validateUsageAnswer,
  'analytics-usage-account.json': validateUsageAnswer,
  'analytics-waits.json': validateWaitsAnswer,
  'cancel-preview.json': (value) => cancelListSchema.parse(value),
  'cancel-preview-at-work.json': (value) => cancelListSchema.parse(value),
  'card.json': (value) => validatePlanningWorkItemPayload(value),
  // A space's board and its Volumes read over one period (`workFilterClosed.test.ts`).
  'closed-in-period.json': (value) => {
    const { board, volumes, volumes_labelled: labelled } = value as Record<string, unknown>
    return {
      board: validateReadModel(board),
      volumes: validateVolumesAnswer(volumes),
      volumes_labelled: validateVolumesAnswer(labelled),
    }
  },
  'card-brief.json': (value) => validatePlanningWorkItemBriefPayload(value),
  'card-in-goal-brief.json': (value) => validatePlanningWorkItemBriefPayload(value),
  'card-executors.json': (value) => validatePlanningWorkItemPayload(value),
  'card-goal.json': (value) => validatePlanningWorkItemPayload(value),
  'card-deferred.json': (value) => validatePlanningWorkItemPayload(value),
  'card-returned.json': (value) => validatePlanningWorkItemPayload(value),
  'card-option-actions.json': (value) => validatePlanningWorkItemPayload(value),
  'card-watched.json': (value) => validatePlanningWorkItemPayload(value),
  'card-answered.json': (value) => validatePlanningWorkItemPayload(value),
  'card-came-back.json': (value) => validatePlanningWorkItemPayload(value),
  'card-watched-outside.json': (value) => validatePlanningWorkItemPayload(value),
  'card-others-finished.json': (value) => validatePlanningWorkItemPayload(value),
  'card-scripts.json': (value) => validatePlanningWorkItemPayload(value),
  'card-watches-carried.json': (value) => validatePlanningWorkItemPayload(value),
  'card-deferred-when.json': (value) => validatePlanningWorkItemPayload(value),
  'card-circled.json': (value) => validatePlanningWorkItemPayload(value),
  'card-deferred-comments.json': (value) => validatePlanningWorkItemPayload(value),
  'card-returned-comments.json': (value) => validatePlanningWorkItemPayload(value),
  'card-converted.json': (value) => validatePlanningWorkItemPayload(value),
  'card-given-back.json': (value) => validatePlanningWorkItemPayload(value),
  'card-waiting.json': (value) => validatePlanningWorkItemPayload(value),
  'card-left-waiting.json': (value) => validatePlanningWorkItemPayload(value),
  'card-on-word.json': (value) => validatePlanningWorkItemPayload(value),
  'card-under-on-word.json': (value) => validatePlanningWorkItemPayload(value),
  'commit-context.json': validateResolvedRef,
  'commit-context-missing.json': validateResolvedRef,
  'commit-files.json': validateCommitFiles,
  'commit-patch.json': validateCommitPatch,
  'commit-attached.json': validateAttachedCommit,
  'created-from-text.json': (value) => validateWorkItemRecord(value),
  'decisions.json': validateDecisionsPage,
  'comment-reply.json': validateCommentWritten,
  'description-told.json': (value) => validateWorkItemRecord(value),
  'documents-read.json': validateDocument,
  'documents-refused.json': validateRefusal,
  'documents-resolve-unbound.json': validateResolved,
  'documents-resolve.json': validateResolved,
  'documents-search.json': validateFound,
  'goal-volumes.json': validateGoalVolumesAnswer,
  'live-frame.json': validateLiveFrame,
  'modules.json': (value) => validateModulesPayload(value),
  'open-places.json': validateOpenPlaces,
  'open-plan-copy.json': validateOpenPlan,
  'open-plan-file-desktop.json': validateOpenPlan,
  'open-plan-file.json': validateOpenPlan,
  'open-plan-folder.json': validateOpenPlan,
  'open-plan-no-session.json': validateOpenPlan,
  'open-plan-refused.json': validateOpenPlan,
  'open-plan-session-desktop.json': validateOpenPlan,
  'open-plan-silent-desktop.json': validateOpenPlan,
  'open-plan-silent.json': validateOpenPlan,
  'open-plan-session.json': validateOpenPlan,
  'outcomes.json': validateOutcomes,
  'participation-shared.json': validateParticipation,
  'participation-space.json': validateParticipation,
  'participation-written.json': validateParticipation,
  'plan-fact.json': validatePlanFactComparison,
  'plan-fact-closed-item.json': validateItemPlanFact,
  'plan-fact-item.json': validateItemPlanFact,
  'planning-chain-place.json': (value) => validateWorkItemChain(value),
  'planning-chain-tree.json': (value) => validateWorkItemChain(value),
  'planning-chain-work.json': (value) => validateWorkItemChain(value),
  'planning-portfolio.json': (value) => validatePlatformPlanningPayload(value),
  'planning-read-model.json': (value) => validateReadModel(value),
  'planning-read-model-work.json': (value) => validateReadModel(value),
  'planning-space.json': validateSpaceFrame,
  'planning-space-parents.json': validateOpenContainers,
  'planning-search.json': validateGlobalPlanningSearch,
  'planning-search-work.json': validateGlobalPlanningSearch,
  'platform-context.json': (value) => validatePlatformContextPayload(value),
  'prices.json': (value) => modelPricesSchema.parse(value),
  'quota-account-names.json': (value) => namesSchema.parse(value),
  'quota-collecting.json': (value) => collectingSchema.parse(value),
  'quota-settings.json': (value) => quotaSettingsSchema.parse(value),
  'refusal-apply-step.json': (value) => readRefusal(value) ?? unread(value),
  'refusal-cancel-list.json': (value) => readCancelList(value) ?? unread(value),
  'request-accepted-last.json': validateInputRequestDetail,
  'request-answered.json': validateInputRequestDetail,
  'request-option-actions.json': validateInputRequestDetail,
  'request-on-word.json': validateInputRequestDetail,
  'request-put-off-asked.json': validateInputRequestDetail,
  'request-put-off-when-asked.json': validateInputRequestDetail,
  'request-put-off-when-came.json': validateInputRequestDetail,
  'request-put-off-came.json': validateInputRequestDetail,
  'request-pending.json': validateInputRequestDetail,
  'request-proposed-goal.json': validateInputRequestDetail,
  'request-returned.json': validateInputRequestDetail,
  'request-session-gone.json': validateInputRequestDetail,
  'request-triage-group.json': validateInputRequestDetail,
  'request-under-on-word.json': validateInputRequestDetail,
  'requests-on-word.json': validateInputRequestList,
  'requests-triage-due.json': validateInputRequestList,
  'requests.json': validateInputRequestList,
  'session-context.json': validateResolvedRef,
  'session-context-ambiguous.json': validateResolvedRef,
  'session-context-missing.json': validateResolvedRef,
  'session-names.json': validateSessionNames,
  'space-settings.json': validateSpaceRecord,
  'transition-brought-back.json': (value) => validateMovedItem(value),
  'usage-item.json': validateItemUsageAnswer,
  'usage-session.json': validateSessionUsageAnswer,
  'volumes-everywhere.json': validateVolumesAnswer,
  'volumes-filtered.json': validateVolumesAnswer,
  'volumes-project.json': validateVolumesAnswer,
  'volumes-space.json': validateVolumesAnswer,
}
/** What only an agent reads: the MCP answers, which no web schema describes. */
export const AGENT_ONLY = new Set([
  // The server's closed lists, which `serverFixtures.test.ts` holds the web's to; the keys
  // of the texts it composes, which `composedText.test.ts` holds the web's schemas to.
  'open-vocabulary.json',
  'composed-texts.json',
  'doctor-vocabulary.json',
  'mcp-get-work-item.json',
  'mcp-get-work-item-thread.json',
])
