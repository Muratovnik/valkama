/**
 * What the schemas of `src/shared/api` declare and no kept answer of the server carries yet
 * (`serverKeys.test.ts`): by file and declaration, the keys, or `*` for a shape no answer reached.
 *
 * A debt, so it only shrinks: a key an answer has come to carry comes off, or the test fails. A
 * new key gets an answer that carries it, from a scenario of `tests/test_web_contract_fixtures.py`,
 * rather than a line here; a line is for what no scenario can send the same way twice, such as a
 * report on the machine it runs on.
 */
export const UNREAD_KEYS: Record<string, Record<string, readonly string[]>> = {
  'alertsApi.ts': {
    checkSchema: ['*'],
    statusSchema: ['*'],
    trialSchema: ['*'],
  },
  'analyticsApi.ts': {
    combinedProjectSchema: ['*'],
    earlierWindowSchema: ['*'],
    groupValueSchema: ['combinations', 'family', 'name', 'opened_host', 'opened_in'],
    quotaAccountSchema: ['*', 'current_login', 'email'],
    shareWindowSchema: ['earlier'],
    usageSchema: ['*', 'background'],
  },
  'analyticsContextApi.ts': {
    contextUsageSchema: ['*'],
    listingSchema: ['*'],
    windowSchema: ['*'],
  },
  'analyticsMcpApi.ts': {
    report: ['*'],
  },
  'analyticsPausesApi.ts': {
    readingSchema: ['*'],
    rowSchema: ['*'],
  },
  'analyticsTimelineApi.ts': {
    call: ['*'],
    holder: ['*'],
    segment: ['*'],
    strip: ['*'],
    timeline: ['*'],
    track: ['*'],
  },
  'analyticsWaitsApi.ts': {
    example: ['*'],
    group: ['*'],
  },
  // The desktop app's own switches: its bridge answers with them, never the server.
  'backgroundApi.ts': {
    iconSchema: ['*'],
  },
  'composedTextModel.ts': {
    listed: ['*'],
    message: [
      'answer',
      'at',
      'cancelled',
      'changes',
      'closed',
      'comments',
      'condition',
      'goal',
      'hidden',
      'item',
      'kind',
      'labels',
      'moved_out',
      'objections',
      'point',
      'quota',
      'reason',
      'refusal',
      'removed',
      'rewritten',
      'sessions_asked',
      'state',
      'status',
      'steps',
      'summary',
      'unanswered',
      'until',
    ],
    promptMessageSchema: ['*'],
    whatMessageSchema: ['*'],
  },
  'confirmationModel.ts': {
    closedChildSchema: ['*'],
    confirmationSchema: ['*'],
  },
  'descriptionVersions.ts': {
    entry: ['*'],
    response: ['*'],
  },
  'doctorApi.ts': {
    checkSchema: ['*'],
    factSchema: ['*'],
    levelSchema: ['*'],
    presentationSchema: ['*'],
    reportSchema: ['*'],
  },
  'documentApi.ts': {
    resolvedPathSchema: ['*'],
  },
  'executionModel.ts': {
    attachedSchema: ['*'],
    baseArtifactSchema: ['*'],
    capabilitiesSchema: ['*'],
    dispositionSchema: ['*'],
    driverSchema: ['*'],
    executionSchema: ['*'],
    executionSessionSchema: ['*'],
    finalArtifactSchema: ['*'],
    resultSchema: ['*'],
  },
  'imageApi.ts': {
    keptSchema: ['*'],
  },
  'inputRequestAction.ts': {
    actionSchema: ['*', 'consent'],
    proposedSchema: ['*', 'removed', 'rewritten', 'state', 'summary'],
  },
  'inputRequestModel.ts': {
    carriedOutSchema: ['*'],
    executorQuestionPageSchema: ['*'],
    fieldSchema: ['group', 'recommended', 'why'],
    requestSchema: ['answer_session', 'carried_out', 'delivery', 'warnings'],
    waitingSessionSchema: ['*'],
  },
  'liveFrameModel.ts': {
    liveRowSchema: ['wait_reason'],
    liveSessionSchema: ['wait_reason'],
    sessionTurnSchema: ['*', 'wait_reason'],
  },
  'liveWorkModel.ts': {
    liveWorkSchema: ['*', 'asked_at', 'wait_reason'],
  },
  'memoryApi.ts': {
    linkSchema: ['*'],
    linksSchema: ['*'],
    providerSchema: ['*'],
    providersSchema: ['*'],
    reasonSchema: ['*'],
    recordFailure: ['*'],
    recordSchema: ['*'],
    resultSchema: ['*'],
    searchSchema: ['*'],
  },
  'openPlanModel.ts': {
    bridgeAnswerSchema: ['*'],
    desktopResume: ['*'],
    explain: ['archived', 'host'],
  },
  'operatingScope.ts': {
    validateOperatingScope: ['project_ref'],
  },
  'optionActionModel.ts': {
    line: ['until'],
    optionActionSchema: ['until'],
  },
  'planningChainApi.ts': {
    edgeSchema: ['*'],
    memberSchema: ['withheld'],
  },
  'planningCommentModel.ts': {
    commentSchema: ['answered', 'author_session', 'awaits_reply', 'delivery', 'wait_ended'],
    deliverySchema: ['*'],
    mentionRecordSchema: ['delivery'],
    summarySchema: ['friction', 'why'],
  },
  'planningEventActions.ts': {
    eventSchema: ['*', 'related'],
  },
  'planningGlobalSearchApi.ts': {
    searchSchema: ['next_cursor'],
  },
  'planningModel.ts': {
    checkRunSchema: ['*'],
    conditionResultSchema: ['*'],
    edgeSchema: ['*'],
    linkReceipt: ['*'],
    linkSchema: ['*'],
    otherSpaceEndSchema: ['*'],
    refSchema: ['*'],
    staleClaimSchema: ['*'],
    startSchema: ['*'],
    stateMoveSchema: ['*'],
    verificationSchema: ['*'],
  },
  'planningRecordRules.ts': {
    appliedField: ['*'],
    lapsedClaimField: ['*'],
    recordObject: [
      'applied',
      'awaiting_confirmation',
      'cancelled_blockers',
      'confirmation',
      'freed',
      'overridden',
      'released',
      'repeats',
      'requeued',
      'started',
      'verification',
    ],
  },
  'planningRefusal.ts': {
    pendingSchema: ['*'],
    refusalSchema: ['actual', 'expected'],
  },
  'planningUsageApi.ts': {
    contextSchema: ['*'],
    sessionUsageSchema: ['mcp'],
  },
  'platformContextPayload.ts': {
    platformUiPrefsResultSchema: ['*'],
    shellSpaceSchema: ['*'],
    uiPrefsSchema: ['*'],
  },
  'platformModuleContract.ts': {
    stateSupport: ['unsupported_reason'],
  },
  'platformPlanningPayload.ts': {
    spaceViewSchema: ['*'],
    workItemSummarySchema: ['*'],
  },
  'pricesApi.ts': {
    modelPricesSchema: ['*'],
    pricesSchema: ['*'],
  },
  'quotaApi.ts': {
    namesSchema: ['profiles'],
  },
  'sessionAuthorModel.ts': {
    sessionAuthorSchema: ['folder', 'title'],
  },
  'sessionTranscriptApi.ts': {
    child: ['*'],
    detail: ['*'],
    entry: ['*'],
    lastSign: ['*'],
    page: ['*'],
    progress: ['*'],
    target: ['*'],
  },
  'skillProfileApi.ts': {
    answer: ['*'],
    client: ['*'],
    installation: ['*'],
  },
  'spaceWindowApi.ts': {
    formSchema: ['*'],
    keySchema: ['*'],
    projectsSchema: ['*'],
    refusalShape: ['*'],
    saveRefusalSchema: ['*'],
    savedSchema: ['*'],
    spaceRefSchema: ['*'],
  },
  'turnResultApi.ts': {
    changes: ['*'],
    list: ['*'],
    opened: ['*'],
    result: ['*'],
  },
  'unattachedCommitsApi.ts': {
    commitSchema: ['*'],
    listSchema: ['*'],
  },
  'unlandedWorkApi.ts': {
    commitSchema: ['*'],
    itemSchema: ['*'],
    listSchema: ['*'],
    stillOpenSchema: ['*'],
  },
  'volumesApi.ts': {
    goalRowShape: ['*'],
    projectGroupSchema: ['*'],
    scopeSchema: ['*'],
  },
  'watchModel.ts': {
    watchSchema: ['ended_at', 'note', 'outcome', 'outcome_message'],
  },
}
