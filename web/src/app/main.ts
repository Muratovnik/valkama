import { createPinia } from 'pinia'
/**
 * Application entry.
 *
 * `src` is laid out in Feature-Sliced Design layers — app, pages, widgets,
 * features, entities, shared — and a file imports only from a layer below its
 * own. `.agents/rules/web-architecture.md` holds the grammar, and
 * `npm run check:ui-system` holds the imports to it.
 */
import { createApp } from 'vue'

import App from '@/app/App.vue'
import '@fontsource-variable/inter'

import { router } from '@/app/router.ts'

import { limitsPageAddress } from '@/shared/api/limitsPage.ts'
import { i18n } from '@/shared/i18n/index'
import { keepFocus } from '@/shared/lib/focusKept.ts'
import { quietFocusAfterPress } from '@/shared/lib/pressFocus.ts'
import { overlaySurface } from '@/shared/ui/overlayStack.ts'
import '@/app/styles/index.css'

quietFocusAfterPress()
/** The view on show: the surface on top, else the active tab's panel, else the whole workspace. */
keepFocus(
  () =>
    overlaySurface() ??
    document.querySelector<HTMLElement>('[data-workspace-panel][data-workspace-active="true"]') ??
    document.querySelector<HTMLElement>('#main-content'),
)
document.documentElement.lang = i18n.global.locale.value

/** The limits page stands alone, with none of the workspace's shell or its streams around it. */
async function mountLimits(mini: boolean) {
  const { default: LimitsView } = await import('@/pages/analytics/LimitsView.vue')
  createApp(LimitsView, { mini }).use(createPinia()).use(i18n).mount('#app')
}

const limits = limitsPageAddress(new URL(location.href))
if (limits) void mountLimits(limits === 'mini')
else createApp(App).use(createPinia()).use(router).use(i18n).mount('#app')
