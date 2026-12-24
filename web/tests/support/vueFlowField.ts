import { ref } from 'vue'

import { vi } from 'vitest'

/**
 * What `useVueFlow` answers in a component test of the graph, where no camera is drawn: a field of
 * the size given, a viewport the test moves, and every hook of Vue Flow's the graph asks for. It is
 * the one double of them, so a hook the graph starts to use is added here alone:
 *
 *   const flow = vueFlowField({ width: 1200, height: 680 })
 *   vi.mock('@vue-flow/core', async (original) => ({
 *     ...(await original<typeof import('@vue-flow/core')>()),
 *     useVueFlow: () => flow,
 *   }))
 *
 * `setViewport` only answers: a test whose camera is to stand where it is put gives it an
 * implementation that moves `viewport`.
 */
export const vueFlowField = (size: { height: number; width: number }) => ({
  dimensions: ref(size),
  viewport: ref({ x: 0, y: 0, zoom: 1 }),
  minZoom: ref(0.01),
  maxZoom: ref(1.45),
  viewportRef: ref(null),
  vueFlowRef: ref(null),
  fitView: vi.fn<(options?: unknown) => Promise<boolean>>().mockResolvedValue(true),
  setViewport: vi
    .fn<(target: { x: number; y: number; zoom: number }, options?: unknown) => Promise<boolean>>()
    .mockResolvedValue(true),
  onMoveStart: vi.fn(),
})
