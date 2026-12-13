/**
 * «Commits on no card» on the Volumes page, mounted whole against doubles of the server: the
 * number shows and hides their list; a row reads the commit (its subject, repository, short hash
 * and session); a card found by its words, closed or of another space at the top, takes the
 * commit through the person's attach, which sends the card, the repository and the hash and
 * nothing else; the commit then leaves the list and the page reads its numbers again. An attach
 * the server refuses keeps the row and says the server's reason; a list that cannot be read says
 * so, and its number says «—». The oracle is DESIGN.md («Volumes»).
 */
import { reactive } from 'vue'

import { enableAutoUnmount, flushPromises } from '@vue/test-utils'
import { afterEach, describe, expect, it, vi } from 'vitest'

import PeriodBar from '@/widgets/period-bar/components/PeriodBar.vue'

import SearchCombobox from '@/shared/ui/SearchCombobox.vue'

import {
  cardChoices,
  chooseCard,
  commitsNumber,
  commitsServer,
  holdAttach,
  openList,
  pageOf,
} from './volumesCommitsHost.ts'
import { GLOBAL, PROJECT, SPACE } from './volumesPageHost.ts'

enableAutoUnmount(afterEach)
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

describe('commits on no card on the Volumes page', () => {
  it('shows their list under the number, a row for each commit', async () => {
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
      'Fix the parser Attach to a card',
      'Alpha',
      'c0ffee00',
      expect.stringContaining('2026'),
    ])
    expect(first.get('td .volumes-commit-attach').text()).toBe('Attach to a card')
    const second = page.get('[data-commit="1234567890"]')
    expect(
      second
        .findAll('td')
        .slice(0, 2)
        .map((cell) => cell.text()),
    ).toEqual(['no subject Attach to a card', 'no repository'])

    await commitsNumber(page).trigger('click')
    expect(page.find('.volumes-commits').exists()).toBe(false)
  })

  it('attaches a commit to a closed card found by its words: it leaves, the number drops', async () => {
    const server = commitsServer()
    const { double, page } = pageOf(server)
    await openList(page)
    expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('2')

    // In a space the space's cards are offered, a closed one too; another space's are not.
    const offered = await chooseCard(page, 'abcdef0123', 'parser', 'MAIN-41')
    expect(offered).toEqual([{ value: 'MAIN-41', label: 'MAIN-41 Card MAIN-41' }])
    const readsBefore = double.asked.length
    await page.get('[data-commit="abcdef0123"] form').trigger('submit')
    await flushPromises()

    expect(server.attaches).toEqual([
      { reference: 'MAIN-41', hash: 'abcdef0123', repository: 'alpha' },
    ])
    expect(page.find('[data-commit="abcdef0123"]').exists()).toBe(false)
    expect(page.find('[data-commit="1234567890"]').exists()).toBe(true)
    expect(page.get('[role="status"]').text()).toBe('abcdef01 attached to MAIN-41')
    expect(double.asked).toHaveLength(readsBefore + 1)
    expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('1')
  })

  it.each([false, true])(
    'keeps the selected row while the attach is pending (refused: %s)',
    async (refused) => {
      const server = commitsServer({ refuse: refused ? 'Busy' : undefined })
      const { page } = pageOf(server)
      await openList(page)
      await chooseCard(page, 'abcdef0123', 'parser', 'MAIN-41')
      const finish = holdAttach()
      await page.get('[data-commit="abcdef0123"] form').trigger('submit')
      await flushPromises()
      expect(server.attaches).toHaveLength(1)
      const buttons = page
        .findAll('[data-commit] button[aria-expanded]')
        .filter((button) => button.text() === 'Attach to a card')
      expect(buttons).toHaveLength(2)
      for (const button of buttons) await button.trigger('click')
      finish()
      await flushPromises()
      expect(page.find('[data-commit="1234567890"] form').exists()).toBe(false)
      expect(page.find('[data-commit="abcdef0123"] form').exists()).toBe(refused)
      expect(page.get('.volumes-commits').text()).toContain(
        refused ? 'Not attached: Busy' : 'abcdef01 attached to MAIN-41',
      )
      expect(server.attaches).toEqual([
        { reference: 'MAIN-41', hash: 'abcdef0123', repository: 'alpha' },
      ])
    },
  )

  it('keeps a refused attach and its selection across a collapse until retried', async () => {
    const options = { refuse: 'Busy' }
    const server = commitsServer(options)
    const { page } = pageOf(server)
    await openList(page)
    await chooseCard(page, 'abcdef0123', 'parser', 'MAIN-41')
    const finish = holdAttach()
    await page.get('[data-commit="abcdef0123"] form').trigger('submit')
    await flushPromises()
    await commitsNumber(page).trigger('click')
    finish()
    await flushPromises()
    expect(
      page
        .findAll('[role="status"]')
        .find((node) => node.isVisible())
        ?.text(),
    ).toContain('Not attached: Busy')
    await openList(page)
    const form = page.get('[data-commit="abcdef0123"] form')
    expect(form.text()).toContain('Not attached: Busy')
    expect(form.get('[data-chosen-words]').text()).toBe('MAIN-41 Card MAIN-41')
    expect(page.getComponent(SearchCombobox).props()).toMatchObject({ modelValue: 'MAIN-41' })
    expect(server.lists).toHaveLength(1)
    options.refuse = ''
    await form.trigger('submit')
    await flushPromises()
    expect(server.attaches).toHaveLength(2)
    expect(server.attaches[1]).toEqual(server.attaches[0])
    expect(page.text()).not.toContain('Not attached: Busy')
    expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('1')
  })

  it('keeps the unavailable count until a successful read in this scope', async () => {
    const options = { listFails: true }
    const server = commitsServer(options)
    const { page } = pageOf(server)
    await openList(page)
    await commitsNumber(page).trigger('click')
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
      await openList(page)
      await chooseCard(page, 'abcdef0123', 'parser', 'MAIN-41')
      const previous = double.asked.length
      const finish = holdAttach(mode)
      await page.get('[data-commit="abcdef0123"] form').trigger('submit')
      await flushPromises()
      expect(server.items).toHaveLength(1)
      finish()
      await flushPromises()
      const status = page.get('[role="status"]')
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
    'settles an attach when a period hides the list (read failed: $failedRead, refused: $refused)',
    async ({ failedRead, refused }) => {
      const options = { refuse: refused ? 'Busy' : '', failPeriod: false }
      const server = commitsServer(options)
      const { page } = pageOf(server)
      await openList(page)
      await chooseCard(page, 'abcdef0123', 'parser', 'MAIN-41')
      const finish = holdAttach()
      await page.get('[data-commit="abcdef0123"] form').trigger('submit')
      await flushPromises()
      expect(server.attaches).toHaveLength(1)
      const bar = page.getComponent(PeriodBar)
      options.failPeriod = failedRead
      bar.vm.$emit('period', 'custom')
      await flushPromises()
      if (!failedRead) {
        bar.vm.$emit('days', { from: '' })
        await flushPromises()
      }
      expect(page.text()).toContain(
        failedRead ? 'Could not read the volumes.' : 'Choose the first and the last day',
      )
      expect(page.find('[data-number="commits"]').exists()).toBe(false)
      finish()
      await flushPromises()
      options.failPeriod = false
      bar.vm.$emit('period', 'week')
      await flushPromises()
      expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe(refused ? '2' : '1')
      if (refused) {
        const form = page.get('[data-commit="abcdef0123"] form')
        expect(form.text()).toContain('Not attached: Busy')
        expect(form.get('[data-chosen-words]').text()).toBe('MAIN-41 Card MAIN-41')
        expect(page.getComponent(SearchCombobox).props()).toMatchObject({ modelValue: 'MAIN-41' })
        expect(form.get('button[type="submit"]').attributes('disabled')).toBeUndefined()
      } else {
        expect(page.find('[data-commit="abcdef0123"]').exists()).toBe(false)
        expect(page.get('[role="status"]').text()).toBe('abcdef01 attached to MAIN-41')
        await commitsNumber(page).trigger('click')
        expect(page.find('.volumes-commits').exists()).toBe(false)
      }
      expect(server.attaches).toHaveLength(1)
    },
  )

  it('keeps the card available for a deliberate retry after a lost refusal', async () => {
    const options = { refuse: 'Busy' }
    const server = commitsServer(options)
    const { page } = pageOf(server)
    await openList(page)
    await chooseCard(page, 'abcdef0123', 'parser', 'MAIN-41')
    const previousFetch = globalThis.fetch
    const finish = holdAttach('offline')
    await page.get('[data-commit="abcdef0123"] form').trigger('submit')
    await flushPromises()
    finish()
    await flushPromises()
    expect(server.attaches).toHaveLength(1)
    expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('2')
    const form = page.get('[data-commit="abcdef0123"] form')
    expect(form.get('[data-chosen-words]').text()).toBe('MAIN-41 Card MAIN-41')
    expect(page.get('[role="status"]').text()).toContain('Could not confirm')
    options.refuse = ''
    vi.stubGlobal('fetch', previousFetch)
    await form.trigger('submit')
    await flushPromises()
    expect(server.attaches).toHaveLength(2)
    expect(server.attaches[1]).toEqual(server.attaches[0])
    expect(page.get('[role="status"]').text()).toBe('abcdef01 attached to MAIN-41')
  })

  it('ignores a delayed reply and clears the old selection after changing the project', async () => {
    const scope = reactive({ ...SPACE })
    const server = commitsServer({ refuse: 'Busy in the previous scope' })
    const { page } = pageOf(server, scope)
    await openList(page)
    await chooseCard(page, 'abcdef0123', 'parser', 'MAIN-41')
    const finish = holdAttach()
    await page.get('[data-commit="abcdef0123"] form').trigger('submit')
    await flushPromises()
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
      await openList(page)
      await chooseCard(page, 'abcdef0123', 'parser', 'MAIN-41')
      const finish = holdAttach('offline')
      await page.get('[data-commit="abcdef0123"] form').trigger('submit')
      finish()
      await flushPromises()
      expect(page.get('[role="status"]').text()).toContain('Could not confirm')
      expect(page.text()).toContain(
        failed ? 'Could not read the commits on no card.' : 'All commits are attached',
      )
      server.items.push(...later)
      await page.get('button[aria-label="Refresh"]').trigger('click')
      await flushPromises()
      expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe(failed ? '—' : '1')
      await commitsNumber(page).trigger('click')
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
    await openList(page)
    await chooseCard(page, 'abcdef0123', 'parser', 'MAIN-41')
    const finish = holdAttach()
    await page.get('[data-commit="abcdef0123"] form').trigger('submit')
    await flushPromises()
    expect(server.attaches).toHaveLength(1)
    await commitsNumber(page).trigger('click')
    expect(commitsNumber(page).attributes('aria-expanded')).toBe('false')
    finish()
    await flushPromises()
    expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('1')
    expect(page.get('[role="status"]').text()).toBe('abcdef01 attached to MAIN-41')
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
        expect(list.text()).toContain('Could not read the commits on no card.')
        expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('—')
        const retry = list.findAll('button').find((button) => button.text() === 'Retry')
        await retry?.trigger('click')
        await flushPromises()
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

  it('keeps the row and says the server’s reason when an attach is refused', async () => {
    const server = commitsServer({ refuse: 'The commit is not in the repository.' })
    const { page } = pageOf(server)
    await openList(page)
    await chooseCard(page, 'abcdef0123', 'parser', 'MAIN-41')
    await page.get('[data-commit="abcdef0123"] form').trigger('submit')
    await flushPromises()

    expect(page.find('[data-commit="abcdef0123"] form').exists()).toBe(true)
    expect(page.get('[data-commit="abcdef0123"]').text()).toContain(
      'Not attached: The commit is not in the repository.',
    )
    expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('2')
  })

  it('does not announce an empty list when the server counted commits but sent none', async () => {
    const server = commitsServer({ shown: 0 })
    const { page } = pageOf(server)
    await openList(page)
    expect(page.get('.volumes-commits').text()).toContain('Could not read the commits on no card.')
    expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('—')
  })

  it('says a list that cannot be read, its number «—», and reads it again on retry', async () => {
    const server = commitsServer({ listFails: true })
    const { page } = pageOf(server)
    await openList(page)
    expect(page.get('.volumes-commits').text()).toContain('Could not read the commits on no card.')
    expect(commitsNumber(page).get('[data-part="figure"]').text()).toBe('—')

    const retry = page
      .get('.volumes-commits')
      .findAll('button')
      .find((button) => button.text() === 'Retry')
    await retry?.trigger('click')
    await flushPromises()
    expect(server.lists).toHaveLength(2)
  })
})
