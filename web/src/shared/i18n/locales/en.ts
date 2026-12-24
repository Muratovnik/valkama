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
import { doctorArchiveMessages } from '@/shared/i18n/doctorArchiveMessages.ts'
import { doctorCommitMessages } from '@/shared/i18n/doctorCommitMessages.ts'
import { doctorDesktopMessages } from '@/shared/i18n/doctorDesktopMessages.ts'
import { doctorLoginMessages } from '@/shared/i18n/doctorLoginMessages.ts'
import { doctorProjectMessages } from '@/shared/i18n/doctorProjectMessages.ts'
import { doctorQuotaMessages } from '@/shared/i18n/doctorQuotaMessages.ts'
import { doctorSkillMessages } from '@/shared/i18n/doctorSkillMessages.ts'
import { doctorUsageMessages } from '@/shared/i18n/doctorUsageMessages.ts'
import { doctorViewMessages } from '@/shared/i18n/doctorViewMessages.ts'
import { globalFinderMessages } from '@/shared/i18n/globalFinderMessages.ts'
import { graphEdgeLabelMessages } from '@/shared/i18n/graphEdgeLabelMessages.ts'
import { graphFrameMessages } from '@/shared/i18n/graphFrameMessages.ts'
import { graphMenuMessages } from '@/shared/i18n/graphMenuMessages.ts'
import { graphZoomMessages } from '@/shared/i18n/graphZoomMessages.ts'
import { homeMessages } from '@/shared/i18n/homeMessages.ts'
import { inputRequestMessages } from '@/shared/i18n/inputRequestMessages.ts'
import { limitsMessages } from '@/shared/i18n/limitsMessages.ts'
import { listFindMessages } from '@/shared/i18n/listFindMessages.ts'
import { liveWorkMessages } from '@/shared/i18n/liveWorkMessages.ts'
import { mcpActivityMessages } from '@/shared/i18n/mcpActivityMessages.ts'
import { memoryMessages } from '@/shared/i18n/memoryMessages.ts'
import { mentionMessages } from '@/shared/i18n/mentionMessages.ts'
import { noticeDeliveryMessages } from '@/shared/i18n/noticeDeliveryMessages.ts'
import { openMessages } from '@/shared/i18n/openMessages.ts'
import { pastedImageMessages } from '@/shared/i18n/pastedImageMessages.ts'
import { periodMessages } from '@/shared/i18n/periodMessages.ts'
/* English copy; tests/i18n.test.ts enforces parity with Russian keys. */
import { platformMessages } from '@/shared/i18n/platformMessages.ts'
import { refusalGuardMessages } from '@/shared/i18n/refusalGuardMessages.ts'
import { richTextMessages } from '@/shared/i18n/richTextMessages.ts'
import { settingsMessages } from '@/shared/i18n/settingsMessages.ts'
import { spaceWindowMessages } from '@/shared/i18n/spaceWindowMessages.ts'
import { timeMessages } from '@/shared/i18n/timeMessages.ts'
import { transcriptMessages } from '@/shared/i18n/transcriptMessages.ts'
import { treeRowMessages } from '@/shared/i18n/treeRowMessages.ts'
import { viewMenuMessages } from '@/shared/i18n/viewMenuMessages.ts'
import { volumesMessages } from '@/shared/i18n/volumesMessages.ts'
import { workBriefMessages } from '@/shared/i18n/workBriefMessages.ts'
import { workFilterMessages } from '@/shared/i18n/workFilterMessages.ts'
import { workItemAgentMessages } from '@/shared/i18n/workItemAgentMessages.ts'
import { workItemChainMessages } from '@/shared/i18n/workItemChainMessages.ts'
import { workItemClosingMessages } from '@/shared/i18n/workItemClosingMessages.ts'
import { workItemComposeMessages } from '@/shared/i18n/workItemComposeMessages.ts'
import { workItemDividingMessages } from '@/shared/i18n/workItemDividingMessages.ts'
import { workItemEvidenceMessages } from '@/shared/i18n/workItemEvidenceMessages.ts'
import { workItemFacetMessages } from '@/shared/i18n/workItemFacetMessages.ts'
import { workItemFactMessages } from '@/shared/i18n/workItemFactMessages.ts'
import { workItemHeadMessages } from '@/shared/i18n/workItemHeadMessages.ts'
import { workItemLinkMessages } from '@/shared/i18n/workItemLinkMessages.ts'
import { workItemNextStepMessages } from '@/shared/i18n/workItemNextStepMessages.ts'
import { workItemPreviewMessages } from '@/shared/i18n/workItemPreviewMessages.ts'
import { workItemUsageMessages } from '@/shared/i18n/workItemUsageMessages.ts'
import { workItemWatchMessages } from '@/shared/i18n/workItemWatchMessages.ts'

