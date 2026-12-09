/* The locale is intentionally a parity-checked catalogue, not executable logic. */

import { activityMessages } from '@/shared/i18n/activityMessages.ts'
import { alertMessages } from '@/shared/i18n/alertMessages.ts'
import { analyticsMessages } from '@/shared/i18n/analyticsMessages.ts'
import { boardMessages } from '@/shared/i18n/boardMessages.ts'
import { checklistCommentMessages } from '@/shared/i18n/checklistCommentMessages.ts'
import { commentStepsMessages } from '@/shared/i18n/commentStepsMessages.ts'
import { composedTextMessages } from '@/shared/i18n/composedTextMessages.ts'
import { connectionMessages } from '@/shared/i18n/connectionMessages.ts'
import { decisionPointMessages } from '@/shared/i18n/decisionPointMessages.ts'
import { decisionsMessages } from '@/shared/i18n/decisionsMessages.ts'
import { discussionThreadMessages } from '@/shared/i18n/discussionThreadMessages.ts'
import { doctorCommitMessages } from '@/shared/i18n/doctorCommitMessages.ts'
import { doctorDesktopMessages } from '@/shared/i18n/doctorDesktopMessages.ts'
import { doctorLoginMessages } from '@/shared/i18n/doctorLoginMessages.ts'
import { doctorProjectMessages } from '@/shared/i18n/doctorProjectMessages.ts'
import { doctorQuotaMessages } from '@/shared/i18n/doctorQuotaMessages.ts'
import { globalFinderMessages } from '@/shared/i18n/globalFinderMessages.ts'
import { graphEdgeLabelMessages } from '@/shared/i18n/graphEdgeLabelMessages.ts'
import { graphFrameMessages } from '@/shared/i18n/graphFrameMessages.ts'
import { inputRequestMessages } from '@/shared/i18n/inputRequestMessages.ts'
import { listFindMessages } from '@/shared/i18n/listFindMessages.ts'
import { liveWorkMessages } from '@/shared/i18n/liveWorkMessages.ts'
import { memoryProviderMessages } from '@/shared/i18n/memoryProviderMessages.ts'
import { mentionMessages } from '@/shared/i18n/mentionMessages.ts'
import { openMessages } from '@/shared/i18n/openMessages.ts'
import { pastedImageMessages } from '@/shared/i18n/pastedImageMessages.ts'
/* English copy; tests/i18n.test.ts enforces parity with Russian keys. */
import { platformIntegrationMessages } from '@/shared/i18n/platformIntegrationMessages.ts'
import { richTextMessages } from '@/shared/i18n/richTextMessages.ts'
import { settingsMessages } from '@/shared/i18n/settingsMessages.ts'
import { shellScopeMessages } from '@/shared/i18n/shellScopeMessages.ts'
import { spaceWindowMessages } from '@/shared/i18n/spaceWindowMessages.ts'
import { timeMessages } from '@/shared/i18n/timeMessages.ts'
import { treeRowMessages } from '@/shared/i18n/treeRowMessages.ts'
import { viewMenuMessages } from '@/shared/i18n/viewMenuMessages.ts'
import { volumesMessages } from '@/shared/i18n/volumesMessages.ts'
import { workFilterMessages } from '@/shared/i18n/workFilterMessages.ts'
import { workItemAgentMessages } from '@/shared/i18n/workItemAgentMessages.ts'
import { workItemChainMessages } from '@/shared/i18n/workItemChainMessages.ts'
import { workItemClosingMessages } from '@/shared/i18n/workItemClosingMessages.ts'
import { workItemComposeMessages } from '@/shared/i18n/workItemComposeMessages.ts'
import { workItemDividingMessages } from '@/shared/i18n/workItemDividingMessages.ts'
import { workItemFacetMessages } from '@/shared/i18n/workItemFacetMessages.ts'
import { workItemFactMessages } from '@/shared/i18n/workItemFactMessages.ts'
import { workItemHeadMessages } from '@/shared/i18n/workItemHeadMessages.ts'
import { workItemLinkMessages } from '@/shared/i18n/workItemLinkMessages.ts'
import { workItemNextStepMessages } from '@/shared/i18n/workItemNextStepMessages.ts'
import { workItemPreviewMessages } from '@/shared/i18n/workItemPreviewMessages.ts'
import { workItemUsageMessages } from '@/shared/i18n/workItemUsageMessages.ts'
import { workItemWatchMessages } from '@/shared/i18n/workItemWatchMessages.ts'

