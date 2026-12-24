/* The copy of the Settings page itself; its groups with their own file keep their words there. */

import { accountAliasMessages } from '@/shared/i18n/accountAliasMessages.ts'
import { backgroundMessages } from '@/shared/i18n/backgroundMessages.ts'
import { kindColorMessages } from '@/shared/i18n/kindColorMessages.ts'
import { modelPriceMessages } from '@/shared/i18n/modelPriceMessages.ts'
import { participationMessages } from '@/shared/i18n/participationMessages.ts'
import { scopedSettingMessages } from '@/shared/i18n/scopedSettingMessages.ts'

export const settingsMessages = {
  en: {
    settings: {
      title: 'Valkama settings',
      sectionLabel: 'Settings section',
      section: {
        general: 'General',
        alerts: 'Notifications',
        accounts: 'Accounts and quota',
        prices: 'Model prices',
        participation: 'Participation',
        diagnostics: 'Diagnostics',
      },
      interface: 'Interface',
      defaultValue: 'Default: {value}',
      savedChoice: 'Saved: {value}',
      scope: {
        client: 'This browser or app',
        installation: 'This Valkama installation',
      },
      system: 'System',
      languageHint:
        'Changes the interface in this browser or app and the language of future Windows notifications for all Valkama windows.',
      executionTab: {
        label: 'Execution tab on a card',
        hint: 'Start agents from this tab. Hiding it leaves running agents active.',
        on: 'On',
        off: 'Off',
      },
      agentProgress: {
        label: 'Subagent tool activity',
        hint: 'Show recent tool names and descriptions from local journals on a card’s Agents tab and in the list of a conversation’s agents. Descriptions can contain private information.',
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
        label: 'Check the Claude Code quota automatically',
        hint: "Valkama uses this machine’s Claude Code sign-in to ask api.anthropic.com for the account’s quota. Usually it checks about every 5 minutes while you work and every 15 minutes otherwise. The endpoint is undocumented, and Anthropic's terms do not explicitly permit this use.",
        on: 'On',
        off: 'Off',
        loadFailed: 'Could not read the quota settings.',
        saveFailed: 'Not saved: {reason}',
      },
      background: backgroundMessages.en,
      kindColors: kindColorMessages.en,
      accountAliases: accountAliasMessages.en,
      prices: modelPriceMessages.en,
      scoped: scopedSettingMessages.en,
      participation: participationMessages.en,
      searchOptions: 'Search options',
      noOptions: 'No matching options',
      diagnostics: {
        needsAttention: 'Needs attention',
        openQuota: 'Open quota poll settings',
        openPrices: 'Open model prices',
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
        alerts: 'Оповещения',
        accounts: 'Аккаунты и квота',
        prices: 'Цены моделей',
        participation: 'Участие',
        diagnostics: 'Диагностика',
      },
      interface: 'Интерфейс',
      defaultValue: 'По умолчанию: {value}',
      savedChoice: 'Сохранено: {value}',
      scope: {
        client: 'Этот браузер или приложение',
        installation: 'Эта установка Valkama',
      },
      system: 'Система',
      languageHint:
        'Меняет язык интерфейса в этом браузере или приложении. Для новых оповещений Windows язык общий у всех окон Valkama.',
      executionTab: {
        label: 'Вкладка «Исполнение» в карточке',
        hint: 'Позволяет запускать агента из задачи. Если скрыть вкладку, запущенные агенты продолжат работу.',
        on: 'Включена',
        off: 'Выключена',
      },
      agentProgress: {
        label: 'Действия субагентов',
        hint: 'Показывать на вкладке «Агенты» карточки и в списке агентов беседы названия и описания последних вызовов из локальных журналов. Описания могут содержать личные данные.',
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
        label: 'Проверять квоту Claude Code автоматически',
        hint: 'Valkama использует вход в Claude Code на этой машине, чтобы запросить квоту аккаунта у api.anthropic.com. Обычно запросы идут примерно раз в 5 минут во время работы и раз в 15 минут в остальное время. Эндпоинт не документирован, и условия Anthropic явно не разрешают такое использование.',
        on: 'Включено',
        off: 'Выключено',
        loadFailed: 'Не удалось прочитать настройки квоты.',
        saveFailed: 'Не сохранено: {reason}',
      },
      background: backgroundMessages.ru,
      kindColors: kindColorMessages.ru,
      accountAliases: accountAliasMessages.ru,
      prices: modelPriceMessages.ru,
      scoped: scopedSettingMessages.ru,
      participation: participationMessages.ru,
      searchOptions: 'Поиск по вариантам',
      noOptions: 'Подходящих вариантов нет',
      diagnostics: {
        needsAttention: 'Требует внимания',
        openQuota: 'Открыть настройку опроса квоты',
        openPrices: 'Открыть цены моделей',
        returnCheck: 'Вернуться в диагностику и проверить снова',
        passed: 'Успешные проверки',
      },
    },
  },
} as const
