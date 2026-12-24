/**
 * A card with every kind of holder a click can or cannot reach, and the plan the server
 * would answer for each: the record's words are the same ones its real read carries.
 */
import { namedSession } from '../support/sessionNames.ts'
import { identity } from './planningFixtures.ts'

const session = (end: number) => `6f1c2a8e-0000-4000-8000-${String(end).padStart(12, '0')}`

export const IN_VSCODE = session(1)
export const IN_DESKTOP = session(2)
export const IN_TERMINAL = session(3)
export const LOST = session(4)
const NO_WINDOW = session(5)
const FIRST_OPEN = session(6)
const NO_FOLDER = session(7)
export const CRASHED = session(8)

/** What the server calls that session, for the browser backend's `sessionNames`. */
export const reviewNotes = namedSession(IN_VSCODE, { title: 'Review notes' })

/** A title too long for a phone's line. */
export const longTitle = namedSession(IN_VSCODE, {
  title: 'Review notes of a-module-with-a-name-long-enough-to-run-out-of-a-phone, then file them',
})

/** The names of every session the cards below hold; `first` is the one the holder goes by. */
export const heldSessions = (first = reviewNotes) => [
  first,
  namedSession(IN_DESKTOP, { title: 'First draft' }),
  namedSession(IN_TERMINAL, { title: 'Terminal run' }),
  namedSession(LOST, { title: 'Lost work' }),
  namedSession(NO_WINDOW, { title: 'Night attempt' }),
  namedSession(FIRST_OPEN, { title: 'Codex pass', client: 'codex' }),
  namedSession(NO_FOLDER, { title: 'Moved folder' }),
  namedSession(CRASHED, { title: 'Long silence' }),
]

/** A session the dialog's route names, which the browser backend knows and no item holds. */
export const UNLINKED_SESSION = '99999999-8888-4777-8666-555555555555'

export const FOLDER_LINK = 'vscode://file/C:/work/example-project'
const desktopSession = (id: string) => (id === IN_DESKTOP ? 'local_1' : `local_${id}`)
export const RESUME_COMMAND = `claude --resume ${CRASHED}`

const vscode = { opened_in: 'ide', opened_host: 'vscode' }
const desktop = { opened_in: 'app', opened_host: 'claude-desktop' }
const terminal = { opened_in: 'terminal', opened_host: '' }
const codex = { opened_in: 'app', opened_host: 'codex-app' }
const nowhere = { opened_in: '', opened_host: '' }
const noWindow = { opened_in: 'headless', opened_host: '' }

const inWindow = (id: string, editor = 'vscode') => [
  {
    kind: 'focus-folder',
    ide: editor,
    folder: 'C:\\work\\example-project',
    link: `${editor}://file/C:/work/example-project`,
  },
  {
    kind: 'open-link',
    scheme: editor,
    link: `${editor}://anthropic.claude-code/open?session=${id}`,
  },
]

function executorOf(id: string, place: object, state: string, family = 'claude') {
  return { session: id, agent: null, family, state, ...place }
}

const executors = {
  vscode: executorOf(IN_VSCODE, vscode, 'live'),
  desktop: executorOf(IN_DESKTOP, desktop, 'ended'),
  terminal: executorOf(IN_TERMINAL, terminal, 'live'),
  lost: executorOf(LOST, nowhere, 'gone'),
  noWindow: executorOf(NO_WINDOW, noWindow, 'headless'),
  firstOpen: executorOf(FIRST_OPEN, nowhere, 'ended', 'codex'),
  noFolder: executorOf(NO_FOLDER, vscode, 'ended'),
  crashed: executorOf(CRASHED, terminal, 'live'),
  nobody: { session: null, agent: null, family: '', state: 'none', ...nowhere },
}

function plan(
  id: string,
  state: string,
  place: object,
  { opens, steps }: { opens: object | null; steps: unknown[] },
) {
  return {
    target: { kind: 'session', session: id, agent: '' },
    surface: 'browser',
    client: 'claude',
    state,
    place: { source: 'recorded', first_open: false, ...place },
    opens: opens && { source: 'recorded', missed: '', ...opens },
    one_action: steps.length === 1,
    steps,
  }
}

const desktopPlan = (id: string) =>
  plan(id, 'ended', desktop, {
    opens: desktop,
    steps: [
      {
        kind: 'open-link',
        scheme: 'claude',
        link: `claude://code/continue?session=${desktopSession(id)}`,
      },
    ],
  })
const fallingBack = { ...vscode, source: 'fallback' }

const PLANS: Record<string, object> = {
  [IN_VSCODE]: plan(IN_VSCODE, 'live', vscode, { opens: vscode, steps: inWindow(IN_VSCODE) }),
  [IN_DESKTOP]: desktopPlan(IN_DESKTOP),
  [IN_TERMINAL]: plan(IN_TERMINAL, 'live', terminal, {
    opens: fallingBack,
    steps: [{ kind: 'explain', reason: 'live-in-terminal' }, ...inWindow(IN_TERMINAL)],
  }),
  [LOST]: plan(LOST, 'gone', nowhere, {
    opens: null,
    steps: [{ kind: 'explain', reason: 'gone', archived: true }],
  }),
  [NO_WINDOW]: plan(NO_WINDOW, 'headless', noWindow, {
    opens: null,
    steps: [{ kind: 'explain', reason: 'live-headless' }],
  }),
  [FIRST_OPEN]: {
    ...plan(
      FIRST_OPEN,
      'ended',
      { ...codex, source: 'derived', first_open: true },
      {
        opens: { ...codex, source: 'derived' },
        steps: [{ kind: 'open-link', scheme: 'codex', link: `codex://threads/${FIRST_OPEN}` }],
      },
    ),
    client: 'codex',
  },
  [NO_FOLDER]: plan(NO_FOLDER, 'ended', vscode, {
    opens: null,
    steps: [{ kind: 'explain', reason: 'no-folder' }],
  }),
  [CRASHED]: plan(CRASHED, 'live', terminal, {
    opens: fallingBack,
    steps: [
      { kind: 'explain', reason: 'live-in-terminal', silent_since: '2026-08-10T09:15:00Z' },
      ...inWindow(CRASHED),
      { kind: 'copy', text: RESUME_COMMAND },
    ],
  }),
}
/** The sessions the plans above answer for. */
export const PLANNED_SESSIONS = () => Object.keys(PLANS)

