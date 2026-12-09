/* The locale is intentionally a parity-checked catalogue, not executable logic. */

import { activityMessages } from '@/shared/i18n/activityMessages.ts'
import { alertMessages } from '@/shared/i18n/alertMessages.ts'
import { analyticsMessages } from '@/shared/i18n/analyticsMessages.ts'
import { boardMessages } from '@/shared/i18n/boardMessages.ts'
import { checklistCommentMessages } from '@/shared/i18n/checklistCommentMessages.ts'
import { commentStepsMessages } from '@/shared/i18n/commentStepsMessages.ts'
import { composedTextMessages } from '@/shared/i18n/composedTextMessages.ts'
import { connectionMessages } from '@/shared/i18n/connectionMessages.ts'
import { decisionPointMessages } from '@/shared/i18n/decisionPointMessages.ts'
import { decisionsMessages } from '@/shared/i18n/decisionsMessages.ts'
import { discussionThreadMessages } from '@/shared/i18n/discussionThreadMessages.ts'
import { doctorCommitMessages } from '@/shared/i18n/doctorCommitMessages.ts'
import { doctorDesktopMessages } from '@/shared/i18n/doctorDesktopMessages.ts'
import { doctorLoginMessages } from '@/shared/i18n/doctorLoginMessages.ts'
import { doctorProjectMessages } from '@/shared/i18n/doctorProjectMessages.ts'
import { doctorQuotaMessages } from '@/shared/i18n/doctorQuotaMessages.ts'
import { globalFinderMessages } from '@/shared/i18n/globalFinderMessages.ts'
import { graphEdgeLabelMessages } from '@/shared/i18n/graphEdgeLabelMessages.ts'
import { graphFrameMessages } from '@/shared/i18n/graphFrameMessages.ts'
import { inputRequestMessages } from '@/shared/i18n/inputRequestMessages.ts'
import { listFindMessages } from '@/shared/i18n/listFindMessages.ts'
import { liveWorkMessages } from '@/shared/i18n/liveWorkMessages.ts'
import { memoryProviderMessages } from '@/shared/i18n/memoryProviderMessages.ts'
import { mentionMessages } from '@/shared/i18n/mentionMessages.ts'
import { openMessages } from '@/shared/i18n/openMessages.ts'
import { pastedImageMessages } from '@/shared/i18n/pastedImageMessages.ts'
/* Русский каталог; tests/i18n.test.ts проверяет совпадение ключей. */
import { platformIntegrationMessages } from '@/shared/i18n/platformIntegrationMessages.ts'
import { richTextMessages } from '@/shared/i18n/richTextMessages.ts'
import { settingsMessages } from '@/shared/i18n/settingsMessages.ts'
import { shellScopeMessages } from '@/shared/i18n/shellScopeMessages.ts'
import { spaceWindowMessages } from '@/shared/i18n/spaceWindowMessages.ts'
import { timeMessages } from '@/shared/i18n/timeMessages.ts'
import { treeRowMessages } from '@/shared/i18n/treeRowMessages.ts'
import { viewMenuMessages } from '@/shared/i18n/viewMenuMessages.ts'
import { volumesMessages } from '@/shared/i18n/volumesMessages.ts'
import { workFilterMessages } from '@/shared/i18n/workFilterMessages.ts'
import { workItemAgentMessages } from '@/shared/i18n/workItemAgentMessages.ts'
import { workItemChainMessages } from '@/shared/i18n/workItemChainMessages.ts'
import { workItemClosingMessages } from '@/shared/i18n/workItemClosingMessages.ts'
import { workItemComposeMessages } from '@/shared/i18n/workItemComposeMessages.ts'
import { workItemDividingMessages } from '@/shared/i18n/workItemDividingMessages.ts'
import { workItemFacetMessages } from '@/shared/i18n/workItemFacetMessages.ts'
import { workItemFactMessages } from '@/shared/i18n/workItemFactMessages.ts'
import { workItemHeadMessages } from '@/shared/i18n/workItemHeadMessages.ts'
import { workItemLinkMessages } from '@/shared/i18n/workItemLinkMessages.ts'
import { workItemNextStepMessages } from '@/shared/i18n/workItemNextStepMessages.ts'
import { workItemPreviewMessages } from '@/shared/i18n/workItemPreviewMessages.ts'
import { workItemUsageMessages } from '@/shared/i18n/workItemUsageMessages.ts'
import { workItemWatchMessages } from '@/shared/i18n/workItemWatchMessages.ts'

