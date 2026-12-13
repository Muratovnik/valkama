import { expect } from '@playwright/test'

import { expectNoSilentClipping } from './overflow.ts'
import { test } from './test.ts'

test('a responsive sheet is measured after resize and a lasting cut still fails', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.setContent(`<style>
    body { margin: 0 }
    .sheet { overflow: hidden; margin-left: 260px }
    .sheet.narrow { margin-left: 0 }
    .control { width: 260px }
  </style>
  <div class="sheet"><div class="control">Opening rule</div></div>
  <script>
    const sheet = document.querySelector('.sheet')
    new ResizeObserver(() => sheet.classList.toggle('narrow', innerWidth < 600))
      .observe(document.body)
  </script>`)
  await page.setViewportSize({ width: 390, height: 900 })
  await expectNoSilentClipping(page, 'after the sidebar folds')
  await page.locator('.control').evaluate((el) => (el.style.width = '450px'))
  await expect(expectNoSilentClipping(page, 'cut control')).rejects.toThrow('div.sheet by 60px')
})
