/**
 * The commits attached to an item, in «Связи»: each by its repository and hash, with its
 * project and, where it was attached by hand, the mark that says so; opened over the card
 * through `GET /api/commit`, from its row or from its hash in the card's text.
 */
import { h } from 'vue'

import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import InspectorEvidence from '@/widgets/work-item-inspector/components/InspectorEvidence.vue'
import InspectorReferenceScope from '@/widgets/work-item-inspector/components/InspectorReferenceScope.vue'
import { writtenCommit } from '@/widgets/work-item-inspector/utils/commitWords.ts'

import type { WorkItem } from '@/shared/api/planningModel.ts'
import { createAppI18n } from '@/shared/i18n/index.ts'
import RichText from '@/shared/ui/RichText.vue'

import { workItemFixture } from '../fixtures/workItem.ts'
import { requestUrl, withSecurityBootstrap } from '../support/request.ts'

type Commit = NonNullable<WorkItem['commits']>[number]

function commit(overrides: Partial<Commit> = {}): Commit {
  return {
    repository: 'alpha',
    display_name: 'Alpha',
    hash: 'a3cc0de4f1b2c3d4e5f60718293a4b5c6d7e8f90',
    subject: 'build(web): rebuild the bundled UI',
    committed_at: '2026-11-14T18:58:00+03:00',
    session: '',
    agent: '',
    attached_by: 'server',
    label: '',
    ...overrides,
  }
}

const COMMITS = [
  commit(),
  commit({
    repository: 'beta',
    display_name: 'Beta',
    hash: '39014906c1d2e3f4a5b6c7d8e9f0a1b2c3d4e5f6',
    subject: 'docs: record the decision',
    attached_by: 'manual',
  }),
]

const record = (commits: Commit[] = COMMITS): WorkItem => ({
  ...workItemFixture('Evidence', 1),
  commits,
})

/** Answer `/api/commit` as git would, and record what was asked. */
function serveCommit() {
  const asked: URLSearchParams[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockImplementation(
      withSecurityBootstrap(async (input) => {
        const url = new URL(requestUrl(input), 'http://localhost')
        if (url.pathname !== '/api/commit') throw new Error(`unexpected ${url}`)
        asked.push(url.searchParams)
        if (url.searchParams.has('file'))
          return Response.json({
            patch: '@@ -1 +1 @@\n-old\n+new',
            truncated: false,
            binary: false,
          })
        if (url.searchParams.get('view') === 'changes')
          return Response.json({ files: ['src/reader.ts'], base: '', truncated: false })
        return Response.json({
          kind: 'commit',
          value: url.searchParams.get('hash'),
          resolved: true,
          repository: url.searchParams.get('repository'),
          detail:
            'a3cc0de4 worker-a\nbuild(web): rebuild the bundled UI\n web/dist/index.html | 2 +-',
        })
      }),
    ),
  )
  return asked
}

function card(item: WorkItem, text = '') {
  return mount(InspectorReferenceScope, {
    attachTo: document.body,
    props: { item },
    slots: {
      default: () => [h(InspectorEvidence, { item }), h(RichText, { source: text })],
    },
    global: {
      plugins: [createAppI18n('en')],
      stubs: { VIcon: true },
    },
  })
}

let mounted: ReturnType<typeof card> | null = null
afterEach(() => {
  mounted?.unmount()
  mounted = null
  vi.unstubAllGlobals()
})

describe('the commits an earlier holder left off the main branch', () => {
  it('are marked in the list with their branch, and the others are not', () => {
    const [first] = COMMITS
    const wrapper = mount(InspectorEvidence, {
      props: {
        item: {
          ...record(),
          unmerged_work: {
            holder: null,
            commits_total: 1,
            commits: [
              {
                repository: first.repository ?? '',
                hash: first.hash,
                subject: first.subject,
                main: 'main',
                branches: ['draft'],
                branches_total: 1,
              },
            ],
          },
        },
      },
      global: { plugins: [createAppI18n('ru')] },
    })
    expect(
      wrapper.findAll('[data-commit]').map((row) => row.find('[data-unmerged]').exists()),
    ).toEqual([true, false])
    expect(wrapper.get('[data-unmerged]').text()).toBe('не в main · ветка draft')
  })
})

