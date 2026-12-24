import assert from 'node:assert/strict'

import { test } from 'vitest'

import { actorName, actorSession, splitActor } from '@/shared/lib/actor.ts'

test('a session baked into an actor name is split into name and session', () => {
  assert.deepEqual(splitActor('claude-fable (session 1baa03d7)'), {
    name: 'claude-fable',
    session: '1baa03d7',
  })
  assert.deepEqual(splitActor('codex [session 3c5d7e9f-1a2b-4c6d-8e0f-1a2b3c4d5e6f]'), {
    name: 'codex',
    session: '3c5d7e9f-1a2b-4c6d-8e0f-1a2b3c4d5e6f',
  })
  assert.deepEqual(splitActor('агент (сессия 77aa88bb)'), {
    name: 'агент',
    session: '77aa88bb',
  })
})

test('a session signed with no brackets splits the same way', () => {
  assert.deepEqual(splitActor('claude-code session 0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e'), {
    name: 'claude-code',
    session: '0f1e2d3c-4b5a-4968-8778-695a4b3c2d1e',
  })
  // A name that only ends in the word, or a word with no id after it, is a name.
  assert.equal(actorName('night-session'), 'night-session')
  assert.equal(actorName('my session'), 'my session')
  assert.equal(actorSession('my session ab'), '')
  // The word alone keeps the original string, as a bracketed one does.
  assert.equal(actorName('session 1baa03d7'), 'session 1baa03d7')
  assert.equal(actorSession('session 1baa03d7'), '1baa03d7')
})

test('plain names and odd shapes pass through untouched', () => {
  assert.deepEqual(splitActor('user'), { name: 'user', session: '' })
  assert.deepEqual(splitActor(''), { name: '', session: '' })
  // A parenthesis that is not a session marker is part of the name.
  assert.equal(actorName('review-bot (night shift)'), 'review-bot (night shift)')
  // Too short to be an id prefix; leaving it alone beats a false split.
  assert.equal(actorSession('agent (session ab)'), '')
  // A session with no name keeps the original string: the executor column
  // must never end up empty while somebody holds the work.
  assert.equal(actorName('(session 1baa03d7)'), '(session 1baa03d7)')
  assert.equal(actorSession('(session 1baa03d7)'), '1baa03d7')
})
