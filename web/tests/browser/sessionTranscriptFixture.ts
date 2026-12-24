import type { Page } from '@playwright/test'

import { measurement } from './conversationReading.ts'
import { workItem, workItemRef } from './planningFixtures.ts'

export const toolName = `List files ${'path_'.repeat(36)}`
export const transcriptCall = {
  id: 'call',
  kind: 'tool',
  name: toolName,
  pair_id: 'a'.repeat(24),
  at: '2026-07-14T08:32:01Z',
}
export const transcriptResult = {
  id: 'result',
  kind: 'result',
  pair_id: transcriptCall.pair_id,
  status: 'ok',
  detail_token: 'sample-output',
}
export const sampleOutput = [
  '<img src=x onerror=alert(1)>',
  'x'.repeat(800),
  ...Array.from({ length: 200 }, (_, index) => `Line ${index}`),
].join('\n')

function branches(parent: string | null, childCount: number) {
  const child = {
    id: 'child',
    kind: 'subagent',
    name: 'Review',
    child: { client: 'claude', session_id: parent, agent_id: 'sample-child' },
  }
  const known = [
    {
      target: child.child,
      label: 'Review menu',
      last_activity_at: '2026-07-14T08:32:00Z',
      ended_at: null,
    },
    {
      target: { ...child.child, agent_id: 'another-child' },
      label: 'Review labels',
      last_activity_at: '2026-07-14T08:30:00Z',
      ended_at: '2026-07-14T08:31:00Z',
    },
  ]
  if (!childCount) return { child, children: known, mentions: [child] }
  const children = Array.from({ length: childCount }, (_, index) => ({
    ...known[1],
    label: `Review ${index + 1}`,
    target: { ...child.child, agent_id: `sample-child-${index + 1}` },
  }))
  const mentions = [
    ...children.map(({ target }) => ({ kind: 'subagent', id: target.agent_id, child: target })),
    { id: 'answer', kind: 'assistant', text: 'All reviews complete.' },
  ]
  return { child, children, mentions }
}

/** `replies` are the person's messages in the whole conversation, for the marks beside it. */
export async function transcriptFixture(
  page: Page,
  navigation = false,
  childCount = 0,
  replies: object[] = [],
) {
  const calls: URLSearchParams[] = []
  await page.route('**/api/modules/planning/search?*', (route) =>
    route.fulfill({
      json: {
        interface_version: 'valkama-planning-search',
        query: workItemRef.reference,
        limit: 50,
        has_more: false,
        coverage: [{ space_ref: workItemRef.space_ref, status: 'searched', reason: null }],
        items: [
          {
            target: { ...workItemRef, writable: true },
            item: {
              work_item_id: workItem.work_item_id,
              planning_space_id: workItem.planning_space_id,
              reference: workItemRef.reference,
              title: workItem.title,
              state: { name: 'Dev', category: 'active', is_terminal: false },
              open: true,
              container_state: null,
              claim_ref: '',
            },
          },
        ],
      },
    }),
  )
  await page.route('**/api/session-transcript?**', async (route) => {
    const params = new URL(route.request().url()).searchParams
    // The marks beside the column ask for the person's messages apart from the pages read.
    if (params.has('replies')) return route.fulfill({ json: { state: 'ready', replies } })
    calls.push(params)
    if (params.get('progress') === 'tools') {
      return route.fulfill({
        json: {
          state: 'ready',
          // Three, the most an answer holds and what an agent at work has nearly from its start.
          tools: [
            { name: 'Read', description: 'Read the menu' },
            { name: 'Edit', description: 'Rename the entries' },
            { name: 'Inspect', description: 'Check the menu labels' },
          ],
        },
      })
    }
    const { child, children, mentions } = branches(params.get('session_id'), childCount)
    const messages = Array.from({ length: 27 }, (_, index) => ({
      id: `message-${index}`,
      kind: 'user',
      text: index === 0 ? `Long example.\n\n${measurement}` : `Fictional message ${index}`,
      at: index === 26 ? '2026-07-14T08:30:01Z' : undefined,
    }))
    let entries: object[] = [...messages, transcriptCall, transcriptResult, ...mentions]
    if (navigation) {
      entries = [
        { id: 'question', kind: 'user', text: 'Which check failed?' },
        { id: 'old', kind: 'result', status: 'error', name: 'Previous error' },
        { ...transcriptResult, id: 'failed', status: 'error', name: 'Check the title' },
        ...messages.map((item) => ({ ...item, kind: 'assistant' })),
        transcriptCall,
        transcriptResult,
        child,
      ]
    }
    const agent = params.get('agent_id')
    if (agent) entries = childEntries(agent, navigation)
    else if (params.has('before'))
      entries = [{ id: 'earlier', kind: 'user', text: 'Fictional earlier page' }]
    else if (params.get('after') === 'following')
      entries = [{ id: 'next', kind: 'assistant', text: 'New fictional message' }]
    else if (params.get('after') === 'more')
      entries = [
        {
          id: 'last',
          kind: 'assistant',
          text: `Final fictional message [Inspect card](http://127.0.0.1:8642/open/${workItemRef.reference})`,
        },
      ]
    return route.fulfill({
      json: params.has('detail')
        ? { text: sampleOutput, truncated: false }
        : {
            state: 'ready',
            entries,
            children: params.has('agent_id') ? [] : children,
            before: params.has('before') || params.has('agent_id') ? null : 'preceding',
            after: params.get('after') === 'following' ? 'more' : 'following',
            live: !navigation && !params.has('agent_id') && !params.has('after'),
            has_newer: params.get('after') === 'following',
            skipped: 0,
          },
    })
  })
  return calls
}

function childEntries(agent: string, navigation: boolean) {
  if (agent === 'another-child')
    return [{ id: 'labels', kind: 'assistant', text: 'All labels reviewed' }]
  return [
    ...(navigation ? [{ id: 'check', kind: 'user', text: 'Which files changed?' }] : []),
    { id: 'review', kind: 'assistant', text: '**Fictional child response** with `code`.' },
  ]
}

export async function shortConversation(page: Page) {
  await transcriptFixture(page)
  await page.route('**/api/session-transcript?**', async (route) => {
    const query = new URL(route.request().url()).searchParams
    if (query.has('progress') || query.has('replies')) {
      await route.fallback()
      return
    }
    const next = query.has('after')
    await route.fulfill({
      json: {
        state: 'ready',
        entries: next ? [] : [{ id: 'one', kind: 'assistant', text: 'Checking the report' }],
        live: true,
        skipped: next ? 0 : 1,
        before: null,
        after: 'tail',
      },
    })
  })
}