describe('the commits in «Связи»', () => {
  it('reads each by its subject, finds it by repository and hash, and marks one attached by hand', () => {
    mounted = card(record())
    const rows = mounted.findAll('[data-commit]')
    expect(rows).toHaveLength(2)
    expect(rows.map((row) => row.get('.commit-name').text())).toEqual([
      'build(web): rebuild the bundled UI',
      'docs: record the decision',
    ])
    expect(rows.map((row) => row.get('.commit-hash').text())).toEqual([
      'alpha · a3cc0de4',
      'beta · 39014906',
    ])
    // The server attaching a commit is the norm and says nothing; a hand's attaching is marked.
    expect(rows[0].text()).not.toContain('attached by hand')
    expect(rows[1].get('.commit-meta').text()).toContain('attached by hand')
    // The heading counts them with the other evidence.
    expect(mounted.get('[data-section="refs"]').text()).toContain('2')
  })

  it('says the pair that finds a commit as its name where it has no subject', () => {
    mounted = card(record([commit({ subject: '' })]))
    expect(mounted.get('.commit-name').text()).toBe('alpha · a3cc0de4')
  })

  it('opens one from its row through /api/commit, with its repository and its hash', async () => {
    const asked = serveCommit()
    mounted = card(record())
    await mounted.findAll('.commit-name')[1].trigger('click')
    await flushPromises()
    expect(asked).toHaveLength(2)
    expect(asked[0].get('repository')).toBe('beta')
    expect(asked[0].get('hash')).toBe(COMMITS[1].hash)
    const dialog = document.body.querySelector('[role="dialog"]')
    expect(dialog?.textContent).toContain('docs: record the decision')
    expect(dialog?.textContent).toContain('attached by hand')
    expect(asked[0].get('view')).toBe('changes')
    expect(dialog?.querySelector('pre')?.getAttribute('aria-label')).toBe('src/reader.ts')
  })

  it('opens one from its hash in the card’s text, and leaves a hash it does not carry as text', async () => {
    const asked = serveCommit()
    mounted = card(record(), 'Built in a3cc0de4, before ffffff1.')
    const links = mounted.findAll('.rich-reference')
    expect(links.map((link) => link.text())).toEqual(['a3cc0de4'])
    await links[0].trigger('click')
    await flushPromises()
    expect(asked.map((query) => query.get('repository'))).toEqual(['alpha', 'alpha'])
  })

  it.each([8, 64])(
    'opens the same full revision through a %i character reference',
    async (length) => {
      const hash = 'ab12'.repeat(16)
      const asked = serveCommit()
      mounted = card(record([commit({ hash })]), hash.slice(0, length))
      await mounted.get('.rich-reference').trigger('click')
      await flushPromises()
      expect(asked.map((query) => [query.get('hash'), query.get('file')])).toEqual([
        [hash, null],
        [hash, 'src/reader.ts'],
      ])
    },
  )

  it('is a section only where something is attached', () => {
    mounted = card(record([commit()]))
    expect(mounted.text()).toContain('Evidence')
    mounted.unmount()
    mounted = card(record([]))
    expect(mounted.text()).toBe('')
  })
})

describe('a hash written in text', () => {
  it('means the one attached commit it starts or is started by, and none where two could be meant', () => {
    expect(writtenCommit(COMMITS, 'A3CC0DE')?.repository).toBe('alpha')
    expect(writtenCommit(COMMITS, `${COMMITS[1].hash}`)?.repository).toBe('beta')
    expect(writtenCommit(COMMITS, COMMITS[0].hash + 'a'.repeat(24))).toBeNull()
    expect(writtenCommit(COMMITS, 'ffffff1')).toBeNull()
    const twin = commit({ repository: 'gamma', hash: 'a3cc0de4aaaaaaa' })
    expect(writtenCommit([...COMMITS, twin], 'a3cc0de4')).toBeNull()
  })
})