/** What `GET /api/open-plan` answers, with "always open in" as the page asked for it. */
export function openPlanFor(query: URLSearchParams): object {
  const id = query.get('session') ?? ''
  const always = query.get('always')
  // A session only an attempt or a link names, which the card's read says nothing of.
  const answered = PLANS[id] ?? desktopPlan(id)
  if (!always || id === LOST || id === NO_WINDOW || id === FIRST_OPEN) return answered
  if (always === 'claude-desktop')
    return {
      ...answered,
      opens: { ...desktop, source: 'always', missed: '' },
      one_action: true,
      steps: [{ kind: 'copy', text: `claude --desktop --resume ${id}` }],
    }
  return {
    ...answered,
    opens: { opened_in: 'ide', opened_host: always, source: 'always', missed: '' },
    one_action: false,
    steps: inWindow(id, always),
  }
}

const LONG_NAME = 'a-coordinator-with-a-name-long-enough-to-run-out-of-a-phone'

const step = (index: number, text: string, overrides: object) => ({
  id: identity(310 + index),
  text,
  done: false,
  claimed_by: '',
  done_by: '',
  by_previous_holder: false,
  ...overrides,
})

/** A holder too long for a phone's line, in the head as on the steps. */
const LONG_HOLDER = `claude agent ${LONG_NAME} (session ${IN_VSCODE})`

/** The card's read with its holders filled in, for the backend's `card` hook. */
export const heldCard = (read: Record<string, unknown>) => ({
  ...read,
  claim_ref: LONG_HOLDER,
  claim_state: 'live',
  refs: [
    {
      kind: 'session',
      value: IN_DESKTOP,
      label: 'The session that wrote the first draft',
      author: 'the owner',
      at: '2026-08-13T08:00:00Z',
    },
  ],
  claim: {
    holder: LONG_HOLDER,
    state: 'live',
    session_id: IN_VSCODE,
    agent_id: null,
    source: 'hook',
    acquired_at: '2026-08-13T08:00:00Z',
    last_seen: '2026-08-13T08:29:00Z',
    expires_at: '2026-08-13T09:29:00Z',
    executor: executors.vscode,
  },
  checklist: [
    step(0, 'An agent in the editor', {
      claimed_by: LONG_HOLDER,
      executor: executors.vscode,
    }),
    step(1, 'The owner’s own', { claimed_by: 'the owner', executor: executors.nobody }),
    step(2, 'Running in a terminal', {
      claimed_by: `claude (session ${IN_TERMINAL})`,
      executor: executors.terminal,
    }),
    step(3, 'Done in Codex, as it was first opened', {
      done: true,
      done_by: `codex (session ${FIRST_OPEN})`,
      by_previous_holder: false,
      executor: executors.firstOpen,
    }),
    step(4, 'Done by a session its client has lost', {
      done: true,
      done_by: `claude (session ${LOST})`,
      by_previous_holder: false,
      executor: executors.lost,
    }),
    step(5, 'Held by an attempt with no window', {
      claimed_by: `claude (session ${NO_WINDOW})`,
      executor: executors.noWindow,
    }),
    step(6, 'Held by a session with no known folder', {
      claimed_by: `claude (session ${NO_FOLDER})`,
      executor: executors.noFolder,
    }),
    step(7, 'Held by a session silent for days', {
      claimed_by: `claude (session ${CRASHED})`,
      executor: executors.crashed,
    }),
  ],
})

/** The same, once it has closed: the claim has ended and the read says who held it. */
export const finishedCard = (read: Record<string, unknown>) => ({
  ...heldCard(read),
  claim_ref: '',
  claim_state: null,
  claim: null,
  closed_at: '2026-08-13T09:00:00Z',
  last_claim_ref: `claude (session ${IN_DESKTOP})`,
  last_claim_executor: executors.desktop,
})

const agent = (index: number, executor: { session: string }) => ({
  agent_id: `agent${String(index).padStart(11, '0')}`,
  session_id: executor.session,
  agent_type: 'general-purpose',
  label: `Agent number ${index}`,
  started_at: '2026-08-13T08:00:00Z',
  last_activity_at: '2026-08-13T08:29:00Z',
  ended_at: null,
  steps: [],
  link: 'exact',
  coordinator_items: null,
  executor,
})

export const threeAgents = () => [
  agent(1, executors.vscode),
  agent(2, executors.desktop),
  agent(3, executors.lost),
]

/** One agent row for each state its parent session can be in, the order `executors` names them. */
export const agentsInEveryState = () =>
  Object.values(executors)
    .filter((executor): executor is ReturnType<typeof executorOf> => executor.session !== null)
    .map((executor, index) => agent(index + 1, executor))

/** A holder as a client proves it, short enough to read whole beside its place. */
const SHORT_HOLDER = `claude (session ${IN_VSCODE})`

/** The held card with that holder in the head, as most cards have it. */
export const shortHolderCard = (read: Record<string, unknown>, holder = SHORT_HOLDER) => {
  const card = heldCard(read)
  return { ...card, claim_ref: holder, claim: { ...card.claim, holder } }
}
