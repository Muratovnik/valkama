import { nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useStorage } from '@vueuse/core'

import { deviceToken } from '@/shared/lib/deviceToken.ts'
import { listOrder, orderStorage } from '@/shared/lib/listOrder.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { useUndoNotice } from '@/shared/lib/undoNotice.ts'
import { listOrderActions, ORDER_KEYS, orderStep } from '@/shared/ui/listOrderActions.ts'

/**
 * A section keeps its own order. New arrivals follow the ordered rows in
 * their usual order. A briefly missing row keeps its slot on the next move.
 */
export function useNavOrder() {
  const { t } = useI18n()
  const sayUndoable = useUndoNotice()
  const announcement = ref('')
  const stored = useStorage<Record<string, string[]>>(
    'valkama-nav-order',
    {},
    undefined,
    orderStorage,
  )

  function arrange<T>(scope: string, rows: readonly T[], identify: (row: T) => string) {
    const bucket = deviceToken(scope)
    const saved: unknown = stored.value?.[bucket]
    const keys = rows.map((row) => deviceToken(identify(row)))
    const { indices, order, available, hasOrder, merge } = listOrder(keys, saved)
    const sorted = indices.map((index) => rows[index])
    const sequence = order.join('.')

    function controls(index: number, label: string, reveal?: () => void) {
      function move(to: number | null) {
        const key = order[index]
        if (!key || !available) return
        let position: number
        const next = { ...stored.value }
        if (to === null) {
          const own = next[bucket]
          delete next[bucket]
          position = indices[index]
          sayUndoable(t('liveWork.orderReset'), () => {
            if (own) stored.value = { ...stored.value, [bucket]: own }
          })
        } else {
          if (to < 0 || to === index || to >= order.length) return
          const moved = order.slice()
          moved.splice(index, 1)
          moved.splice(to, 0, key)
          next[bucket] = merge(moved)
          position = to
        }
        reveal?.()
        stored.value = next
        announcement.value = t('liveWork.position', {
          name: label,
          position: position + 1,
          total: order.length,
        })
      }

      function shortcut(event: KeyboardEvent) {
        const step = orderStep(event)
        if (!step) return
        const from = event.currentTarget
        move(index + step)
        if (from instanceof HTMLElement) void nextTick(() => placeFocus(from))
      }

      const actions =
        !available || (order.length < 2 && !hasOrder)
          ? []
          : listOrderActions(index, order.length, {
              up: t('liveWork.up'),
              down: t('liveWork.down'),
              note: t('liveWork.orderKeys'),
              reset: t('liveWork.resetOrder'),
              canReset: hasOrder,
              move,
            })
      const shortcuts = actions.length ? ORDER_KEYS : undefined
      const drag = available && order.length > 1 ? { bucket, index, sequence, move } : undefined
      return { actions, shortcut, keys: shortcuts, drag }
    }

    return { rows: sorted, controls }
  }
  return { arrange, announcement }
}
