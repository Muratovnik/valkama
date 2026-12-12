/* The copy of the Settings page itself; its groups with their own file keep their words there. */

import { accountAliasMessages } from '@/shared/i18n/accountAliasMessages.ts'
import { kindColorMessages } from '@/shared/i18n/kindColorMessages.ts'
import { participationMessages } from '@/shared/i18n/participationMessages.ts'
import { scopedSettingMessages } from '@/shared/i18n/scopedSettingMessages.ts'

export const settingsMessages = {
  en: {
    settings: {
      title: 'Valkama settings',
      sectionLabel: 'Settings section',
      section: {
        general: 'General',
        participation: 'Participation',
        diagnostics: 'Diagnostics',
      },
      interface: 'Interface',
      system: 'System',
      languageHint: 'Applies to the entire Valkama interface on this device.',
      executionTab: {
        label: 'Execution tab on a card',
        hint: 'Start agents from this tab. Hiding it leaves running agents active.',
        on: 'On',
        off: 'Off',
      },
      agentProgress: {
        label: 'Subagent tool activity',
        hint: 'Show recent tool names and descriptions from local journals on the Agents tab. Descriptions can contain private information.',
        on: 'On',
        off: 'Off',
      },
      stateNames: {
        label: 'State names',
        hint: 'Only default state names are translated. Agents and the API use the original names.',
        translated: 'Translated',
        workflow: 'As in the workflow',
      },
      quotaPoll: {
        title: 'Subscription quota',
        label: 'Poll the usage endpoint for the quota',
        hint: "Off by default. While on, Valkama asks the usage endpoint for the quota of the account Claude Code is signed in to on this machine, with that sign-in. The endpoint is undocumented, and Anthropic's terms do not explicitly permit this use: switch it on only if you accept that.",
        on: 'On',
        off: 'Off',
        loadFailed: 'Could not read the quota settings.',
        saveFailed: 'Not saved: {reason}',
      },
      kindColors: kindColorMessages.en,
      accountAliases: accountAliasMessages.en,
      scoped: scopedSettingMessages.en,
      participation: participationMessages.en,
      searchOptions: 'Search options',
      noOptions: 'No matching options',
      diagnostics: {
        needsAttention: 'Needs attention',
        openQuota: 'Open quota poll settings',
        returnCheck: 'Return to diagnostics and check again',
        passed: 'Passed checks',
      },
    },
  },
  ru: {
    settings: {
      title: 'Настройки Valkama',
      sectionLabel: 'Раздел настроек',
      section: {
        general: 'Общие',
        participation: 'Участие',
        diagnostics: 'Диагностика',
      },
      interface: 'Интерфейс',
      system: 'Система',
      languageHint: 'Применяется ко всему интерфейсу Valkama на этом устройстве.',
      executionTab: {
        label: 'Вкладка «Исполнение» в карточке',
        hint: 'Позволяет запускать агента из задачи. Если скрыть вкладку, запущенные агенты продолжат работу.',
        on: 'Включена',
        off: 'Выключена',
      },
      agentProgress: {
        label: 'Действия субагентов',
        hint: 'Показывать на вкладке «Агенты» названия и описания последних вызовов инструментов из локальных журналов. Описания могут содержать личные данные.',
        on: 'Включены',
        off: 'Выключены',
      },
      stateNames: {
        label: 'Названия состояний',
        hint: 'Переводятся только стандартные названия. Агенты и API видят исходные названия.',
        translated: 'Перевод',
        workflow: 'Как в процессе',
      },
      quotaPoll: {
        title: 'Квота подписки',
        label: 'Опрашивать эндпоинт использования о квоте',
        hint: 'По умолчанию выключено. Когда включено, Valkama запрашивает у эндпоинта использования квоту аккаунта, под которым на этой машине выполнен вход в Claude Code, с этим входом. Эндпоинт не документирован, и условия Anthropic явно не разрешают такое использование: включайте, только если вы с этим согласны.',
        on: 'Включено',
        off: 'Выключено',
        loadFailed: 'Не удалось прочитать настройки квоты.',
        saveFailed: 'Не сохранено: {reason}',
      },
      kindColors: kindColorMessages.ru,
      accountAliases: accountAliasMessages.ru,
      scoped: scopedSettingMessages.ru,
      participation: participationMessages.ru,
      searchOptions: 'Поиск по вариантам',
      noOptions: 'Подходящих вариантов нет',
      diagnostics: {
        needsAttention: 'Требует внимания',
        openQuota: 'Открыть настройку опроса квоты',
        returnCheck: 'Вернуться в диагностику и проверить снова',
        passed: 'Успешные проверки',
      },
    },
  },
} as const
