import { expect } from '@playwright/test'

import { serializePlatformRoute } from '@/shared/api/platformRoute.ts'

import { installBackend } from './backend.ts'
import { shot } from './boardPage.ts'
import { doctorReport } from './doctorFixtures.ts'
import { expectNoSilentClipping } from './overflow.ts'
import { spaceScope } from './planningFixtures.ts'
import { test } from './test.ts'

const advice = {
  en: {
    lost: 'Valkama cannot recover missing files. Check the original session logs or a separate backup of the archive.',
    orphans:
      'Keep files without a record until you check your backups. They may be the only copies left.',
    pending: 'Leave the server running so it can retry pending copies.',
  },
  ru: {
    lost: 'Valkama не может восстановить пропавшие файлы. Проверьте исходные журналы сессий или отдельную резервную копию архива.',
    orphans:
      'Сохраните файлы без записи до сверки с резервными копиями. Это могут быть единственные экземпляры.',
    pending: 'Оставьте сервер запущенным, чтобы он повторил копирование файлов из очереди.',
  },
}

const cases = {
  lost: { lost: 8, orphans: 0, pending: 0 },
  orphans: { lost: 0, orphans: 3, pending: 0 },
  pending: { lost: 0, orphans: 0, pending: 2 },
  mixed: { lost: 8, orphans: 3, pending: 2 },
}

function archiveReport(counts: typeof cases.mixed) {
  const check = {
    id: 'transcript-archive',
    title: 'Transcript archive',
    status: 'warn',
    detail: 'Technical counts',
    fix: 'Technical advice',
    presentation: {
      code: 'transcript-archive-attention',
      parameters: { archived: 12, bytes: 300, path: 'transcripts', ...counts },
    },
  }
  return {
    ...doctorReport,
    status: 'warn',
    summary: { ...doctorReport.summary, ok: 0, fail: 0 },
    levels: [{ id: 'installation', title: 'Installation', status: 'warn', checks: [check] }],
  }
}

for (const locale of ['en', 'ru'] as const) {
  const { lost, orphans, pending } = advice[locale]
  const expected = { lost, orphans, pending, mixed: [lost, orphans, pending].join(' ') }
  for (const kind of ['lost', 'orphans', 'pending', 'mixed'] as const) {
    test(`archive advice covers only the reported problems: ${kind} in ${locale}`, async ({
      page,
    }, info) => {
      await page.addInitScript((lang) => localStorage.setItem('valkama-locale', lang), locale)
      await installBackend(page)
      await page.route('**/api/doctor', (route) =>
        route.fulfill({ json: archiveReport(cases[kind]) }),
      )
      await page.goto(
        serializePlatformRoute({
          module_id: 'settings',
          scope: spaceScope,
          state: { section: 'diagnostics' },
        }),
      )
      const card = page.locator('[data-check="transcript-archive"]')
      await expect(card.getByText(expected[kind], { exact: true })).toBeVisible()
      for (const width of [320, 390, 1280, 1440]) {
        await page.setViewportSize({ width, height: 900 })
        await expectNoSilentClipping(
          page,
          `Archive at ${width}px`,
          '[data-check="transcript-archive"]',
        )
        await card.screenshot(shot(info, `archive-${kind}-${locale}-${width}.png`))
      }
    })
  }
}