export const en = {
  chartSummary: { label: 'Chart summary', period: 'Period', moment: 'Moment' },
  choiceStrip: { before: 'Show tabs to the left', after: 'Show tabs to the right' },
  dialogWrite: {
    waiting: 'Waiting for confirmation…',
    unconfirmed:
      'The result is unknown. Your entries are still here. Check whether the change took effect before trying again.',
    acknowledge: 'I checked, allow retry',
  },
  buildNotice: {
    available: 'A new version is available. This window: {loaded}. Server: {available}.',
    reload: 'Reload window',
    drafts: 'Save your drafts before reloading this window.',
    confirm: 'Drafts saved, reload',
    later: 'Keep working',
  },
  workFilterRestore: {
    space: 'The previous space is unavailable. Choose an available space.',
    project: 'The previous project is unavailable. Showing its space.',
    filter: 'The saved filter could not be restored. Showing the unfiltered board.',
  },
  workBrief: workBriefMessages.en,
  listVisit: {
    previous: 'Previous item',
    next: 'Next item',
    position: '{position} of {total}',
    gone: 'Item no longer matches',
    changed: 'Some items no longer match',
  },
  workTiming: workItemFactMessages.en.workTiming,
  triageReview: {
    keep: 'Keep in {state}',
    ended: 'Triage is done: this view holds nothing else to decide.',
    position: '{reference} · {position} of {total}',
    failed: 'Could not mark this item as reviewed.',
  },
  workCommands: {
    openingForm: 'Opening form · Esc to cancel',
    createHint: 'Create a task · {key} while a task has focus',
    help: 'Keyboard shortcuts',
    panes: 'Move between visible tab groups',
    shell: 'Panel and tabs',
    tabWalk: 'Go to the next tab while a tab has focus',
    tabMove: 'Move the focused tab',
    tabClose: 'Close the focused tab',
    readerClose: 'Close the open card, conversation or document',
    railMove: 'Move the focused section, space or conversation',
    railWidth: 'Resize the panel while its edge has focus',
    railFold: 'Fold or unfold the panel while its edge has focus',
    open: 'Open the focused task',
    copyLink: 'Copy task link',
    previous: 'Focus previous item',
    next: 'Focus next item',
    first: 'Focus first item',
    last: 'Focus last item',
    filter: 'Find a command or shortcut',
    close: 'Close shortcut guide',
    empty: 'No matching commands.',
    horizontal: 'Move focus left or right',
    menu: 'Open the actions of the card in focus',
    page: 'Move focus by a page of rows',
    scope: {
      kanban: 'On a focused tile, ↑ and ↓ move within its column. ← and → cross columns.',
      list: 'On a focused row, ↑ and ↓ move through the list. Enter opens the task.',
      graph: 'On a focused node, arrow keys move through the graph in that direction.',
    },
  },
  workItemLink: workItemLinkMessages.en.workItemLink,
  compose: workItemComposeMessages.en.compose,
  history: activityMessages.en.history,
  alerts: alertMessages.en.alerts,
  doctorView: doctorViewMessages.en,
  transcript: transcriptMessages.en,
  open: openMessages.en.open,
  limits: limitsMessages.en,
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
  workspace: liveWorkMessages.en.workspace,
  liveWork: liveWorkMessages.en.liveWork,
  home: homeMessages.en.home,
  reviewLines: workItemFactMessages.en.reviewLines,
  commits: workItemFactMessages.en.commits,
  mcpActivity: mcpActivityMessages.en,
  analytics: analyticsMessages.en.analytics,
  decisions: decisionsMessages.en,
  period: periodMessages.en,
  decisionPoints: decisionPointMessages.en,
  composed: composedTextMessages.en,
  volumes: volumesMessages.en,
  app: {
    title: 'Valkama',
  },
  modules: {
    label: 'Sections',
    compactLabel: 'Sections',
    planning: 'Work',
  },
  platform: platformMessages.en,
  accessibility: {
    skipToContent: 'Skip to main content',
  },
  notice: {
    dismiss: 'Dismiss the notice',
  },
  navigation: {
    home: 'Go to the home page',
    diagnosticsNew: 'New remarks in diagnostics: {count}',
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
    title: 'Refresh workspace context and available data in the current view',
    done: {
      analytics: 'Refreshed workspace context, usage, context composition and quota.',
      context: 'Workspace context refreshed.',
      view: 'Workspace context and the current view refreshed.',
    },
    surfaceFailed:
      'Workspace context refreshed. The report could not be refreshed. Use Refresh on the report to retry.',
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
    countPopulation: 'Graph totals include items from other spaces.',
    rootMark: 'root',
    rootLabel: 'chain root',
    empty: 'This space has no work to project.',
    emptyOpen: 'No open work to draw.',
    showDone: 'Show done · {count}',
    edgeBlocks: 'blocks',
    edgeDiscovered: 'discovery or relation',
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
      waiting: 'waiting, no current activity detected',
      held: 'held, no work detected on this item',
      quiet: 'silent for over a day',
    },
    ...graphZoomMessages.en,
    ...graphMenuMessages.en,
    key: 'Marks on the graph',
    chainChip: '{scope} · {reference} · {count}',
    returnView: 'Back to {view}',
    returnFilter: 'Restore filter · {view}',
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
    chainStale: 'Could not refresh chain {reference}. Showing the last loaded version.',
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
    checkHistory: 'Check history',
    discardDraft: 'Discard this draft',
    checkFailed: 'The result is unknown. Could not read the attempt history. Check again.',
    title: 'Start an attempt',
    subtitle: 'This starts a new session. To continue an earlier session, open it in the client.',
    client: 'Client',
    clientUnavailable: '{client} — unavailable',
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
    invalidModel: 'Remove the leading dash or spaces around the model name.',
    unsupportedCharacter: 'Replace the unsupported character at position {position}.',
    singleLine: 'Value unchanged. Enter a single line or clear the field.',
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
    advisoryWsl: 'WSL is available. The client path inside the distribution is checked at launch.',
    advisoryTelemetry: '{client} configures telemetry in its own config file, not from a launch.',
    start: 'Start',
  },
  health: {
    heading: 'Installation health',
    recheck: 'Check again',
    checking: 'Checking…',
    loadFailed: 'The health report could not be loaded. Run the check again.',
    refreshFailed: 'The new check failed.',
    lastChecked: 'Checked {at}',
    attention: 'Needs attention',
    technical: 'Technical details',
    technicalCode: 'Code',
    technicalDetail: 'Check response',
    technicalFix: 'Technical recommendation',
    overall: {
      ok: 'Everything checks out',
      warn: 'There are findings to review',
      fail: 'The installation needs intervention',
      unknown: 'Not every check could answer',
    },
    level: {
      installation: 'Installation',
      projects: 'Projects',
      capabilities: 'Agent launching',
      connections: 'Connections',
    },
    findingFallback: {
      title: 'Diagnostic check',
      detail: 'The check returned a result this interface does not recognize.',
      fix: 'Open the technical details and address the reported cause.',
    },
    finding: {
      'check-failed': {
        title: '{group} — Check did not run',
        detail: 'The diagnostic check ended with an error.',
        fix: 'The cause is in the technical details. Address it or report the result to the maintainers.',
        // The server names the group by its id; these are its words.
        values: {
          group: {
            'configuration': 'Configuration file',
            'store': 'Store',
            'runtime': 'Runtime',
            'skills': 'Valkama skill',
            'commits': 'Commits',
            'quota': 'Quota',
            'quota-poll': 'Quota polling',
            'drivers': 'Agent clients',
            'adapters': 'Adapters',
            'projects': 'Projects',
          },
        },
      },
      'configuration-invalid': {
        title: 'Configuration file — Unreadable',
        detail: 'Valkama cannot apply the local configuration.',
        fix: 'Fix or remove the configuration file. Safe defaults are used when it is absent.',
      },
      'configuration-defaults': {
        title: 'Configuration — Defaults',
        detail: 'Built-in values and environment variables are in use.',
      },
      'configuration-unresolved': {
        title: 'Configuration references — Unresolved',
        detail: 'Values are missing for: {names}.',
        fix: 'Set the required variables or give the references default values.',
      },
      'configuration-file': {
        title: 'Configuration — Loaded',
        detail: 'Local settings are applied for: {names}.',
      },
      'store-missing': {
        title: 'Store — Not created yet',
        detail: 'The local Valkama database was not found.',
        fix: 'Start Valkama. The store is created the first time it opens.',
      },
      'store-unreadable': {
        title: 'Store — Cannot be opened',
        detail: 'Valkama cannot safely read the local database.',
        fix: 'Close processes holding the file and check the disk. Backups are available in the Valkama data folder.',
      },
      'store-schema-newer': {
        title: 'Store schema — Newer than this build',
        detail: 'The store uses schema {stored}; this build understands up to {supported}.',
        fix: 'Restart the client so it starts the server from the current build.',
      },
      'store-schema-supported': {
        title: 'Store schema — Supported',
        detail: 'Schema {stored} is supported by this build.',
      },
      'backups-missing': {
        title: 'Backups — Snapshots missing',
        detail: 'No snapshot exists beside the store.',
        fix: 'Create a snapshot before the next schema change.',
      },
      'backups-available': {
        title: 'Backups — Available',
        detail: '{count} snapshots are available. Read in full: {read_at}.',
      },
      'backups-reading': {
        title: 'Backups — Checking the snapshot',
        detail:
          'Snapshots of this store: {count}. Valkama is reading them in full in the background. The next check shows the result.',
      },
      'hook-spool-pending': {
        title: 'Hook spool — Events waiting',
        detail: '{count} hook event files wait in the spool; the oldest is from {oldest}.',
        fix: 'Start any agent session or the local server once with the current build: it delivers the spool. Files that stay were written for another store schema; reinstall the launcher.',
      },
      'hook-spool-empty': {
        title: 'Hook spool — Empty',
        detail: 'No hook event is waiting.',
      },
      'hook-spool-rejected': {
        title: 'Rejected hook events — Set aside',
        detail: '{count} spool files could not be read and were set aside.',
        fix: 'Read the .rejected files in the spool folder; they are never retried. Delete each one once it is understood.',
      },
      'hook-delivery': {
        title: 'Spool delivery\u{A0}—\u{A0}{count}',
        detail: '{count} hook events reached the store through the spool in the last {days} days.',
      },
      'planning-write-identity': {
        title: 'Planning writes — By source',
        detail: 'Planning writes in the last {days} days by identity and source: {writes}',
      },
      'hook-input-unsupported': {
        title: '{client} hooks — Unsupported event',
        detail: '{client} sent an unsupported {event} event at {at}.',
        fix: 'Check the handler and input shape against docs/hook-contract.md.',
      },
      'hook-input-invalid-json': {
        title: '{client} hooks — Invalid JSON',
        detail: 'The {event} input from {client} at {at} could not be read as a JSON object.',
        fix: 'Check the handler and input shape against docs/hook-contract.md.',
      },
      'hook-input-event-mismatch': {
        title: '{client} hooks — Event mismatch',
        detail: 'The {event} input from {client} at {at} named a different hook.',
        fix: 'Check the handler and input shape against docs/hook-contract.md.',
      },
      'hook-input-session-id': {
        title: '{client} hooks — Missing session ID',
        detail: 'The {event} input from {client} at {at} had no usable session ID.',
        fix: 'Check the handler and input shape against docs/hook-contract.md.',
      },
      'hook-input-unobserved': {
        title: '{client} hooks — No events',
        detail:
          'This store has received no lifecycle event from {client}. Session activity from this source is unknown.',
        fix: 'Check the hook registration and permissions in the client.',
      },
      'hook-last-event': {
        title: 'Hook events — Arriving',
        detail: 'Latest hook event per client: {clients}.',
      },
      'hook-last-event-none': {
        title: 'Hook events — None',
        detail: 'No client hook has written an event into this store.',
        fix: 'Register the client hooks that run valkama hook. Until then sessions are seen only through tool calls and launches.',
      },
      'execution-events-unreadable': {
        title: 'Execution events — Unreadable',
        detail: 'The execution tree could not be read.',
        fix: 'Open the store once with the current build; it adds the table.',
      },
      'attempts-store-unavailable': {
        title: 'Unfinished runs — Not checked',
        detail: 'The store is unavailable, so the state of runs is unknown.',
        fix: 'Resolve the store problem above first.',
      },
      'attempts-unreadable': {
        title: 'Unfinished runs — Unreadable',
        detail: 'Data about unfinished runs is unavailable.',
        fix: 'Open the technical details and resolve the read error.',
      },
      'attempts-clear': {
        title: 'Unfinished runs — None',
        detail: 'No stale runs are open.',
      },
      'attempts-open': {
        title: 'Runs without a runner\u{A0}—\u{A0}{count}',
        detail: '{count} runs have no recorded end.',
        fix: 'Start the server once. It closes runs whose processes can no longer be polled.',
      },
      'web-build-available': {
        title: 'Interface build — Found',
        detail: 'A built interface is available.',
      },
      'web-build-missing': {
        title: 'Interface build — Missing',
        detail: 'The built web interface is missing.',
        fix: 'Build the interface: run the command below in the web directory.',
      },
      ...doctorSkillMessages.en,
      ...doctorArchiveMessages.en,
      ...doctorCommitMessages.en,
      ...doctorLoginMessages.en,
      ...doctorDesktopMessages.en,
      ...doctorQuotaMessages.en,
      ...doctorUsageMessages.en,
      ...doctorProjectMessages.en,
      'listener-offline': {
        title: 'Local server — Not running',
        detail: 'Nothing is answering on port {port}.',
        fix: 'Start the local Valkama server.',
      },
      'listener-current': {
        title: 'Local server — Current build',
        detail: 'Port {port} is serving the current build.',
      },
      'listener-stale': {
        title: 'Local server — Stale build',
        detail: 'Port {port} is serving a different Valkama build.',
        fix: 'Install the build you want: run the command below in its directory. A server started on demand restarts by itself.',
      },
      'driver-available': {
        title: '{title} — Found',
        detail: 'The executable was found.',
      },
      'driver-missing': {
        title: '{title} — Not found',
        detail: 'Launching through this client is unavailable.',
        fix: 'Install {title}, or set its absolute path in {variable}.',
      },
      'adapter-ready': {
        title: '{adapter} — Ready',
        detail: 'The source is ready.',
      },
      'adapter-unconfigured': {
        title: '{adapter} — Directory not set',
        detail: 'Valkama can still read transcripts at paths reported by sessions.',
        fix: 'Set the journal directory if you want Valkama to check that it exists.',
      },
      'adapter-unavailable': {
        title: '{adapter} — Not answering',
        detail: 'The capability it provides is temporarily not answering.',
        fix: 'Check the source itself. The rest of Valkama remains available.',
      },
      'adapter-record-refused': {
        title: 'Adapter record {adapter} — Not usable',
        detail:
          'The installed declaration does not match the adapter contract, so the adapter is not connected.',
        fix: 'Check the adapter again and reinstall it, or delete the record if it is no longer used. The rest of Valkama remains available.',
      },
    },
  },
  memory: memoryMessages.en,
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
    launchFailed: 'The launch was refused: {message}',
    stopUnconfirmed:
      'The stop is not confirmed: the launch is still being watched, and you can stop it again.',
    stopRefused: 'The stop was refused: {message}',
    historyStale: 'Could not refresh attempts. Showing the last known history.',
  },
  settings: settingsMessages.en.settings,
  session: {
    open: 'Open session',
    plain: 'Conversation',
    since: 'since {date}',
  },
  drawer: {
    close: 'Close',
  },
  workItem: {
    agents: workItemAgentMessages.en.agents,
    executorQuestions: workItemAgentMessages.en.executorQuestions,
    closeActions: workItemClosingMessages.en.closeActions,
    ...workItemDividingMessages.en,
    usage: workItemUsageMessages.en.usage,
    preview: workItemPreviewMessages.en.preview,
    addDescription: 'Add description',
    editDescription: 'Edit description',
    saveDescription: 'Save description',
    noDescription: 'No description yet.',
    editFailed: 'Changes could not be saved. Your draft is kept.',
    intent: {
      check:
        'No response received. Check whether the server saved your draft before sending it again.',
      missing: 'The server found no record of this submission. Retry with the same draft.',
      unavailable: 'Could not check the submission. Check again before sending a new copy.',
      changed:
        'Saved earlier, but the result has changed or moved. Review the card before sending a new copy.',
      lookup: 'Check submission',
      retry: 'Retry submission',
      edit: 'Edit as new',
    },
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
    noticeDelivery: noticeDeliveryMessages.en,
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
      found: 'Task {reference} already exists. Add the link to this task.',
      linking: 'Created {reference}. Linking it to this task…',
      partial: 'Created {reference}. The server refused the link. Retry to link this task.',
      uncertain:
        'Created {reference}. The link is unconfirmed. Retrying only adds the link if it is missing.',
      openCreated: 'Open {reference}',
      selected: 'Selected: {reference}',
      remove: 'Remove link to {reference} · {relation}',
      direction: 'Direction',
      outgoing: 'From this task',
      incoming: 'To this task',
    },
    chain: workItemChainMessages.en.chain,
    openedBeside: 'Open in next pane',
    resize: 'Resize the work item',
    sections: 'Work item sections',
    overview: 'Overview',
    relations: 'Relations',
    activity: 'History',
    back: 'Back',
    loadFailed: 'The work item could not be loaded.',
    view: {
      kanban: 'Kanban',
      list: 'List',
      graph: 'Graph',
    },
    viewLabel: 'View',
    countsExclude: {
      fromSpace: 'From {space} · {state}',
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
    evidence: workItemEvidenceMessages.en,
    ...workItemNextStepMessages.en,
    ...workItemWatchMessages.en,
    filter: workFilterMessages.en.filter,
    ...viewMenuMessages.en,
    kindLabel: 'Kind',
    state: 'State',
    priority: 'Priority',
    previousOwner: 'Previously responsible',
    previousHolder: 'Previously responsible: {holder}',
    claim: 'Assign to me',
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
      relatedCreation: 'the submission check for the related task (the task may already exist)',
      relatedLink: 'the unfinished link to the new task (the task will stay saved)',
    },
    stateMove: {
      complete: 'Close {reference} as “{state}”?',
      close: 'Close task',
      question: 'Move to “{state}”?',
      submit: 'Move',
      to_check: {
        label: 'What should the owner check?',
        missing: 'Enter what the owner should check.',
      },
      to_fix: {
        label: 'What to fix',
        missing: 'Enter what to fix.',
      },
      reason: {
        label: 'External reason for blocking',
        missing: 'Enter the external reason for blocking.',
      },
    },
    moveConflict:
      'The work changed before the move reached it. The board shows where it is now; try again.',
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
      guard: refusalGuardMessages.en,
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
    noClaim: 'Unassigned',
    source: 'Source anchor',
    title: 'Title',
    description: 'Description',
    labels: 'Labels',
    parent: 'Parent',
    create: 'New task',
    cancel: 'Cancel',
    checklist: 'Conditions',
    checkEvidence: 'Condition checks',
    checkRuns: 'Recent runs ({n})',
    checkIncomplete: 'Some changes could not be read.',
    checkRevision: 'item revision {n}',
    checkExit: 'exit code {n}',
    checkState: {
      current: 'Passed',
      failed: 'Failed',
      unknown: 'Result unknown',
      stale: 'Check again',
      skipped: 'Skipped',
    },
    checklistProgress: '{done}/{total} done',
    stepHeldBy: 'in work',
    stepDoneBy: 'completed by',
    summaryDone: 'What was done',
    summaryNext: 'What comes next',
    summaryWhy: 'Why this way',
    summaryFriction: 'Flow friction',
    links: 'Related work',
    noLinks: 'Nothing is linked to this item.',
    linkOther: 'Work item',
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
    linkTotals: 'Items {items} · Links {links}',
    attachments: 'Attached {count}',
    withSessions: '{total} · Sessions included {sessions}',
    refsIntro: 'Sessions, commits, memory records and links attached to this item.',
    noRefs: 'No evidence has been attached.',
    refAttached: 'attached by {author} · {at}',
    noActivity: 'No activity has been recorded.',
    noteSend: 'Add note',
    section: {
      execution: 'Execution',
      memory: 'Memory',
    },
    list: {
      caption: 'Work items in this space, sortable by every column.',
      reference: 'Ref',
      title: 'Task',
      goal: 'Goal and stage',
      project: 'Project',
      state: 'State',
      priority: 'Priority',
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
    comment_resolved: 'Discussion decision',
    comment_reopened: 'Discussion reopened',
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
