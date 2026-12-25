import { platformIntegrationMessages } from '@/shared/i18n/platformIntegrationMessages.ts'
import { shellScopeMessages } from '@/shared/i18n/shellScopeMessages.ts'

export const platformMessages = {
  en: {
    modules: {
      planning: 'Home',
      analytics: 'Analytics',
      decisions: 'Agent decisions',
      volumes: 'Volumes',
      memory: 'Memory',
      settings: 'Settings',
    },
    scope: shellScopeMessages.en.scope,
    bindings: {
      missing: 'Not found',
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
      expand: 'Show all',
      collapse: 'Show less',
      /** The way to the rest of a list, and back where it folds again. */
      showAll: 'Show all {count}',
      showFewer: 'Show fewer',
      // Named by the server, not by any call site here: the Kernel builds
      // `platform.actions.<permission_id>` from the adapter's declared
      // permissions, so a reachability scan over this repository cannot see them.
      relation: { attach: 'Attach' },
    },
    route: {
      unknown: 'Section “{module}” not found. Choose a section in the navigation.',
      unavailable: 'The “{module}” section cannot open this address in the chosen space.',
      notFound: 'Section not found: there is nothing at this address in Valkama.',
      lostTitle: 'Section not found',
      stateDropped:
        'The view settings in the address could not be read and were reset; the section opened as usual.',
      queryDropped:
        'Part of the address could not be read and was dropped; the section opened without it.',
    },
    planning: shellScopeMessages.en.planning,
    coreWrites: {
      primaryOwnerRequired:
        'Tasks are read-only here. They can be changed in the primary store; an attached store is open for reading only.',
    },
    integrations: platformIntegrationMessages.en.integrations,
  },
  ru: {
    modules: {
      planning: 'Главная',
      analytics: 'Аналитика',
      decisions: 'Решения агентов',
      volumes: 'Объёмы',
      memory: 'Память',
      settings: 'Настройки',
    },
    scope: shellScopeMessages.ru.scope,
    bindings: {
      missing: 'Не найден',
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
      expand: 'Показать полностью',
      collapse: 'Свернуть',
      showAll: 'Показать все {count}',
      showFewer: 'Свернуть',
      // Named by the server, not by any call site here: the Kernel builds
      // `platform.actions.<permission_id>` from the adapter's declared
      // permissions, so a reachability scan over this repository cannot see them.
      relation: { attach: 'Привязать' },
    },
    route: {
      unknown: 'Раздел «{module}» не найден. Выберите раздел в навигации.',
      unavailable: 'Раздел «{module}» не открывает этот адрес в выбранном пространстве.',
      notFound: 'Раздел не найден: по этому адресу в Valkama ничего нет.',
      lostTitle: 'Раздел не найден',
      stateDropped: 'Настройки вида в адресе не прочитаны и сброшены — раздел открыт как обычно.',
      queryDropped: 'Часть адреса не прочитана и отброшена — раздел открыт без неё.',
    },
    planning: shellScopeMessages.ru.planning,
    coreWrites: {
      primaryOwnerRequired:
        'Здесь задачи можно только читать. Менять их можно в основном хранилище, подключённое открыто только для чтения.',
    },
    integrations: platformIntegrationMessages.ru.integrations,
  },
} as const
