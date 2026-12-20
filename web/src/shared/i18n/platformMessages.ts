import { platformIntegrationMessages } from '@/shared/i18n/platformIntegrationMessages.ts'
import { shellScopeMessages } from '@/shared/i18n/shellScopeMessages.ts'

export const platformMessages = {
  en: {
    modules: {
      planning: 'Spaces',
      sessions: 'Sessions',
      analytics: 'Analytics',
      decisions: 'Agent decisions',
      volumes: 'Volumes',
      improvements: 'Improvements',
      skills: 'Skills',
      memory: 'Memory',
      settings: 'Settings',
    },
    navigation: {
      groups: {
        work: 'Work',
        understand: 'Understand',
        capabilities: 'Capabilities',
        system: 'System',
      },
    },
    scope: shellScopeMessages.en.scope,
    bindings: {
      mapped: 'Mapped',
      missing: 'Not found',
      unbound: 'Unbound',
      unavailable: 'Unavailable',
    },
    states: {
      'loading': 'Loading',
      'ready': 'Ready',
      'empty': 'Nothing here yet',
      'error': 'Could not load this view',
      'unavailable': 'Unavailable',
      'permission-denied': 'Permission denied',
      'degraded': 'Showing previously loaded data',
      'refreshing': 'Refreshing…',
      'contractInvalidDetail':
        'This build cannot read the response from the local service. Update or restart Valkama, then retry.',
    },
    failures: {
      contractInvalid:
        'This build cannot read the local service response. Restart or update Valkama, then retry.',
      dependencyUnavailable: 'The local dependency for this view is unavailable.',
      mutationFailed: 'The change was not saved. Retry when the local service reconnects.',
      notFound: 'There is no such record: it was deleted, or the address points elsewhere.',
      permissionDenied: 'The local service denied this request.',
      requestFailed: 'The local service did not complete the request.',
      requestTimeout:
        'The local service did not respond in time. Check that Valkama is running, then retry.',
      sessionFeedFailed: 'Session activity could not be loaded.',
      sessionsRequestFailed: 'Sessions could not be loaded.',
      streamDisconnected: 'Live session updates were interrupted.',
      viewDownloadFailed:
        'This part of the interface did not download. Retry; after a Valkama update, reload the window.',
      unknown: 'The request failed (technical code: {code}).',
    },
    actions: {
      retry: 'Retry',
      cancel: 'Cancel',
      expand: 'Show all',
      collapse: 'Show less',
      // Named by the server, not by any call site here: the Kernel builds
      // `platform.actions.<permission_id>` from the adapter's declared
      // permissions, so a reachability scan over this repository cannot see them.
      relation: { attach: 'Attach', remove: 'Remove' },
      resource: { open: 'Open' },
    },
    route: {
      unknown: 'Section “{module}” not found. Choose a section in the navigation.',
      unavailable: 'The “{module}” module cannot open this address in the current scope.',
      invalid: 'That choice cannot be opened in this section.',
      notFound: 'Section not found: there is nothing at this address in Valkama.',
      lostTitle: 'Section not found',
      stateDropped:
        'The view settings in the address could not be read and were reset; the section opened as usual.',
      queryDropped:
        'Part of the address could not be read and was dropped; the section opened without it.',
    },
    planning: shellScopeMessages.en.planning,
    sessionsScope: {
      projectNote:
        'Sessions are shown for the whole agent fleet. A per-project session view is not available yet.',
      showGlobal: 'Show all sessions',
    },
    improvementsScope: {
      projectNote:
        'Improvements are managed at the Global level for now. A per-project view is not available yet.',
      showGlobal: 'Show all improvements',
    },
    coreWrites: {
      primaryOwnerRequired:
        'Core card changes are unavailable here. They are enabled only when this exact board is confirmed as the writable primary store; attached data stores remain read-only.',
    },
    activity: {
      primaryBindingRequired:
        'This activity entry has no data-scope identity. It can open only through one exact primary-store binding.',
    },
    integrations: platformIntegrationMessages.en.integrations,
  },
  ru: {
    modules: {
      planning: 'Пространства',
      sessions: 'Сессии',
      analytics: 'Аналитика',
      decisions: 'Решения агентов',
      volumes: 'Объёмы',
      improvements: 'Улучшения',
      skills: 'Навыки',
      memory: 'Память',
      settings: 'Настройки',
    },
    navigation: {
      groups: {
        work: 'Работа',
        understand: 'Анализ',
        capabilities: 'Возможности',
        system: 'Система',
      },
    },
    scope: shellScopeMessages.ru.scope,
    bindings: {
      mapped: 'Связан',
      missing: 'Не найден',
      unbound: 'Не связан',
      unavailable: 'Недоступен',
    },
    states: {
      'loading': 'Загрузка',
      'ready': 'Готово',
      'empty': 'Здесь пока пусто',
      'error': 'Не удалось загрузить представление',
      'unavailable': 'Недоступно',
      'permission-denied': 'Доступ запрещён',
      'degraded': 'Показаны ранее полученные данные',
      'refreshing': 'Обновление…',
      'contractInvalidDetail':
        'Эта сборка не может прочитать ответ локального сервиса. Обновите или перезапустите Valkama и повторите.',
    },
    failures: {
      contractInvalid:
        'Эта сборка не может прочитать ответ локального сервиса. Перезапустите или обновите Valkama и повторите.',
      dependencyUnavailable: 'Локальная зависимость этого представления недоступна.',
      mutationFailed: 'Изменение не сохранено. Повторите после подключения локального сервиса.',
      notFound: 'Такой записи нет: её удалили или адрес указывает не туда.',
      permissionDenied: 'Локальный сервис отклонил этот запрос.',
      requestFailed: 'Локальный сервис не завершил запрос.',
      requestTimeout:
        'Локальный сервис не ответил вовремя. Проверьте, что Valkama запущен, и повторите.',
      sessionFeedFailed: 'Не удалось загрузить активность сессии.',
      sessionsRequestFailed: 'Не удалось загрузить сессии.',
      streamDisconnected: 'Поток обновлений сессий прерван.',
      viewDownloadFailed:
        'Эта часть интерфейса не загрузилась. Повторите; после обновления Valkama перезагрузите окно.',
      unknown: 'Запрос завершился ошибкой (технический код: {code}).',
    },
    actions: {
      retry: 'Повторить',
      cancel: 'Отмена',
      expand: 'Показать полностью',
      collapse: 'Свернуть',
      // Named by the server, not by any call site here: the Kernel builds
      // `platform.actions.<permission_id>` from the adapter's declared
      // permissions, so a reachability scan over this repository cannot see them.
      relation: { attach: 'Привязать', remove: 'Удалить' },
      resource: { open: 'Открыть' },
    },
    route: {
      unknown: 'Раздел «{module}» не найден. Выберите раздел в навигации.',
      unavailable: 'Раздел «{module}» не может открыть этот адрес в текущей рабочей области.',
      invalid: 'Этот выбор нельзя открыть в текущем разделе.',
      notFound: 'Раздел не найден: по этому адресу в Valkama ничего нет.',
      lostTitle: 'Раздел не найден',
      stateDropped: 'Настройки вида в адресе не прочитаны и сброшены — раздел открыт как обычно.',
      queryDropped: 'Часть адреса не прочитана и отброшена — раздел открыт без неё.',
    },
    planning: shellScopeMessages.ru.planning,
    sessionsScope: {
      projectNote:
        'Сессии показываются по всему парку агентов. Отдельного просмотра сессий проекта пока нет.',
      showGlobal: 'Показать все сессии',
    },
    improvementsScope: {
      projectNote:
        'Улучшения пока ведутся на глобальном уровне. Отдельного просмотра для проекта нет.',
      showGlobal: 'Показать все улучшения',
    },
    coreWrites: {
      primaryOwnerRequired:
        'Изменения карточек ядра здесь недоступны. Они включаются, только когда эта точная доска подтверждена как основное хранилище с правом записи; подключённые хранилища остаются только для чтения.',
    },
    activity: {
      primaryBindingRequired:
        'В этой записи активности нет идентификатора области данных. Её можно открыть только через одну точную привязку основного хранилища.',
    },
    integrations: platformIntegrationMessages.ru.integrations,
  },
} as const
