/**
 * «Commits with no task» on the Volumes page, mounted whole against doubles of the server: the
 * number opens the list as a dialog; a row reads the commit (its subject, repository, short hash
 * and session); a card found by its words, closed or of another space at the top, takes the
 * commit through the person's attach, which sends the card, the repository and the hash and
 * nothing else; the commit then leaves the list and the page reads its numbers again. An attach
 * the server refuses keeps the row, with the server's words closed under it; a list that cannot be
 * read says so, and its number says «—». The oracle is DESIGN.md («Volumes»).
 */
import { reactive } from 'vue'

import { flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  attachStatus,
  cardChoices,
  chooseCard,
  closeList,
  commitsNumber,
  commitsServer,
  expectRetry,
  holdAttach,
  openList,
  pageOf,
  pendingAttach,
  retryRead,
  switchPeriod,
} from './volumesCommitsHost.ts'
import { GLOBAL, PROJECT, SPACE } from './volumesPageHost.ts'

const REFUSED = 'The service refused this action'

afterEach(() => vi.unstubAllGlobals())
afterEach(() => vi.useRealTimers())

describe('commits on no card on the Volumes page', () => {
  it('shows their list in a dialog, a row for each commit', async () => {
    const server = commitsServer()
    const { page } = pageOf(server)
    await flushPromises()
    expect(commitsNumber(page).element.tagName).toBe('BUTTON')
    expect(commitsNumber(page).attributes('aria-expanded')).toBe('false')
    expect(page.find('.volumes-commits').exists()).toBe(false)

    await openList(page)
    expect(commitsNumber(page).attributes('aria-expanded')).toBe('true')
    expect(server.lists.map(String)).toEqual(['limit=500&space=MAIN'])
    expect(page.get('.volumes-commits').text()).toContain('2 commits')
    const first = page.get('[data-commit="abcdef0123"]')
    expect(first.get('th').text()).toBe('abcdef01')
    // The row's action stands under its subject, in the columns read first.
    expect(first.findAll('td').map((cell) => cell.text())).toEqual([
      'Fix the parser Attach to a task',
      'Alpha',
      'Repair the parser',
      expect.stringMatching(/^[A-Z][a-z]{2} \d{1,2}, \d{2}:\d{2}$/u),
    ])
    expect(first.get('td .volumes-commit-attach').text()).toBe('Attach to a task')
    const second = page.get('[data-commit="1234567890"]')
    expect(
      second
        .findAll('td')
        .slice(0, 2)
        .map((cell) => cell.text()),
    ).toEqual(['no subject Attach to a task', 'no repository'])

    expect(page.get('[role="dialog"]').attributes('aria-modal')).toBe('true')
    expect(page.get('[aria-label="Show sections"]').isVisible()).toBe(true)
    await closeList(page)
    expect(page.find('.volumes-commits').exists()).toBe(false)
    expect(commitsNumber(page).attributes('aria-expanded')).toBe('false')
  })

  it('attaches a commit to a closed card found by its words: it leaves, the number drops', async () => {
    const server = commitsServer()
    const { double, page } = pageOf(server)
    await openList(page)
    expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('2')

    // In a space the space's cards are offered, a closed one too; another space's are not.
    const offered = await chooseCard(page, 'abcdef0123', 'parser', 'MAIN-41')
    expect(offered).toEqual([{ value: 'MAIN-41', label: 'MAIN-41 Card MAIN-41' }])
    expect(page.get('[role="dialog"]').findAll('form')).toHaveLength(1)
    const readsBefore = double.asked.length
    await page.get('[data-commit="abcdef0123"] form').trigger('submit')
    await flushPromises()

    expect(server.attaches).toEqual([
      { reference: 'MAIN-41', hash: 'abcdef0123', repository: 'alpha' },
    ])
    expect(page.find('[data-commit="abcdef0123"]').exists()).toBe(false)
    expect(page.find('[data-commit="1234567890"]').exists()).toBe(true)
    expect(attachStatus(page).text()).toBe('abcdef01 attached to MAIN-41')
    expect(double.asked).toHaveLength(readsBefore + 1)
    expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('1')
  })

  it.each(['success', 'refusal'] as const)(
    'keeps the delayed attach %s on its original row when another row is opened',
    async (outcome) => {
      const reason = 'The commit is not in the repository.'
      const server = commitsServer({
        refuse: outcome === 'refusal' ? reason : undefined,
      })
      const { page } = pageOf(server, GLOBAL)
      await openList(page)
      await chooseCard(page, 'abcdef0123', 'parser', 'MAIN-41')
      const finishAttach = holdAttach()
      const first = page.get('[data-commit="abcdef0123"]')
      const second = page.get('[data-commit="1234567890"]')
      expect(first.get<HTMLInputElement>('input[role="combobox"]').element.value).toContain(
        'MAIN-41',
      )
      await first.get('form').trigger('submit')
      await flushPromises()
      expect(first.get('button[type="submit"]').attributes('disabled')).toBeDefined()
      expect(server.attaches).toEqual([
        { reference: 'MAIN-41', hash: 'abcdef0123', repository: 'alpha' },
      ])

      await chooseCard(page, '1234567890', 'card', 'ALPHA-42')
      const field = second.get<HTMLInputElement>('input[role="combobox"]').element
      expect(field.value).toContain('ALPHA-42')
      field.focus()
      expect(document.activeElement).toBe(field)
      finishAttach()
      await flushPromises()

      expect(document.activeElement).toBe(field)
      expect(second.get('form').element.contains(field)).toBe(true)
      expect(field.value).toContain('ALPHA-42')
      expect(second.text()).not.toContain(reason)
      if (outcome === 'success') {
        expect(page.find('[data-commit="abcdef0123"]').exists()).toBe(false)
        expect(attachStatus(page).text()).toBe('abcdef01 attached to MAIN-41')
        expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('1')
      } else {
        expect(first.text()).toContain(`abcdef01 not attached to MAIN-41: ${REFUSED}`)
        expect(attachStatus(page).text()).toContain(REFUSED)
        expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('2')
        expect(first.find('form').exists()).toBe(false)
        await first.get('button[aria-expanded]').trigger('click')
        expect(first.get<HTMLInputElement>('input[role="combobox"]').element.value).toContain(
          'MAIN-41',
        )
        expect(first.text()).toContain(reason)
      }
    },
  )

  it('preserves a lost receipt alongside a later reply for another row', async () => {
    const server = commitsServer()
    const { page } = pageOf(server, GLOBAL)
    const request = globalThis.fetch
    const first = await pendingAttach(page, 'offline')
    vi.stubGlobal('fetch', request)
    await chooseCard(page, '1234567890', 'card', 'ALPHA-42')
    const second = holdAttach()
    await page.get('[data-commit="1234567890"] form').trigger('submit')
    first()
    await flushPromises()
    expect(attachStatus(page).text()).toContain('Could not confirm')
    second()
    await flushPromises()
    expect(attachStatus(page).text()).toContain(
      'Could not confirm whether abcdef01 was attached to MAIN-41',
    )
    expect(attachStatus(page).text()).toContain('12345678 attached to ALPHA-42')
    expect(server.attaches).toHaveLength(2)
    expect(server.lists).toHaveLength(2)
    expect(page.text()).toContain('All commits are attached')
  })

  it('keeps a refused attach and its selection across a collapse until retried', async () => {
    const options = { refuse: 'Busy' }
    const server = commitsServer(options)
    const { page } = pageOf(server)
    const finish = await pendingAttach(page)
    await closeList(page)
    finish()
    await flushPromises()
    const notice = page.get('.volumes-attach-result[role="status"]')
    expect(notice.isVisible()).toBe(true)
    expect(notice.text()).toContain(`abcdef01 not attached to MAIN-41: ${REFUSED}`)
    await openList(page)
    const form = expectRetry(page)
    expect(server.lists).toHaveLength(1)
    options.refuse = ''
    await form.trigger('submit')
    await flushPromises()
    expect(server.attaches).toHaveLength(2)
    expect(server.attaches[1]).toEqual(server.attaches[0])
    expect(page.text()).not.toContain('Not attached:')
    expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('1')
  })

  it('keeps the unavailable count until a successful read in this scope', async () => {
    const options = { listFails: true }
    const server = commitsServer(options)
    const { page } = pageOf(server)
    await openList(page)
    await closeList(page)
    expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('—')
    expect(server.lists).toHaveLength(1)
    options.listFails = false
    await openList(page)
    expect(server.lists).toHaveLength(2)
    expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('2')
  })

  it.each(['offline', 'invalid', 'server', 'mismatch', 'hash', 'repository'] as const)(
    'checks the list and count without repeating an uncertain attach (%s)',
    async (mode) => {
      const server = commitsServer()
      const { page, double } = pageOf(server)
      await flushPromises()
      const previous = double.asked.length
      const finish = await pendingAttach(page, mode)
      expect(server.items).toHaveLength(1)
      finish()
      await flushPromises()
      const status = attachStatus(page)
      expect(status.isVisible()).toBe(true)
      expect(status.text()).toContain('Could not confirm whether abcdef01 was attached to MAIN-41')
      expect(page.text()).not.toContain('Not attached:')
      expect(server.attaches).toHaveLength(1)
      expect(server.lists).toHaveLength(2)
      expect(double.asked).toHaveLength(previous + 1)
      expect(page.find('[data-commit="abcdef0123"]').exists()).toBe(false)
      expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('1')
    },
  )

  it.each([
    { failedRead: false, refused: false },
    { failedRead: false, refused: true },
    { failedRead: true, refused: false },
    { failedRead: true, refused: true },
  ])(
    'settles an attach when a period hides the report (read failed: $failedRead, refused: $refused)',
    async ({ failedRead, refused }) => {
      const options = { refuse: refused ? 'Busy' : '', failPeriod: false }
      const server = commitsServer(options)
      const { page } = pageOf(server)
      const finish = await pendingAttach(page)
      expect(server.attaches).toHaveLength(1)
      options.failPeriod = failedRead
      await switchPeriod(page, 'custom', !failedRead)
      expect(page.text()).toContain(
        failedRead ? 'Could not read the volumes.' : 'Choose the first and the last day',
      )
      expect(page.find('[data-number="commits"]').exists()).toBe(false)
      finish()
      await flushPromises()
      options.failPeriod = false
      await switchPeriod(page, 'week')
      expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe(refused ? '2' : '1')
      if (refused) {
        expectRetry(page)
      } else {
        expect(page.find('[data-commit="abcdef0123"]').exists()).toBe(false)
        expect(attachStatus(page).text()).toBe('abcdef01 attached to MAIN-41')
        await closeList(page)
        expect(page.find('.volumes-commits').exists()).toBe(false)
      }
      expect(server.attaches).toHaveLength(1)
    },
  )

  it('keeps the card available for a deliberate retry after a lost refusal', async () => {
    const options = { refuse: 'Busy' }
    const server = commitsServer(options)
    const { page } = pageOf(server)
    const previousFetch = globalThis.fetch
    const finish = await pendingAttach(page, 'offline')
    finish()
    await flushPromises()
    expect(server.attaches).toHaveLength(1)
    expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('2')
    const form = page.get('[data-commit="abcdef0123"] form')
    expect(form.get('[data-chosen-words]').text()).toBe('MAIN-41 Card MAIN-41')
    expect(attachStatus(page).text()).toContain('Could not confirm')
    options.refuse = ''
    vi.stubGlobal('fetch', previousFetch)
    await form.trigger('submit')
    await flushPromises()
    expect(server.attaches).toHaveLength(2)
    expect(server.attaches[1]).toEqual(server.attaches[0])
    expect(attachStatus(page).text()).toBe('abcdef01 attached to MAIN-41')
  })

  it('ignores a delayed reply and clears the old selection after changing the project', async () => {
    const scope = reactive({ ...SPACE })
    const server = commitsServer({ refuse: 'Busy in the previous scope' })
    const { page } = pageOf(server, scope)
    const finish = await pendingAttach(page)
    expect(server.attaches).toHaveLength(1)
    Object.assign(scope, PROJECT)
    await flushPromises()
    expect(commitsNumber(page).attributes('aria-expanded')).toBe('false')
    await openList(page)
    expect(server.lists.at(-1)?.get('project')).toBe('alpha')
    expect(page.find('[data-commit] form').exists()).toBe(false)
    await chooseCard(page, '1234567890', 'parser', 'MAIN-41')
    finish()
    await flushPromises()
    expect(page.text()).not.toContain('Busy in the previous scope')
    expect(page.get('[data-commit="1234567890"] form [data-chosen-words]').text()).toBe(
      'MAIN-41 Card MAIN-41',
    )
    expect(server.attaches).toHaveLength(1)
  })

  it.each([false, true])(
    'reads new commits after the last reply was lost (read failed: %s)',
    async (failed) => {
      const server = commitsServer({ failNextRead: failed })
      const later = server.items.splice(1)
      const { page } = pageOf(server)
      const finish = await pendingAttach(page, 'offline')
      finish()
      await flushPromises()
      expect(attachStatus(page).text()).toContain('Could not confirm')
      expect(page.text()).toContain(
        failed ? 'Could not read the commits with no task.' : 'All commits are attached',
      )
      server.items.push(...later)
      await page.get('button[aria-label="Refresh"]').trigger('click')
      await flushPromises()
      expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe(failed ? '—' : '1')
      await closeList(page)
      await openList(page)
      expect(server.lists).toHaveLength(3)
      expect(page.get('[data-commit="1234567890"]').isVisible()).toBe(true)
      expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('1')
      expect(server.attaches).toHaveLength(1)
    },
  )

  it('updates the count after closing the list even when the commit was rewritten', async () => {
    const server = commitsServer({ rewritten: true })
    const { page } = pageOf(server)
    const finish = await pendingAttach(page)
    expect(server.attaches).toHaveLength(1)
    await closeList(page)
    expect(commitsNumber(page).attributes('aria-expanded')).toBe('false')
    finish()
    await flushPromises()
    expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('1')
    expect(page.get('.volumes-attach-result[role="status"]').text()).toBe(
      'abcdef01 attached to MAIN-41',
    )
    await openList(page)
    expect(page.get('[data-commit="1234567890"]').text()).toContain('no subject')
    expect(page.find('[data-commit="abcdef0123"]').exists()).toBe(false)
  })

  it.each([false, true])(
    'reads the remainder after attaching the last visible commit (read failed: %s)',
    async (failed) => {
      const server = commitsServer({ shown: 1, failNextRead: failed })
      const { page } = pageOf(server)
      await openList(page)
      expect(page.findAll('[data-commit]')).toHaveLength(1)
      await chooseCard(page, 'abcdef0123', 'parser', 'MAIN-41')
      await page.get('[data-commit="abcdef0123"] form').trigger('submit')
      await flushPromises()
      expect(server.lists).toHaveLength(2)
      const list = page.get('.volumes-commits')
      expect(list.get('[role="status"]').text()).toBe('abcdef01 attached to MAIN-41')
      expect(list.text()).not.toContain('Not attached:')
      if (failed) {
        expect(list.text()).toContain('Could not read the commits with no task.')
        expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('—')
        await retryRead(page)
      }
      expect(server.attaches).toHaveLength(1)
      expect(page.findAll('[data-commit]')).toHaveLength(1)
      expect(page.get('[data-commit="1234567890"]').text()).toContain('no subject')
      expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('1')
    },
  )

  it('offers every space’s cards at the top', async () => {
    const server = commitsServer()
    const { page } = pageOf(server, GLOBAL)
    await openList(page)
    expect(server.lists.map(String)).toEqual(['limit=500'])
    expect(await chooseCard(page, 'abcdef0123', 'card', 'ALPHA-42')).toEqual([
      { value: 'MAIN-41', label: 'MAIN-41 Card MAIN-41' },
      { value: 'ALPHA-42', label: 'ALPHA-42 Card ALPHA-42' },
    ])
  })

  it('never sends the primary card number for a match in the attached store alone', async () => {
    const server = commitsServer()
    const { page } = pageOf(server, GLOBAL)
    await openList(page)
    expect(await cardChoices(page, 'abcdef0123', 'mirror')).toEqual([])
    const form = page.get('[data-commit="abcdef0123"] form')
    expect(form.get('button[type="submit"]').attributes('disabled')).toBeDefined()
    await form.trigger('submit')
    await flushPromises()
    expect(server.attaches).toHaveLength(0)
  })

  it('keeps the row, says why and keeps the server’s words beside it when an attach is refused', async () => {
    const server = commitsServer({ refuse: 'The commit is not in the repository.' })
    const { page } = pageOf(server)
    await openList(page)
    await chooseCard(page, 'abcdef0123', 'parser', 'MAIN-41')
    await page.get('[data-commit="abcdef0123"] form').trigger('submit')
    await flushPromises()

    expect(page.find('[data-commit="abcdef0123"] form').exists()).toBe(true)
    expect(page.get('[data-commit="abcdef0123"]').text()).toContain(`Not attached: ${REFUSED}`)
    expect(page.get('[data-part="failure-answer"] [lang="en"]').text()).toBe(
      'The commit is not in the repository.',
    )
    expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('2')
  })

  it.each([{ shown: 0 }, { listFails: true }])(
    'reports an unread list and offers a retry (%o)',
    async (options) => {
      const server = commitsServer(options)
      const { page } = pageOf(server)
      await openList(page)
      expect(page.get('.volumes-commits').text()).toContain(
        'Could not read the commits with no task.',
      )
      expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('—')
      await retryRead(page)
      expect(server.lists).toHaveLength(2)
    },
  )
})