export const ru = {
  workItemLink: workItemLinkMessages.ru.workItemLink,
  compose: workItemComposeMessages.ru.compose,
  history: activityMessages.ru.history,
  alerts: alertMessages.ru.alerts,
  open: openMessages.ru.open,
  time: timeMessages.ru.time,
  tree: treeRowMessages.ru.tree,
  checklistComment: checklistCommentMessages.ru.checklistComment,
  threads: discussionThreadMessages.ru.threads,
  mentions: mentionMessages.ru.mentions,
  commentSteps: commentStepsMessages.ru.commentSteps,
  finder: globalFinderMessages.ru.finder,
  spaceWindow: spaceWindowMessages.ru.spaceWindow,
  requests: inputRequestMessages.ru.requests,
  editor: richTextMessages.ru.editor,
  textLinks: richTextMessages.ru.textLinks,
  textFrames: richTextMessages.ru.textFrames,
  documentLinks: richTextMessages.ru.documentLinks,
  pastedImages: pastedImageMessages.ru.pastedImages,
  ...connectionMessages.ru,
  liveWork: liveWorkMessages.ru.liveWork,
  commits: workItemFactMessages.ru.commits,
  analytics: analyticsMessages.ru.analytics,
  decisions: decisionsMessages.ru,
  decisionPoints: decisionPointMessages.ru,
  composed: composedTextMessages.ru,
  volumes: volumesMessages.ru,
  app: {
    title: 'Valkama',
  },
  modules: {
    label: 'Разделы продукта',
    planning: 'Работа',
    sessions: 'Сессии',
    improvements: 'Улучшения',
    analytics: 'Аналитика',
    settings: 'Настройки',
    skills: 'Навыки',
    memory: 'Память',
    unavailable:
      'Реестр разделов Valkama недоступен. Обновите страницу после переподключения локального сервиса.',
  },
  platform: {
    modules: {
      planning: 'Работа',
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
      'degraded': 'Показаны неполные данные',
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
  accessibility: {
    skipToContent: 'Перейти к основному содержимому',
  },
  notice: {
    dismiss: 'Закрыть уведомление',
  },
  navigation: {
    home: 'К разделу «Работа»',
    resize: 'Ширина навигации',
  },
  language: {
    label: 'Язык',
    en: 'English',
    ru: 'Русский',
  },
  status: {
    connecting: 'Подключение',
    live: 'Подключено',
    reconnecting: 'Переподключение',
  },
  refresh: {
    title: 'Обновить доски, активность и текущий вид сейчас',
    done: 'Данные доски обновлены',
  },
  composer: {
    cancel: 'Отмена',
  },
  graph: {
    claimedBy: 'Закреплено за',
    layoutLoading: 'Строим граф…',
    layoutFailed: 'Не удалось построить граф.',
    retry: 'Повторить',
    title: 'Граф работ',
    openOnly: 'Открытые · {count}',
    all: 'Все · {count}',
    frontier: 'Можно брать · {count}',
    rootMark: 'корень',
    rootLabel: 'корень цепочки',
    empty: 'В этом пространстве нет работы для проекции.',
    emptyOpen: 'Открытой работы нет — рисовать нечего.',
    showDone: 'Показать готовые · {count}',
    edgeBlocks: 'блокирует',
    edgeDiscovered: 'контекст',
    legendAhead: 'Впереди',
    edgeLive: 'работа идёт',
    // The dots that run along a line work goes on along, and the chevrons along every line, as the key names them.
    edgeFlow: 'по связи идёт работа',
    edgeChevron: 'направление связи',
    // A held block with no work going on, muted far out, as the key names it.
    legendHeldFill: 'взята, работа не идёт',
    // What each session's sign a card draws means, as the key names it.
    legendSign: {
      working: 'сессия работает над ней',
      asks: 'спрашивает человека посреди хода',
      waiting: 'ждёт: ход закончен',
      held: 'у сессии, сейчас не в работе',
      quiet: 'молчит больше суток',
    },
    zoom: 'Масштаб графа',
    zoomIn: 'Приблизить',
    zoomOut: 'Отдалить',
    zoomReset: 'Весь граф',
    zoomFloor:
      'На узком экране граф не уменьшается мельче, чем читаются карточки. Остальное — перетаскиванием.',
    options: 'Параметры и легенда графа',
    chainChip: 'Цепочка {reference} · {count}',
    chainExit: 'Выйти из цепочки {reference} и показать всё пространство',
    branchChip: 'Ветка {name}',
    branchExit: 'Снять выбор ветки {name} и показать всю цепочку',
    branchInvalid: 'Ссылка не называет ветку цепочки; показана вся цепочка.',
    chainInvalid: 'Ссылка не называет цепочку, которую можно прочитать; показано всё пространство.',
    chainNotHere: 'Задачи {reference} нет в этом пространстве. Показано всё пространство.',
    chainFailed: {
      missing:
        'Не удалось открыть цепочку {reference}: такой задачи нет. Показано всё пространство.',
      unreachable:
        'Не удалось открыть цепочку {reference}: сервер не отвечает. Показано всё пространство.',
      server:
        'Не удалось открыть цепочку {reference}: сервер ответил ошибкой. Показано всё пространство.',
    },
    chainDismiss: 'Закрыть',
    closed: 'Закрытые · {count}',
    closedToggle: 'Показывать закрытые задачи цепочки',
    frame: graphFrameMessages.ru.frame,
    edgeLabel: graphEdgeLabelMessages.ru.edgeLabel,
    live: {
      working: 'работает',
      asks: 'спрашивает',
      held: 'у сессии',
      waiting: 'ждёт',
      quiet: 'молчит с {since}',
    },
  },
  launch: {
    title: 'Запустить попытку',
    subtitle: 'Что принимает клиент, решает клиент; форма предлагает только это.',
    client: 'Клиент',
    clientUnavailable: '{client} — не установлен',
    clientDefault: 'по умолчанию у клиента',
    roleLabel: 'Роль',
    role: {
      executor: 'Исполнитель',
      orchestrator: 'Оркестратор',
    },
    environmentLabel: 'Где выполняется',
    environment: {
      workdir: 'Рабочая копия',
      worktree: 'Worktree Git',
      wsl: 'WSL',
    },
    model: 'Модель',
    effort: 'Усилие',
    effectLabel: 'Ожидаемый эффект',
    effect: {
      change_required: 'Изменение обязательно',
      no_change_acceptable: 'Отсутствие изменений допустимо',
      read_only_finding: 'Только вывод без изменений',
    },
    reviewLabel: 'Режим ревью',
    review: {
      none: 'Не ревью',
      decision_review: 'Ревью решения',
      acceptance_review: 'Приёмочное ревью',
      adversarial_review: 'Состязательное ревью',
    },
    branch: 'Ветка',
    branchHint: 'если пусто, worktree получит ветку по имени элемента',
    distro: 'Дистрибутив',
    distroHint: 'если пусто, используется дистрибутив по умолчанию',
    repo: 'Репозиторий',
    repoHint: 'каталог, в котором пойдёт сессия',
    prompt: 'Задача',
    promptHint: 'Зачем эта попытка. Контракт результата добавляется автоматически.',
    verdicts: 'Ревью обязано вернуть один из вердиктов: {verdicts}',
    advisoryExecutor:
      'У {client} нет ключа, отключающего делегирование, поэтому роль исполнителя здесь рекомендательная.',
    advisoryIdentity: 'Клиент сам создаёт идентификатор сессии — он станет известен после старта.',
    advisoryTelemetry: '{client} настраивает телеметрию своим конфигом, а не запуском.',
    start: 'Запустить',
  },
  health: {
    heading: 'Диагностика установки',
    recheck: 'Проверить снова',
    checking: 'Проверяем…',
    loadFailed: 'Не удалось получить отчёт о состоянии. Повторите проверку.',
    refreshFailed: 'Новую проверку завершить не удалось. Ниже остался предыдущий отчёт.',
    summary: 'Требуют внимания: {attention} · пройдено: {passed}',
    lastChecked: 'Проверено {at}',
    attention: 'Требует внимания',
    passedCount: 'Пройдено проверок: {count}',
    action: 'Что сделать',
    technical: 'Технические детали',
    technicalCode: 'Код',
    technicalDetail: 'Ответ проверки',
    technicalFix: 'Техническая рекомендация',
    allGood: 'Проблем нет',
    allGoodDetail: 'Все выполненные проверки пройдены.',
    overall: {
      ok: 'Всё в порядке',
      warn: 'Есть замечания',
      fail: 'Установка требует вмешательства',
      unknown: 'Не все проверки смогли ответить',
    },
    level: {
      installation: 'Установка',
      projects: 'Проекты',
      capabilities: 'Возможности',
      connections: 'Подключения',
    },
    findingFallback: {
      title: 'Диагностическая проверка',
      detail: 'Проверка вернула незнакомый результат.',
      fix: 'Откройте технические детали и исправьте указанную причину.',
    },
    finding: {
      'check-failed': {
        title: 'Проверка «{group}» не выполнена',
        detail: 'Диагностика завершилась ошибкой.',
        fix: 'Причина указана в технических деталях. Исправьте её или передайте отчёт разработчикам.',
      },
      'configuration-invalid': {
        title: 'Файл конфигурации не читается',
        detail: 'Valkama не может применить локальную конфигурацию.',
        fix: 'Исправьте или удалите файл конфигурации. Без него будут использованы безопасные значения по умолчанию.',
      },
      'configuration-defaults': {
        title: 'Конфигурация по умолчанию',
        detail: 'Используются встроенные значения и переменные среды.',
      },
      'configuration-unresolved': {
        title: 'Не разрешены ссылки конфигурации',
        detail: 'Не заданы значения: {names}.',
        fix: 'Задайте нужные переменные или укажите для ссылок значения по умолчанию.',
      },
      'configuration-file': {
        title: 'Конфигурация загружена',
        detail: 'Применены локальные параметры: {names}.',
      },
      'store-missing': {
        title: 'Хранилище ещё не создано',
        detail: 'Локальная база данных Valkama не найдена.',
        fix: 'Запустите Valkama: хранилище будет создано при первом открытии.',
      },
      'store-unreadable': {
        title: 'Хранилище не открывается',
        detail: 'Valkama не может безопасно прочитать локальную базу.',
        fix: 'Закройте процессы, удерживающие файл, и проверьте диск. Резервные копии доступны в каталоге Valkama.',
      },
      'store-schema-newer': {
        title: 'Хранилище новее этой сборки',
        detail: 'Схема хранилища: {stored}; сборка понимает до {supported}.',
        fix: 'Перезапустите клиент, чтобы он запустил сервер из текущей сборки.',
      },
      'store-schema-supported': {
        title: 'Схема хранилища',
        detail: 'Схема {stored} поддерживается этой сборкой.',
      },
      'backups-missing': {
        title: 'Нет точки восстановления',
        detail: 'Рядом с хранилищем нет снимков.',
        fix: 'Создайте снимок перед следующим изменением схемы.',
      },
      'backups-available': {
        title: 'Точки восстановления',
        detail: 'Доступно снимков: {count}.',
      },
      'hook-spool-pending': {
        title: 'События хуков ждут доставки',
        detail: 'В очереди ждут файлы событий хуков: {count}; самое раннее от {oldest}.',
        fix: 'Один раз запустите любую сессию агента или локальный сервер текущей сборки — очередь будет доставлена. Оставшиеся файлы записаны для другой схемы хранилища; переустановите запускатель.',
      },
      'hook-spool-empty': {
        title: 'Очередь хуков',
        detail: 'Событий хуков в очереди нет.',
      },
      'hook-spool-rejected': {
        title: 'Отклонённые события хуков',
        detail: 'Не удалось прочитать файлы очереди: {count}. Они отложены.',
        fix: 'Прочитайте файлы .rejected в папке очереди: повторно они не обрабатываются. Удаляйте каждый, когда причина понятна.',
      },
      'hook-delivery': {
        title: 'События хуков из очереди',
        detail: 'Событий хуков, доставленных через очередь за последние {days} дн.: {count}.',
      },
      'planning-write-identity': {
        title: 'Подтверждение записей в Planning',
        detail: 'Записи в Planning за последние {days} дн. по состоянию и источнику: {writes}',
      },
      'hook-last-event': {
        title: 'Последнее событие хуков',
        detail: 'Последнее событие хуков по клиентам: {clients}.',
      },
      'hook-last-event-none': {
        title: 'Событий хуков нет',
        detail: 'Ни один хук клиента не записал событие в это хранилище.',
        fix: 'Зарегистрируйте хуки клиентов, которые запускают valkama hook. До этого сессии видны только по вызовам инструментов и запускам.',
      },
      'execution-events-unreadable': {
        title: 'События выполнения не читаются',
        detail: 'Не удалось прочитать дерево выполнения.',
        fix: 'Один раз откройте хранилище текущей сборкой — она добавит таблицу.',
      },
      'attempts-store-unavailable': {
        title: 'Не удалось проверить запуски',
        detail: 'Хранилище недоступно, поэтому состояние запусков неизвестно.',
        fix: 'Сначала исправьте проблему хранилища выше.',
      },
      'attempts-unreadable': {
        title: 'Запуски не читаются',
        detail: 'Данные о незавершённых запусках недоступны.',
        fix: 'Откройте технические детали и устраните ошибку чтения.',
      },
      'attempts-clear': {
        title: 'Незавершённые запуски',
        detail: 'Зависших запусков нет.',
      },
      'attempts-open': {
        title: 'Есть незавершённые запуски',
        detail: 'Без завершения осталось запусков: {count}.',
        fix: 'Запустите сервер один раз: он закроет запуски, процессы которых уже нельзя опросить.',
      },
      'web-build-available': {
        title: 'Интерфейс собран',
        detail: 'Готовая сборка интерфейса найдена.',
      },
      'web-build-missing': {
        title: 'Интерфейс не собран',
        detail: 'Готовая сборка интерфейса отсутствует.',
        fix: 'В каталоге web выполните npm ci, затем npm run build.',
      },
      'skill-installed': {
        title: 'Навык Valkama для {title}',
        detail: 'Навык совпадает с релизом, закреплённым лаунчером.',
      },
      'skill-missing': {
        title: 'Нет навыка Valkama для {title}',
        detail: 'Агенты в {title} работают с инструментами планирования без описанной процедуры.',
        fix: 'Выполните valkama skill install --client {client}.',
      },
      'skill-outdated': {
        title: 'Навык Valkama для {title} устарел',
        detail: 'Навык взят из другого релиза, чем закреплённый лаунчером.',
        fix: 'Выполните valkama skill install --client {client}; valkama launcher install тоже его обновляет.',
      },
      'skill-drifted': {
        title: 'Навык Valkama для {title} изменён',
        detail: 'Его файлы отличаются от записанных Valkama.',
        fix: 'Выполните valkama skill install --client {client} --force, чтобы вернуть его; правки будут потеряны.',
      },
      'skill-unmanaged': {
        title: 'Другой навык с именем valkama для {title}',
        detail: 'По пути {path} лежит навык, который Valkama не записывала.',
        fix: 'Удалите его или замените: valkama skill install --client {client} --force.',
      },
      'skill-no-client': {
        title: 'Навык Valkama',
        detail: 'Ни Claude Code, ни Codex не настроены для этого пользователя.',
      },
      ...doctorCommitMessages.ru,
      ...doctorLoginMessages.ru,
      ...doctorDesktopMessages.ru,
      ...doctorQuotaMessages.ru,
      ...doctorProjectMessages.ru,
      'listener-offline': {
        title: 'Локальный сервер не запущен',
        detail: 'На порту {port} нет ответа.',
        fix: 'Запустите локальный сервер Valkama.',
      },
      'listener-current': {
        title: 'Локальный сервер',
        detail: 'Порт {port} обслуживает текущую сборку.',
      },
      'listener-stale': {
        title: 'Запущен устаревший сервер',
        detail: 'Порт {port} обслуживает другую сборку Valkama.',
        fix: 'Остановите этот процесс и запустите сервер из текущего каталога.',
      },
      'driver-available': {
        title: 'Клиент {client}',
        detail: 'Исполняемый файл найден.',
      },
      'driver-missing': {
        title: 'Клиент {client} не найден',
        detail: 'Запуск через этот клиент недоступен.',
        fix: 'Установите {client} или задайте абсолютный путь в {variable}.',
      },
      'adapter-ready': {
        title: 'Источник {adapter}',
        detail: 'Источник готов к работе.',
      },
      'adapter-unconfigured': {
        title: 'Источник {adapter} не настроен',
        detail:
          'Этот необязательный источник наблюдает локальное использование и активность. Каталог его журналов не настроен.',
        fix: 'Укажите каталог журналов, только если нужны эти наблюдения. До этого использование не наблюдается, а не равно нулю; остальные функции Valkama доступны.',
      },
      'adapter-unavailable': {
        title: 'Источник {adapter} недоступен',
        detail: 'Предоставляемая им возможность временно не отвечает.',
        fix: 'Проверьте сам источник. Остальные части Valkama продолжают работать.',
      },
      'adapter-record-refused': {
        title: 'Запись адаптера {adapter} непригодна',
        detail:
          'Установленное объявление не соответствует контракту адаптера, поэтому адаптер не подключён.',
        fix: 'Проверьте адаптер заново и переустановите его или удалите запись, если она больше не нужна. Остальные части Valkama продолжают работать.',
      },
    },
  },
  memoryPage: {
    providers: memoryProviderMessages.ru,
    search: {
      heading: 'Поиск',
      label: 'Искать в проекте',
      placeholder: 'Слово в тексте или в имени файла',
      action: 'Искать',
      failed: 'Не удалось выполнить поиск по памяти.',
      noResults: 'Ничего не совпало',
      noResultsDetail: 'Поиск подстроки по именам файлов и тексту, без ранжирования.',
      truncated: 'Совпало больше, чем показано на странице.',
    },
    links: {
      heading: 'Прикреплено',
      none: 'Пока ничего не прикреплено',
      noneDetail: 'Указатель, прикреплённый к рабочему элементу, появится здесь.',
      truncated: 'Прикреплено больше, чем показано на странице.',
    },
  },
  memory: {
    sourceFailed: 'Не удалось проверить документы проекта.',
    sourceRetry: 'Проверить снова',
    openDiagnostics: 'Диагностика',
    gap: {
      knowledge_root_absent: 'В проекте нет папки docs/, искать негде.',
      project_unmapped: 'У проекта не указана корневая папка.',
      project_unregistered: 'Проект не зарегистрирован в Valkama.',
    },

    heading: 'Память',
    none: 'К этому элементу ничего не прикреплено.',
    search: 'Искать в знаниях',
    searchHint: 'собственные документы проекта',
    searchDefault: 'документы проекта пространства по умолчанию',
    searchIn: 'Ищет в {root}',
    searchAction: 'Найти',
    noProject: 'У пространства нет проекта, по знаниям которого можно искать.',
    technicalDetails: 'Технические сведения',
    provider: 'Ответил {provider} · {capabilities}',
    unavailable: 'Провайдер не отвечает.',
    noResults: 'Совпадений нет.',
    attach: 'Прикрепить',
  },
  usage: {
    heading: 'Потребление',
    noAdapter: 'локальный источник отсутствует',
    none: 'По этому элементу ещё ничего не запускалось.',
    unknown: '—',
    unsupported: 'источник не сообщает это поле',
    token: {
      input: 'Вход',
      cached_read: 'Чтение кэша',
      cache_write: 'Запись кэша',
      output: 'Выход',
      reasoning: 'Рассуждение',
      total: 'Всего',
    },
    wall: 'Общее время',
    models: 'Модели',
    seconds: '{seconds} с',
    minutes: '{minutes} мин',
    coverage: 'Токены: {tokens} · инструменты: {tools}',
    coverageState: {
      confirmed: 'полностью',
      partial: 'частично',
      unknown: 'не наблюдалось',
    },
    silentSession: 'Сессия {client} ничего не сообщила: {reason}',
    tools: 'Инструменты',
    noTools: 'По этой попытке вызовов инструментов не зафиксировано.',
    tool: 'Инструмент',
    calls: 'Вызовов',
    errors: 'Ошибок',
  },
  execution: {
    heading: 'Выполнения',
    launch: 'Запустить попытку',
    stop: 'Остановить',
    none: 'По этому элементу ещё ничего не запускалось.',
    changed: 'Изменено',
    evidence: 'файлов: {files} · +{insertions} −{deletions} · коммитов: {commits}',
    evidenceUnknown: 'не наблюдалось',
    exitCode: 'Код выхода',
    structured: 'Результат',
    unstructured: 'структурированный результат не вернулся',
    unresolved: 'Осталось нерешённым: {detail}',
    status: {
      starting: 'Запускается',
      running: 'Выполняется',
      complete: 'Завершено',
      partial: 'Частично',
      refused: 'Отказ',
      failed: 'Сбой',
      cancelled: 'Отменено',
      attached: 'Присоединено',
    },
    relation: {
      launched: 'запущенная сессия',
      resumed: 'продолженная сессия',
      attached: 'присоединённая сессия',
    },
    attach: 'Присоединить к элементу работы',
    attachHint: 'ссылка вида MAIN-12',
    attachConfirm: 'Присоединить',
    attachFailed: 'Не удалось присоединить сессию: {message}',
    launchFailed: 'Запуск отклонён: {message}',
    stopUnconfirmed:
      'Остановка не подтверждена: за запуском продолжают следить, его можно остановить ещё раз.',
    stopRefused: 'Остановка отклонена: {message}',
  },
  scope: {
    all: 'Все задачи',
  },
  work: {
    active: 'В работе',
  },
  settings: settingsMessages.ru.settings,
  session: {
    open: 'Открыть сессию',
  },
  drawer: {
    close: 'Закрыть',
  },
  workItem: {
    agents: workItemAgentMessages.ru.agents,
    closeActions: workItemClosingMessages.ru.closeActions,
    dividing: workItemDividingMessages.ru.dividing,
    usage: workItemUsageMessages.ru.usage,
    preview: workItemPreviewMessages.ru.preview,
    addDescription: 'Добавить описание',
    editDescription: 'Изменить описание',
    saveDescription: 'Сохранить описание',
    noDescription: 'Описания пока нет.',
    editFailed: 'Не удалось сохранить изменения. Черновик сохранён.',
    editConflict:
      'Задача изменилась. Обновите задачу, проверьте новую версию и повторите попытку. Черновик сохранён.',
    refreshDraft: 'Обновить задачу',
    outcome: 'Итог задачи',
    outcomePreview: 'Сокращённый обзор',
    viewReport: 'Перейти к отчёту в обсуждении',
    discussion: 'Обсуждение',
    workReport: 'Отчёт о работе',
    currentOutcome: 'Отчёт о работе · итог задачи',
    makeOutcome: 'Сделать итогом задачи',
    noDiscussion: 'Комментариев и отчётов пока нет.',
    comment: 'Комментарий',
    closing: {
      title: 'Итог перед закрытием',
      why: 'Чтобы перенести задачу в «{state}», нужен её итог: что сделано и что дальше.',
      send: 'Сохранить и закрыть',
      save: 'Сохранить итог',
      back: 'К комментарию',
      resume: 'Вернуться к неотправленному итогу',
    },
    unknownTime: 'Время неизвестно',
    unknownAuthor: 'Автор не указан',
    related: {
      add: 'Добавить связь',
      pickerTitle: 'Связанная задача',
      relation: 'Тип связи',
      existing: 'Существующая задача',
      new: 'Новая задача',
      mode: 'Задача',
      search: 'Ссылка, номер или название',
      searchHint: 'Поиск в текущем пространстве. До 50 результатов.',
      noResults: 'Подходящих задач нет',
      title: 'Название задачи',
      createLink: 'Создать и связать',
      retryLink: 'Повторить связывание',
      partial: 'Задача {reference} создана, но связать её не удалось. Повторите связывание.',
      openCreated: 'Открыть {reference}',
      selected: 'Выбрана: {reference}',
      remove: 'Удалить связь с {reference}',
      direction: 'Направление',
      outgoing: 'От этой задачи',
      incoming: 'К этой задаче',
    },
    chain: workItemChainMessages.ru.chain,
    inspector: 'Единица работы',
    resize: 'Изменить ширину панели',
    sections: 'Разделы единицы работы',
    overview: 'Обзор',
    relations: 'Связи',
    activity: 'Системные события',
    back: 'Назад',
    loadFailed: 'Не удалось загрузить единицу работы.',
    view: {
      kanban: 'Канбан',
      list: 'Список',
      graph: 'Граф',
    },
    viewLabel: 'Представление',
    countsExclude: {
      // «строкой» rather than «рядами»: the singular of «рядами» reads as «рядом».
      laneHeads:
        '{goals}\u{A0}родитель строкой | {goals}\u{A0}родителя строками | {goals}\u{A0}родителей строками',
    },
    ...boardMessages.ru,
    listEmpty: 'В этом пространстве ещё нет работы.',
    noSpace: 'У этого проекта пока нет пространства планирования.',
    cutoverPending: 'Выполните `valkama migrate work-model` один раз, остановив все сессии.',
    kind: {
      task: 'Задача',
      bug: 'Дефект',
      goal: 'Цель',
      stage: 'Этап',
      improvement: 'Улучшение',
    },
    ...workItemFacetMessages.ru,
    ...workItemHeadMessages.ru,
    ...workItemFactMessages.ru,
    ...workItemNextStepMessages.ru,
    ...workItemWatchMessages.ru,
    filter: workFilterMessages.ru.filter,
    ...viewMenuMessages.ru,
    kindLabel: 'Тип',
    state: 'Состояние',
    priority: 'Приоритет',
    previousOwner: 'Ранее отвечал',
    previousHolder: 'Ранее отвечал: {holder}',
    claim: 'Взять',
    release: 'Отпустить',
    takeOver: 'Забрать себе',
    takeOverQuestion:
      'Работу держит {holder}. Забрать её себе? Передача будет записана в историю работы.',
    takeOverConfirm: 'Забрать',
    lease: {
      label: 'Захват',
      live: 'Действует',
      stale: 'Устарел',
      unconfirmed: 'Не подтверждён',
      liveDetail: 'до {date}, если сессия не подаст признаков жизни',
      staleDetail: 'сессии, которая его взяла, больше нет',
      unconfirmedDetail: 'снимается после 3 дней без событий на карточке',
      mark: 'Захват устарел',
      takeOver: 'Забрать себе',
    },
    discard: {
      question: 'Несохранённые изменения будут потеряны: {drafts}.',
      confirm: 'Не сохранять',
      keep: 'Вернуться к правке',
      description: 'описание',
      comment: 'комментарий',
      outcome: 'итог задачи',
      reply: 'ответ в ветке',
      resolution: 'решение',
    },
    refusal: {
      transition: 'Перевод в «{state}» не выполнен',
      claim: 'Работу взять не удалось',
      release: 'Освободить работу не удалось',
      takeover: 'Забрать работу не удалось',
      tick: 'Условие не отмечено',
      attach: 'Ссылка не прикреплена',
      priority: 'Приоритет не изменён',
      labels: 'Метки не изменены',
      generic: 'Сервис отклонил действие',
      conflict: 'Работу изменили, пока карточка была открыта. Карточка обновлена — повторите.',
      reason: 'Ответ сервиса: {reason}',
      dismiss: 'Скрыть',
      guard: {
        summary: 'Нет итога работы: напишите, что сделано и что дальше.',
        checklist: 'Есть невыполненные условия.',
        executor: 'У работы нет исполнителя.',
        blocker: 'Для блокировки нужна блокирующая задача или причина.',
        transition: 'Процесс не допускает такой переход.',
      },
      action: {
        summary: 'Написать итог',
        checklist: 'К условиям',
        executor: 'Взять работу',
        blocker: 'Открыть связи',
      },
      force: {
        transition: 'Перевести принудительно',
        transitionQuestion:
          'Перевести в «{state}» вопреки правилам процесса? Переопределение будет записано в историю работы.',
        tick: 'Отметить всё равно',
        tickQuestion: 'Условие держит {holder}. Отметить его выполненным от вашего имени?',
      },
    },
    noClaim: 'Никто не взял',
    moveTo: 'Перевести в',
    updated: 'Обновлено',
    source: 'Источник',
    title: 'Название',
    description: 'Описание',
    labels: 'Метки',
    parent: 'Родитель',
    create: 'Новая работа',
    newTitle: 'Новая работа',
    cancel: 'Отмена',
    checklist: 'Условия',
    checklistProgress: '{done}/{total} готово',
    stepHeldBy: 'в работе',
    stepDoneBy: 'завершил',
    summary: 'Итоговая сводка',
    summaryIntro: 'То, что следующий агент прочитает вместо повторного разбора.',
    summaryDone: 'Что сделано',
    summaryNext: 'Что дальше',
    summaryWhy: 'Почему так',
    summaryFriction: 'Трение процесса',
    summarySave: 'Сохранить сводку',
    summaryUpdate: 'Обновить сводку',
    links: 'Связанная работа',
    noLinks: 'С этой работой ничего не связано.',
    linkKind: 'Тип связи',
    linkOther: 'Единица работы',
    linkOtherHint: 'ссылка вида MAIN-12',
    linkAdd: 'Связать',
    unlink: 'Убрать связь',
    link: {
      'blocks': 'Блокирует',
      'discovered-from': 'Обнаружено из',
      'duplicates': 'Дублирует',
      'relates-to': 'Связано с',
    },
    relation: {
      'blocks': {
        outgoing: 'Блокирует',
        incoming: 'Заблокировано',
      },
      'discovered-from': {
        outgoing: 'Обнаружено из',
        incoming: 'Привело к',
      },
      'duplicates': {
        outgoing: 'Дублирует',
        incoming: 'Дублируется',
      },
      'relates-to': {
        outgoing: 'Связана с',
        incoming: 'Связана с',
      },
    },
    refs: 'Свидетельства',
    refsIntro: 'Сессии, коммиты, записи памяти и ссылки, прикреплённые к работе.',
    noRefs: 'Свидетельства не прикреплены.',
    refAttached: 'прикрепил {author} · {at}',
    noActivity: 'История пуста.',
    note: 'Заметка',
    noteHint: 'Результат, причина блокировки или что делать дальше.',
    noteSend: 'Добавить',
    reserved: 'Зарезервированные разделы',
    reservedIntro: 'Список разделов задаёт Valkama; эти появятся со своим слоем.',
    section: {
      execution: 'Исполнение',
      usage: 'Потребление',
      tools: 'Инструменты',
      memory: 'Память',
    },
    sectionOwner: {
      usage: 'Слой телеметрии',
      tools: 'Слой телеметрии',
      memory: 'Слой памяти',
    },
    list: {
      caption: 'Работа этого пространства; сортируется по любому столбцу.',
      reference: 'Ссылка',
      title: 'Название',
      goal: 'Цель и этап',
      project: 'Проект',
      state: 'Состояние',
      priority: 'Приоритет',
      claim: 'Исполнитель',
      checklist: 'Условия',
      updated: 'Обновлено',
      sortBy: 'Сортировать по',
      sortOther: 'Порядок',
      sortAscending: 'Сортировать по возрастанию',
      sortDescending: 'Сортировать по убыванию',
      ...listFindMessages.ru,
    },
  },

  priority: {
    low: 'Низкий',
    medium: 'Средний',
    high: 'Высокий',
    urgent: 'Срочный',
  },
  reference: {
    session: 'Сессия',
    commit: 'Коммит',
    memory: 'Память',
    url: 'URL',
  },
  activity: {
    ...activityMessages.ru.activity,
    request_created: 'Запрошен ответ или решение',
    request_answered: 'Ответ записан',
    request_declined: 'Запрос отклонён',
    request_expired: 'Запрос закрыт',
    request_changed: 'Ответ изменён',
    comment_resolved: 'Ветка отмечена разобранной',
    comment_reopened: 'Отметка «Разобрано» снята',
    created: 'Работа создана',
    transitioned: 'Состояние изменено',
    claimed: 'Работа взята',
    released: 'Работа освобождена',
    taken_over: 'Работа передана',
    linked: 'Связь добавлена',
    unlinked: 'Связь удалена',
    checklist_replaced: 'Условия заменены',
    checklist_claimed: 'Условие взято',
    checklist_taken_over: 'Условие передано',
    checklist_released: 'Условие освобождено',
    checklist_completed: 'Условие выполнено',
    checklist_reopened: 'Условие открыто заново',
    summarized: 'Сводка записана',
    execution_attached: 'Исполнение прикреплено',
    overridden: 'Гард переопределён',
    moved: 'Колонка изменена',
    takenOver: 'Работа передана',
    checklistClaimed: 'Условие взято',
    checklistTakenOver: 'Условие передано',
    checklistReleased: 'Условие освобождено',
    checklistCompleted: 'Условие выполнено',
    checklistReopened: 'Условие открыто заново',
    checklistReplaced: 'Условия заменены',
    event: 'Событие карточки',
    previousAgent: '· предыдущий исполнитель {agent}',
    session: 'Сессия приложена',
    commit: 'Коммит приложен',
    memory: 'Ссылка на память приложена',
    url: 'Ссылка приложена',
    comment: 'Заметка',
  },
} as const
