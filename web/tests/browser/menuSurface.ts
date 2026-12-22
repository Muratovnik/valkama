/**
 * The harness page for the menu primitive (`VMenu`): a control before it, the menu with an
 * action, a setting and a choice of three, a control after it, and a line that says what was
 * chosen last.
 *
 * `entries=<n>` in the address adds n actions after those, `Entry 1` to `Entry n`: a menu
 * longer than the window. `place=low` stands the trigger near the window's foot, where the room
 * is above it.
 */
import { defineComponent, h, ref } from 'vue'

import type { MenuEntry } from '@/shared/ui/menuEntries.ts'
import TooltipHost from '@/shared/ui/TooltipHost.vue'
import VMenu from '@/shared/ui/VMenu.vue'

/** The harness stood against the window's foot, its trigger 80px above it. */
const LOW = { position: 'fixed', left: '24px', bottom: '80px' } as const

export const MenuSurface = defineComponent({
  setup() {
    const asked = new URLSearchParams(location.search)
    const more = Number(asked.get('entries') ?? 0)
    const low = asked.get('place') === 'low'
    const said = ref('')
    const pinned = ref(false)
    const grouping = ref('none')
    const entries = (): MenuEntry[] => [
      {
        kind: 'action',
        key: 'copy',
        label: 'Copy link',
        icon: 'link',
        select: () => {
          said.value = 'copy'
        },
      },
      {
        kind: 'toggle',
        key: 'pin',
        label: 'Pin to Work',
        icon: 'pin',
        checked: pinned.value,
        select: (on) => {
          pinned.value = on
          said.value = `pin ${on}`
        },
      },
      {
        kind: 'choice',
        key: 'group',
        label: 'Group by',
        value: grouping.value,
        options: [
          { value: 'none', label: 'Nothing' },
          { value: 'goal', label: 'Goal' },
          { value: 'state', label: 'State' },
        ],
        select: (value) => {
          grouping.value = value
          said.value = `group ${value}`
        },
      },
      ...Array.from({ length: more }, (_, index): MenuEntry => {
        const label = `Entry ${index + 1}`
        return {
          kind: 'action',
          key: label,
          label,
          select: () => {
            said.value = label
          },
        }
      }),
    ]
    return () =>
      h('main', { class: 'menu-harness', style: low ? LOW : undefined }, [
        h('button', { class: 'menu-before', type: 'button' }, 'Before'),
        h(VMenu, { label: 'More', entries: entries() }),
        h('button', { type: 'button' }, 'After'),
        h('output', { class: 'menu-said' }, said.value),
        h(TooltipHost),
      ])
  },
})
