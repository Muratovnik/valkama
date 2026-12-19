import { nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useStorage } from '@vueuse/core'

import { listOrder, orderStorage } from '@/shared/lib/listOrder.ts'
import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import { listOrderActions } from '@/shared/ui/listOrderActions.ts'

// Keep only order hints on the device, never titles, folders or session ids.
// The hash is for ordering only. Opening a row always uses its full target.
function token(value: string) {
  let hash = 0xcb_f2_9c_e4_84_22_23_25n
  for (const byte of new TextEncoder().encode(value))
    hash = BigInt.asUintN(64, (hash ^ BigInt(byte)) * 0x1_00_00_00_01_b3n)
  return hash.toString(36)
}

/**
 * A section keeps its own order. New arrivals follow the ordered rows in
 * their usual order. A briefly missing row keeps its slot on the next move.
 * The live queue is never a destination for these operations.
 */
export function useNavOrder() {
  const { t } = useI18n()
  const announcement = ref('')
  const stored = useStorage<Record<string, string[]>>(
    'valkama-nav-order',
    {},
    undefined,
    orderStorage,
  )

  function arrange<T>(scope: string, rows: readonly T[], identify: (row: T) => string) {
    const bucket = token(scope)
    const saved: unknown = stored.value?.[bucket]
    const keys = rows.map((row) => token(identify(row)))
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
          delete next[bucket]
          position = indices[index]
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
        if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey || event.isComposing)
          return
        if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
        event.preventDefault()
        const from = event.currentTarget
        move(index + (event.key === 'ArrowUp' ? -1 : 1))
        if (from instanceof HTMLElement) void nextTick(() => placeFocus(from))
      }

      const actions =
        !available || (order.length < 2 && !hasOrder)
          ? []
          : listOrderActions(index, order.length, {
              up: t('liveWork.up'),
              down: t('liveWork.down'),
              reset: t('liveWork.resetOrder'),
              canReset: hasOrder,
              move,
            })
      if (actions.length)
        actions.unshift({ key: 'order-keys', kind: 'note', label: t('liveWork.orderKeys') })
      const shortcuts = actions.length ? 'Alt+Shift+ArrowUp Alt+Shift+ArrowDown' : undefined
      const drag = available && order.length > 1 ? { bucket, index, sequence, move } : undefined
      return {
        actions,
        shortcut,
        keys: shortcuts,
        drag,
        target: drag && { 'data-nav-order': bucket, 'data-nav-index': index },
      }
    }

    return { rows: sorted, controls }
  }
  return { arrange, announcement }
}