export const en = {
  workItemLink: workItemLinkMessages.en.workItemLink,
  compose: workItemComposeMessages.en.compose,
  history: activityMessages.en.history,
  alerts: alertMessages.en.alerts,
  open: openMessages.en.open,
  time: timeMessages.en.time,
  tree: treeRowMessages.en.tree,
  checklistComment: checklistCommentMessages.en.checklistComment,
  threads: discussionThreadMessages.en.threads,
  mentions: mentionMessages.en.mentions,
  commentSteps: commentStepsMessages.en.commentSteps,
  finder: globalFinderMessages.en.finder,
  spaceWindow: spaceWindowMessages.en.spaceWindow,
  requests: inputRequestMessages.en.requests,
  editor: richTextMessages.en.editor,
  textLinks: richTextMessages.en.textLinks,
  textFrames: richTextMessages.en.textFrames,
  documentLinks: richTextMessages.en.documentLinks,
  pastedImages: pastedImageMessages.en.pastedImages,
  ...connectionMessages.en,
  liveWork: liveWorkMessages.en.liveWork,
  commits: workItemFactMessages.en.commits,
  analytics: analyticsMessages.en.analytics,
  decisions: decisionsMessages.en,
  decisionPoints: decisionPointMessages.en,
  composed: composedTextMessages.en,
  volumes: volumesMessages.en,
  app: {
    title: 'Valkama',
  },
  modules: {
    label: 'Product areas',
    planning: 'Work',
    sessions: 'Sessions',
    improvements: 'Improvements',
    analytics: 'Analytics',
    settings: 'Settings',
    skills: 'Skills',
    memory: 'Memory',
    unavailable:
      'The Valkama module registry is unavailable. Refresh after the local service reconnects.',
  },
  platform: {
    modules: {
      planning: 'Work',
      sessions: 'Sessions',
      analytics: 'Analytics',
      decisions: 'Agent decisions',
      volumes: 'Volumes',
      improvements: 'Improvements',
      skills: 'Skills',
      memory: 'Memory',
      settings: 'Settings',
    },
    navigation: {
      groups: {
        work: 'Work',
        understand: 'Understand',
        capabilities: 'Capabilities',
        system: 'System',
      },
    },
    scope: shellScopeMessages.en.scope,
    bindings: {
      mapped: 'Mapped',
      missing: 'Not found',
      unbound: 'Unbound',
      unavailable: 'Unavailable',
    },
    states: {
      'loading': 'Loading',
      'ready': 'Ready',
      'empty': 'Nothing here yet',
      'error': 'Could not load this view',
      'unavailable': 'Unavailable',
      'permission-denied': 'Permission denied',
      'degraded': 'Showing degraded data',
      'refreshing': 'Refreshing…',
      'contractInvalidDetail':
        'This build cannot read the response from the local service. Update or restart Valkama, then retry.',
    },
    failures: {
      contractInvalid:
        'This build cannot read the local service response. Restart or update Valkama, then retry.',
      dependencyUnavailable: 'The local dependency for this view is unavailable.',
      mutationFailed: 'The change was not saved. Retry when the local service reconnects.',
      notFound: 'There is no such record: it was deleted, or the address points elsewhere.',
      permissionDenied: 'The local service denied this request.',
      requestFailed: 'The local service did not complete the request.',
      requestTimeout:
        'The local service did not respond in time. Check that Valkama is running, then retry.',
      sessionFeedFailed: 'Session activity could not be loaded.',
      sessionsRequestFailed: 'Sessions could not be loaded.',
      streamDisconnected: 'Live session updates were interrupted.',
      viewDownloadFailed:
        'This part of the interface did not download. Retry; after a Valkama update, reload the window.',
      unknown: 'The request failed (technical code: {code}).',
    },
    actions: {
      retry: 'Retry',
      cancel: 'Cancel',
      expand: 'Show all',
      collapse: 'Show less',
      // Named by the server, not by any call site here: the Kernel builds
      // `platform.actions.<permission_id>` from the adapter's declared
      // permissions, so a reachability scan over this repository cannot see them.
      relation: { attach: 'Attach', remove: 'Remove' },
      resource: { open: 'Open' },
    },
    route: {
      unknown: 'Section “{module}” not found. Choose a section in the navigation.',
      unavailable: 'The “{module}” module cannot open this address in the current scope.',
      invalid: 'That choice cannot be opened in this section.',
      notFound: 'Section not found: there is nothing at this address in Valkama.',
      lostTitle: 'Section not found',
      stateDropped:
        'The view settings in the address could not be read and were reset; the section opened as usual.',
      queryDropped:
        'Part of the address could not be read and was dropped; the section opened without it.',
    },
    planning: shellScopeMessages.en.planning,
    sessionsScope: {
      projectNote:
        'Sessions are shown for the whole agent fleet. A per-project session view is not available yet.',
      showGlobal: 'Show all sessions',
    },
    improvementsScope: {
      projectNote:
        'Improvements are managed at the Global level for now. A per-project view is not available yet.',
      showGlobal: 'Show all improvements',
    },
    coreWrites: {
      primaryOwnerRequired:
        'Core card changes are unavailable here. They are enabled only when this exact board is confirmed as the writable primary store; attached data stores remain read-only.',
    },
    activity: {
      primaryBindingRequired:
        'This activity entry has no data-scope identity. It can open only through one exact primary-store binding.',
    },
    integrations: platformIntegrationMessages.en.integrations,
  },
  accessibility: {
    skipToContent: 'Skip to main content',
  },
  notice: {
    dismiss: 'Dismiss the notice',
  },
  navigation: {
    home: 'Go to Work',
    resize: 'Navigation width',
  },
  language: {
    label: 'Language',
    en: 'English',
    ru: 'Русский',
  },
  status: {
    connecting: 'Connecting',
    live: 'Connected',
    reconnecting: 'Reconnecting',
  },
  refresh: {
    title: 'Refresh boards, activity, and the current view now',
    done: 'Board data refreshed',
  },
  composer: {
    cancel: 'Cancel',
  },
  graph: {
    claimedBy: 'Assigned to',
    layoutLoading: 'Arranging graph…',
    layoutFailed: 'The graph could not be arranged.',
    retry: 'Retry',
    title: 'Work graph',
    openOnly: 'Open · {count}',
    all: 'All · {count}',
    frontier: 'Workable · {count}',
    rootMark: 'root',
    rootLabel: 'chain root',
    empty: 'This space has no work to project.',
    emptyOpen: 'No open work to draw.',
    showDone: 'Show done · {count}',
    edgeBlocks: 'blocks',
    edgeDiscovered: 'context',
    legendAhead: 'Ahead',
    edgeLive: 'work going on',
    // The dots that run along a line work goes on along, and the chevrons along every line, as the key names them.
    edgeFlow: 'work runs along the link',
    edgeChevron: 'which way the link runs',
    // A held block with no work going on, muted far out, as the key names it.
    legendHeldFill: 'held, no work going on',
    // What each session's sign a card draws means, as the key names it.
    legendSign: {
      working: 'a session working on it',
      asks: 'asking a person in the middle of a turn',
      waiting: 'waiting, its turn over',
      held: 'held by a session, not worked on now',
      quiet: 'silent for over a day',
    },
    zoom: 'Graph zoom',
    zoomIn: 'Zoom in',
    zoomOut: 'Zoom out',
    zoomReset: 'Fit whole graph',
    zoomFloor:
      'On a narrow screen the graph stops where its cards still read. Drag to see the rest.',
    options: 'Graph options and key',
    chainChip: 'Chain {reference} · {count}',
    chainExit: 'Leave chain {reference} and show the whole space',
    branchChip: 'Branch {name}',
    branchExit: 'Clear branch {name} and show the whole chain',
    branchInvalid: 'This link names no branch of a chain; the whole chain is shown.',
    chainInvalid: 'This link names no chain this space can read; the whole space is shown.',
    chainNotHere: 'Work item {reference} is not in this space. The whole space is shown.',
    chainFailed: {
      missing:
        'Could not open chain {reference}: there is no such work item. The whole space is shown.',
      unreachable:
        'Could not open chain {reference}: the server is not answering. The whole space is shown.',
      server:
        'Could not open chain {reference}: the server answered with an error. The whole space is shown.',
    },
    chainDismiss: 'Dismiss',
    closed: 'Closed · {count}',
    closedToggle: 'Draw the closed members of the chain',
    frame: graphFrameMessages.en.frame,
    edgeLabel: graphEdgeLabelMessages.en.edgeLabel,
    live: {
      working: 'working',
      asks: 'asking',
      held: 'held',
      waiting: 'waiting',
      quiet: 'silent since {since}',
    },
  },
  launch: {
    title: 'Start an attempt',
    subtitle: 'The client decides what it accepts; this form offers only that.',
    client: 'Client',
    clientUnavailable: '{client} — not installed',
    clientDefault: "the client's default",
    roleLabel: 'Role',
    role: {
      executor: 'Executor',
      orchestrator: 'Orchestrator',
    },
    environmentLabel: 'Where it runs',
    environment: {
      workdir: 'Working copy',
      worktree: 'Git worktree',
      wsl: 'WSL',
    },
    model: 'Model',
    effort: 'Effort',
    effectLabel: 'Expected effect',
    effect: {
      change_required: 'A change is required',
      no_change_acceptable: 'No change is acceptable',
      read_only_finding: 'A read-only finding',
    },
    reviewLabel: 'Review mode',
    review: {
      none: 'Not a review',
      decision_review: 'Decision review',
      acceptance_review: 'Acceptance review',
      adversarial_review: 'Adversarial review',
    },
    branch: 'Branch',
    branchHint: 'left empty, the worktree takes one named for the item',
    distro: 'Distribution',
    distroHint: 'left empty, the default distribution is used',
    repo: 'Repository',
    repoHint: 'the directory the session runs in',
    prompt: 'Task',
    promptHint: 'What this attempt is for. The result contract is appended.',
    verdicts: 'This review must return one of: {verdicts}',
    advisoryExecutor:
      '{client} has no switch that removes delegation, so the executor role is advisory here.',
    advisoryIdentity: 'This client mints its own session id, so it is known once the run begins.',
    advisoryTelemetry: '{client} configures telemetry in its own config file, not from a launch.',
    start: 'Start',
  },
  health: {
    heading: 'Installation health',
    recheck: 'Check again',
    checking: 'Checking…',
    loadFailed: 'The health report could not be loaded. Run the check again.',
    refreshFailed: 'The new check failed. The previous report remains below.',
    summary: '{attention} need attention · {passed} passed',
    lastChecked: 'Checked {at}',
    attention: 'Needs attention',
    passedCount: 'Passed checks: {count}',
    action: 'What to do',
    technical: 'Technical details',
    technicalCode: 'Code',
    technicalDetail: 'Check response',
    technicalFix: 'Technical recommendation',
    allGood: 'No problems found',
    allGoodDetail: 'Every completed check passed.',
    overall: {
      ok: 'Everything checks out',
      warn: 'There are findings to review',
      fail: 'The installation needs intervention',
      unknown: 'Not every check could answer',
    },
    level: {
      installation: 'Installation',
      projects: 'Projects',
      capabilities: 'Capabilities',
      connections: 'Connections',
    },
    findingFallback: {
      title: 'Diagnostic check',
      detail: 'The check returned a result this interface does not recognize.',
      fix: 'Open the technical details and address the reported cause.',
    },
    finding: {
      'check-failed': {
        title: '{group} check did not run',
        detail: 'The diagnostic check ended with an error.',
        fix: 'The cause is in the technical details. Address it or report the result to the maintainers.',
      },
      'configuration-invalid': {
        title: 'Configuration file cannot be read',
        detail: 'Valkama cannot apply the local configuration.',
        fix: 'Fix or remove the configuration file. Safe defaults are used when it is absent.',
      },
      'configuration-defaults': {
        title: 'Default configuration',
        detail: 'Built-in values and environment variables are in use.',
      },
      'configuration-unresolved': {
        title: 'Configuration references are unresolved',
        detail: 'Values are missing for: {names}.',
        fix: 'Set the required variables or give the references default values.',
      },
      'configuration-file': {
        title: 'Configuration loaded',
        detail: 'Local settings are applied for: {names}.',
      },
      'store-missing': {
        title: 'Store has not been created',
        detail: 'The local Valkama database was not found.',
        fix: 'Start Valkama. The store is created the first time it opens.',
      },
      'store-unreadable': {
        title: 'Store cannot be opened',
        detail: 'Valkama cannot safely read the local database.',
        fix: 'Close processes holding the file and check the disk. Backups are available in the Valkama data folder.',
      },
      'store-schema-newer': {
        title: 'Store is newer than this build',
        detail: 'The store uses schema {stored}; this build understands up to {supported}.',
        fix: 'Restart the client so it starts the server from the current build.',
      },
      'store-schema-supported': {
        title: 'Store schema',
        detail: 'Schema {stored} is supported by this build.',
      },
      'backups-missing': {
        title: 'No recovery point',
        detail: 'No snapshot exists beside the store.',
        fix: 'Create a snapshot before the next schema change.',
      },
      'backups-available': {
        title: 'Recovery points',
        detail: '{count} snapshots are available.',
      },
      'hook-spool-pending': {
        title: 'Hook events are waiting',
        detail: '{count} hook event files wait in the spool; the oldest is from {oldest}.',
        fix: 'Start any agent session or the local server once with the current build: it delivers the spool. Files that stay were written for another store schema; reinstall the launcher.',
      },
      'hook-spool-empty': {
        title: 'Hook spool',
        detail: 'No hook event is waiting.',
      },
      'hook-spool-rejected': {
        title: 'Rejected hook events',
        detail: '{count} spool files could not be read and were set aside.',
        fix: 'Read the .rejected files in the spool folder; they are never retried. Delete each one once it is understood.',
      },
      'hook-delivery': {
        title: 'Hook events from the spool',
        detail: '{count} hook events reached the store through the spool in the last {days} days.',
      },
      'planning-write-identity': {
        title: 'Planning write identity',
        detail: 'Planning writes in the last {days} days by identity and source: {writes}',
      },
      'hook-last-event': {
        title: 'Last hook event',
        detail: 'Latest hook event per client: {clients}.',
      },
      'hook-last-event-none': {
        title: 'No hook events',
        detail: 'No client hook has written an event into this store.',
        fix: 'Register the client hooks that run valkama hook. Until then sessions are seen only through tool calls and launches.',
      },
      'execution-events-unreadable': {
        title: 'Execution events cannot be read',
        detail: 'The execution tree could not be read.',
        fix: 'Open the store once with the current build; it adds the table.',
      },
      'attempts-store-unavailable': {
        title: 'Runs could not be checked',
        detail: 'The store is unavailable, so the state of runs is unknown.',
        fix: 'Resolve the store problem above first.',
      },
      'attempts-unreadable': {
        title: 'Runs cannot be read',
        detail: 'Data about unfinished runs is unavailable.',
        fix: 'Open the technical details and resolve the read error.',
      },
      'attempts-clear': {
        title: 'Unfinished runs',
        detail: 'No stale runs are open.',
      },
      'attempts-open': {
        title: 'Unfinished runs remain',
        detail: '{count} runs have no recorded end.',
        fix: 'Start the server once. It closes runs whose processes can no longer be polled.',
      },
      'web-build-available': {
        title: 'Interface build',
        detail: 'A built interface is available.',
      },
      'web-build-missing': {
        title: 'Interface is not built',
        detail: 'The built web interface is missing.',
        fix: 'Run npm ci and then npm run build in the web directory.',
      },
      'skill-installed': {
        title: 'Valkama skill for {title}',
        detail: 'The skill matches the release the launcher pins.',
      },
      'skill-missing': {
        title: 'No Valkama skill for {title}',
        detail: 'Agents in {title} use the planning tools without the procedure around them.',
        fix: 'Run valkama skill install --client {client}.',
      },
      'skill-outdated': {
        title: 'Valkama skill for {title} is out of date',
        detail: 'The skill comes from another release than the one the launcher pins.',
        fix: 'Run valkama skill install --client {client}; valkama launcher install also refreshes it.',
      },
      'skill-drifted': {
        title: 'Valkama skill for {title} was edited',
        detail: 'Its files differ from the ones Valkama wrote.',
        fix: 'Run valkama skill install --client {client} --force to restore it; that discards the edits.',
      },
      'skill-unmanaged': {
        title: 'Another skill named valkama for {title}',
        detail: 'A skill Valkama did not write is at {path}.',
        fix: 'Remove it, or replace it with valkama skill install --client {client} --force.',
      },
      'skill-no-client': {
        title: 'Valkama skill',
        detail: 'Neither Claude Code nor Codex is set up for this user.',
      },
      ...doctorCommitMessages.en,
      ...doctorLoginMessages.en,
      ...doctorDesktopMessages.en,
      ...doctorQuotaMessages.en,
      ...doctorProjectMessages.en,
      'listener-offline': {
        title: 'Local server is not running',
        detail: 'Nothing is answering on port {port}.',
        fix: 'Start the local Valkama server.',
      },
      'listener-current': {
        title: 'Local server',
        detail: 'Port {port} is serving the current build.',
      },
      'listener-stale': {
        title: 'A stale server is running',
        detail: 'Port {port} is serving a different Valkama build.',
        fix: 'Stop that process and start the server from the current directory.',
      },
      'driver-available': {
        title: '{client} client',
        detail: 'The executable was found.',
      },
      'driver-missing': {
        title: '{client} client was not found',
        detail: 'Launching through this client is unavailable.',
        fix: 'Install {client}, or set its absolute path in {variable}.',
      },
      'adapter-ready': {
        title: '{adapter} source',
        detail: 'The source is ready.',
      },
      'adapter-unconfigured': {
        title: '{adapter} source is not configured',
        detail:
          'This optional source observes local usage and activity. Its journal directory has not been configured.',
        fix: 'Configure the journal directory only if you want these observations. Until then, usage is not observed rather than zero; other Valkama functions remain available.',
      },
      'adapter-unavailable': {
        title: '{adapter} source is unavailable',
        detail: 'The capability it provides is temporarily not answering.',
        fix: 'Check the source itself. The rest of Valkama remains available.',
      },
      'adapter-record-refused': {
        title: 'Adapter record {adapter} is not usable',
        detail:
          'The installed declaration does not match the adapter contract, so the adapter is not connected.',
        fix: 'Check the adapter again and reinstall it, or delete the record if it is no longer used. The rest of Valkama remains available.',
      },
    },
  },
  memoryPage: {
    providers: memoryProviderMessages.en,
    search: {
      heading: 'Search',
      label: 'Search this project',
      placeholder: 'A word in the text or the file name',
      action: 'Search',
      failed: 'Memory search could not be completed.',
      noResults: 'Nothing matched',
      noResultsDetail: 'Substring matching across file names and text, unranked.',
      truncated: 'More matched than this page shows.',
    },
    links: {
      heading: 'Attached',
      none: 'Nothing is attached yet',
      noneDetail: 'A pointer attached to a work item shows up here.',
      truncated: 'More are attached than this page shows.',
    },
  },
  memory: {
    sourceFailed: "The project's documents could not be checked.",
    sourceRetry: 'Check again',
    openDiagnostics: 'Diagnostics',
    gap: {
      knowledge_root_absent: 'The project has no docs/ folder to search.',
      project_unmapped: 'The project has no root folder registered.',
      project_unregistered: 'The project is not registered with Valkama.',
    },

    heading: 'Memory',
    none: 'Nothing has been attached to this item.',
    search: 'Search knowledge',
    searchHint: "the project's own documents",
    searchDefault: "the documents of the space's default project",
    searchIn: 'Searches {root}',
    searchAction: 'Search',
    noProject: 'This space has no project whose knowledge could be searched.',
    technicalDetails: 'Technical details',
    provider: 'Answered by {provider} · {capabilities}',
    unavailable: 'This provider is not answering.',
    noResults: 'Nothing matched.',
    attach: 'Attach',
  },
  usage: {
    heading: 'Usage',
    noAdapter: 'no local source',
    none: 'Nothing has been run for this item yet.',
    unknown: '—',
    unsupported: 'not reported by this source',
    token: {
      input: 'Input',
      cached_read: 'Cache read',
      cache_write: 'Cache write',
      output: 'Output',
      reasoning: 'Reasoning',
      total: 'Total',
    },
    wall: 'Wall time',
    models: 'Models',
    seconds: '{seconds}s',
    minutes: '{minutes} min',
    coverage: 'Tokens {tokens} · tools {tools}',
    coverageState: {
      confirmed: 'complete',
      partial: 'partial',
      unknown: 'not observed',
    },
    silentSession: 'A {client} session reported nothing: {reason}',
    tools: 'Tools',
    noTools: 'No tool call was reported for this attempt.',
    tool: 'Tool',
    calls: 'Calls',
    errors: 'Errors',
  },
  execution: {
    heading: 'Executions',
    launch: 'Start an attempt',
    stop: 'Stop',
    none: 'Nothing has been run for this item yet.',
    changed: 'Changed',
    evidence: '{files} files · +{insertions} −{deletions} · {commits} commits',
    evidenceUnknown: 'not observed',
    exitCode: 'Exit code',
    structured: 'Result',
    unstructured: 'no structured delivery was returned',
    unresolved: 'Unresolved: {detail}',
    status: {
      starting: 'Starting',
      running: 'Running',
      complete: 'Complete',
      partial: 'Partial',
      refused: 'Refused',
      failed: 'Failed',
      cancelled: 'Cancelled',
      attached: 'Attached',
    },
    relation: {
      launched: 'launched session',
      resumed: 'resumed session',
      attached: 'attached session',
    },
    attach: 'Attach to a work item',
    attachHint: 'a reference such as MAIN-12',
    attachConfirm: 'Attach',
    attachFailed: 'Could not attach the session: {message}',
    launchFailed: 'The launch was refused: {message}',
    stopUnconfirmed:
      'The stop is not confirmed: the launch is still being watched, and you can stop it again.',
    stopRefused: 'The stop was refused: {message}',
  },
  scope: {
    all: 'All work',
  },
  work: {
    active: 'In work',
  },
  settings: settingsMessages.en.settings,
  session: {
    open: 'Open session',
  },
  drawer: {
    close: 'Close',
  },
  workItem: {
    agents: workItemAgentMessages.en.agents,
    closeActions: workItemClosingMessages.en.closeActions,
    dividing: workItemDividingMessages.en.dividing,
    usage: workItemUsageMessages.en.usage,
    preview: workItemPreviewMessages.en.preview,
    addDescription: 'Add description',
    editDescription: 'Edit description',
    saveDescription: 'Save description',
    noDescription: 'No description yet.',
    editFailed: 'Changes could not be saved. Your draft is kept.',
    editConflict:
      'The task changed. Refresh the task, review the latest version, then retry. Your draft is kept.',
    refreshDraft: 'Refresh task',
    outcome: 'Task outcome',
    outcomePreview: 'Abbreviated preview',
    viewReport: 'View report in discussion',
    discussion: 'Discussion',
    workReport: 'Work report',
    currentOutcome: 'Work report · task outcome',
    makeOutcome: 'Make task outcome',
    noDiscussion: 'No comments or reports yet.',
    comment: 'Comment',
    closing: {
      title: 'Outcome before closing',
      why: 'Moving this task to “{state}” needs its outcome: what was done and what comes next.',
      send: 'Save and close',
      save: 'Save outcome',
      back: 'Back to comment',
      resume: 'Back to the unsent outcome',
    },
    unknownTime: 'Unknown time',
    unknownAuthor: 'Author not recorded',
    related: {
      add: 'Add link',
      pickerTitle: 'Related task',
      relation: 'Relation',
      existing: 'Existing task',
      new: 'New task',
      mode: 'Task',
      search: 'Reference, number or title',
      searchHint: 'Search this space. Up to 50 matches.',
      noResults: 'No matching tasks',
      title: 'Task title',
      createLink: 'Create and link',
      retryLink: 'Retry link',
      partial: 'Created {reference}; linking failed. Retry to link this task.',
      openCreated: 'Open {reference}',
      selected: 'Selected: {reference}',
      remove: 'Remove link to {reference}',
      direction: 'Direction',
      outgoing: 'From this task',
      incoming: 'To this task',
    },
    chain: workItemChainMessages.en.chain,
    inspector: 'Work item',
    resize: 'Resize the work item',
    sections: 'Work item sections',
    overview: 'Overview',
    relations: 'Relations',
    activity: 'System events',
    back: 'Back',
    loadFailed: 'The work item could not be loaded.',
    view: {
      kanban: 'Kanban',
      list: 'List',
      graph: 'Graph',
    },
    viewLabel: 'View',
    countsExclude: {
      laneHeads: '{goals} parent as a row | {goals} parents as rows',
    },
    ...boardMessages.en,
    listEmpty: 'This space has no work items yet.',
    noSpace: 'This project has no planning space yet.',
    cutoverPending: 'Run `valkama migrate work-model` once, with every session stopped.',
    kind: {
      task: 'Task',
      bug: 'Bug',
      goal: 'Goal',
      stage: 'Stage',
      improvement: 'Improvement',
    },
    ...workItemFacetMessages.en,
    ...workItemHeadMessages.en,
    ...workItemFactMessages.en,
    ...workItemNextStepMessages.en,
    ...workItemWatchMessages.en,
    filter: workFilterMessages.en.filter,
    ...viewMenuMessages.en,
    kindLabel: 'Kind',
    state: 'State',
    priority: 'Priority',
    previousOwner: 'Previously responsible',
    previousHolder: 'Previously responsible: {holder}',
    claim: 'Claim',
    release: 'Release',
    takeOver: 'Take over',
    takeOverQuestion:
      '{holder} holds this work. Take it over? The handover is recorded in the work history.',
    takeOverConfirm: 'Take over',
    lease: {
      label: 'Claim',
      live: 'Live',
      stale: 'Stale',
      unconfirmed: 'Unconfirmed',
      liveDetail: 'until {date}, unless the session shows a sign of life',
      staleDetail: 'the session behind it is gone',
      unconfirmedDetail: 'lapses after 3 days without an event on the item',
      mark: 'Stale claim',
      takeOver: 'Take over',
    },
    discard: {
      question: 'Unsaved changes will be lost: {drafts}.',
      confirm: 'Discard',
      keep: 'Keep editing',
      description: 'description',
      comment: 'comment',
      outcome: 'task outcome',
      reply: 'reply',
      resolution: 'decision',
    },
    refusal: {
      transition: 'Moving to “{state}” was refused',
      claim: 'The claim was refused',
      release: 'The release was refused',
      takeover: 'The takeover was refused',
      tick: 'The condition was not updated',
      attach: 'The reference was not attached',
      priority: 'The priority was not changed',
      labels: 'The labels were not changed',
      generic: 'The service refused this action',
      conflict: 'The work changed while it was open. It has been reloaded; try again.',
      reason: 'The service said: {reason}',
      dismiss: 'Dismiss',
      guard: {
        summary: 'There is no closing summary: say what was done and what comes next.',
        checklist: 'Some conditions are still open.',
        executor: 'The work has no executor.',
        blocker: 'Blocking needs a blocking task or a reason.',
        transition: 'The workflow has no such transition.',
      },
      action: {
        summary: 'Write the outcome',
        checklist: 'Go to the conditions',
        executor: 'Claim the work',
        blocker: 'Open relations',
      },
      force: {
        transition: 'Move anyway',
        transitionQuestion:
          'Move to “{state}” against the workflow rules? The override is recorded in the work history.',
        tick: 'Complete anyway',
        tickQuestion: '{holder} holds this condition. Mark it done in your name?',
      },
    },
    noClaim: 'No active claim',
    moveTo: 'Move to',
    updated: 'Updated',
    source: 'Source anchor',
    title: 'Title',
    description: 'Description',
    labels: 'Labels',
    parent: 'Parent',
    create: 'New work item',
    newTitle: 'New work',
    cancel: 'Cancel',
    checklist: 'Conditions',
    checklistProgress: '{done}/{total} done',
    stepHeldBy: 'in work',
    stepDoneBy: 'completed by',
    summary: 'Closing summary',
    summaryIntro: 'What the next agent reads instead of re-deriving this work.',
    summaryDone: 'What was done',
    summaryNext: 'What comes next',
    summaryWhy: 'Why this way',
    summaryFriction: 'Flow friction',
    summarySave: 'Save summary',
    summaryUpdate: 'Update summary',
    links: 'Related work',
    noLinks: 'Nothing is linked to this item.',
    linkKind: 'Relationship',
    linkOther: 'Work item',
    linkOtherHint: 'a reference such as MAIN-12',
    linkAdd: 'Link',
    unlink: 'Unlink',
    link: {
      'blocks': 'Blocks',
      'discovered-from': 'Discovered from',
      'duplicates': 'Duplicates',
      'relates-to': 'Relates to',
    },
    relation: {
      'blocks': {
        outgoing: 'Blocks',
        incoming: 'Blocked by',
      },
      'discovered-from': {
        outgoing: 'Discovered from',
        incoming: 'Led to',
      },
      'duplicates': {
        outgoing: 'Duplicates',
        incoming: 'Duplicated by',
      },
      'relates-to': {
        outgoing: 'Relates to',
        incoming: 'Relates to',
      },
    },
    refs: 'Evidence',
    refsIntro: 'Sessions, commits, memory records and links attached to this item.',
    noRefs: 'No evidence has been attached.',
    refAttached: 'attached by {author} · {at}',
    noActivity: 'No activity has been recorded.',
    note: 'Note',
    noteHint: 'Outcome, blocker reason, or what comes next.',
    noteSend: 'Add note',
    reserved: 'Reserved sections',
    reservedIntro: 'Valkama fixes the section list; these arrive with their own layer.',
    section: {
      execution: 'Execution',
      usage: 'Usage',
      tools: 'Tools',
      memory: 'Memory',
    },
    sectionOwner: {
      usage: 'Telemetry layer',
      tools: 'Telemetry layer',
      memory: 'Memory layer',
    },
    list: {
      caption: 'Work items in this space, sortable by every column.',
      reference: 'Ref',
      title: 'Title',
      goal: 'Goal and stage',
      project: 'Project',
      state: 'State',
      priority: 'Priority',
      claim: 'Assignee',
      checklist: 'Conditions',
      updated: 'Updated',
      sortBy: 'Sort by',
      sortOther: 'Order',
      sortAscending: 'Sort ascending',
      sortDescending: 'Sort descending',
      ...listFindMessages.en,
    },
  },

  priority: {
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    urgent: 'Urgent',
  },
  reference: {
    session: 'Session',
    commit: 'Commit',
    memory: 'Memory',
    url: 'URL',
  },
  activity: {
    ...activityMessages.en.activity,
    request_created: 'Question or decision requested',
    request_answered: 'Answer recorded',
    request_declined: 'Request declined',
    request_expired: 'Request closed',
    request_changed: 'Answer changed',
    comment_resolved: 'Thread resolved',
    comment_reopened: 'Thread reopened',
    created: 'Work item created',
    transitioned: 'State changed',
    claimed: 'Work claimed',
    released: 'Claim released',
    taken_over: 'Claim transferred',
    linked: 'Relationship added',
    unlinked: 'Relationship removed',
    checklist_replaced: 'Conditions replaced',
    checklist_claimed: 'Condition claimed',
    checklist_taken_over: 'Condition transferred',
    checklist_released: 'Condition released',
    checklist_completed: 'Condition completed',
    checklist_reopened: 'Condition reopened',
    summarized: 'Closing summary recorded',
    execution_attached: 'Execution attached',
    overridden: 'Guard overridden',
    moved: 'Column changed',
    takenOver: 'Claim transferred',
    checklistClaimed: 'Condition claimed',
    checklistTakenOver: 'Condition transferred',
    checklistReleased: 'Condition released',
    checklistCompleted: 'Condition completed',
    checklistReopened: 'Condition reopened',
    checklistReplaced: 'Conditions replaced',
    event: 'Card event',
    previousAgent: '· previous agent {agent}',
    session: 'Session attached',
    commit: 'Commit attached',
    memory: 'Memory attached',
    url: 'Link attached',
    comment: 'Comment',
  },
} as const
