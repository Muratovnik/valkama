import { nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useStorage } from '@vueuse/core'

import { placeFocus } from '@/shared/lib/scriptedFocus.ts'
import type { MenuEntry } from '@/shared/ui/menuEntries.ts'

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
  const stored = useStorage<Record<string, string[]>>('valkama-nav-order', {}, undefined, {
    writeDefaults: false,
    onError() {
      // The order still works for the life of the page without browser storage.
    },
  })

  function arrange<T>(scope: string, rows: readonly T[], identify: (row: T) => string) {
    const bucket = token(scope)
    const saved: unknown = stored.value?.[bucket]
    const prior = Array.isArray(saved)
      ? [...new Set(saved.filter((item): item is string => typeof item === 'string'))]
      : []
    const rank = new Map(prior.map((key, index) => [key, index]))
    const entries = rows.map((row) => ({ row, key: token(identify(row)) }))
    const present = new Set(entries.map(({ key }) => key))
    const available = present.size === rows.length
    const sorted = available
      ? entries
          .slice()
          .sort((a, b) => (rank.get(a.key) ?? prior.length) - (rank.get(b.key) ?? prior.length))
      : entries
    const order = sorted.map(({ key }) => key)

    function controls(index: number, label: string, reveal?: () => void) {
      function move(to: number | null) {
        const key = order[index]
        if (!key || !available) return
        let position: number
        const next = { ...stored.value }
        if (to === null) {
          delete next[bucket]
          position = entries.findIndex((entry) => entry.key === key)
        } else {
          if (to < 0 || to === index || to >= order.length) return
          const moved = order.slice()
          moved.splice(index, 1)
          moved.splice(to, 0, key)
          let cursor = 0
          const merged = prior.map((id) => (present.has(id) ? moved[cursor++] : id))
          next[bucket] = [...merged, ...moved.slice(cursor)]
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

      const actions: MenuEntry[] =
        !available || (order.length < 2 && !prior.length)
          ? []
          : [
              { key: 'order-keys', kind: 'note', label: t('liveWork.orderKeys') },
              {
                key: 'order-up',
                kind: 'action',
                icon: 'arrow-up',
                label: t('liveWork.up'),
                disabled: index === 0,
                select: () => move(index - 1),
              },
              {
                key: 'order-down',
                kind: 'action',
                icon: 'arrow-down',
                label: t('liveWork.down'),
                disabled: index + 1 === order.length,
                select: () => move(index + 1),
              },
              {
                key: 'order-reset',
                kind: 'action',
                label: t('liveWork.resetOrder'),
                disabled: !prior.length,
                select: () => move(null),
              },
            ]
      const keys = actions.length ? 'Alt+Shift+ArrowUp Alt+Shift+ArrowDown' : undefined
      return { actions, shortcut, keys }
    }

    return { rows: sorted.map(({ row }) => row), controls }
  }
  return { arrange, announcement }
}
