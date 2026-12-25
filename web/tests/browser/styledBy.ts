/** What a step of the page costs in styles, read from the browser's own trace. */
import type { Page } from '@playwright/test'

/** How many elements each reckoning of styles took while `act` ran, as the browser tells it. */
export async function styledBy(page: Page, act: () => Promise<void>) {
  const devtools = await page.context().newCDPSession(page)
  const counts: number[] = []
  devtools.on('Tracing.dataCollected', ({ value }) => {
    for (const { args, name } of value as unknown as {
      name: string
      args?: { elementCount?: number }
    }[])
      if (name === 'UpdateLayoutTree') counts.push(args?.elementCount ?? 0)
  })
  await devtools.send('Tracing.start', {
    transferMode: 'ReportEvents',
    traceConfig: { includedCategories: ['devtools.timeline'] },
  })
  await act()
  const complete = new Promise<void>((done) => {
    devtools.once('Tracing.tracingComplete', () => {
      done()
    })
  })
  await devtools.send('Tracing.end')
  await complete
  return counts
}
