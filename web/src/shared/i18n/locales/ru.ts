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
import { doctorArchiveMessages } from '@/shared/i18n/doctorArchiveMessages.ts'
import { doctorCommitMessages } from '@/shared/i18n/doctorCommitMessages.ts'
import { doctorDesktopMessages } from '@/shared/i18n/doctorDesktopMessages.ts'
import { doctorLoginMessages } from '@/shared/i18n/doctorLoginMessages.ts'
import { doctorProjectMessages } from '@/shared/i18n/doctorProjectMessages.ts'
import { doctorQuotaMessages } from '@/shared/i18n/doctorQuotaMessages.ts'
import { doctorSkillMessages } from '@/shared/i18n/doctorSkillMessages.ts'
import { doctorUsageMessages } from '@/shared/i18n/doctorUsageMessages.ts'
import { doctorViewMessages } from '@/shared/i18n/doctorViewMessages.ts'
import { globalFinderMessages } from '@/shared/i18n/globalFinderMessages.ts'
import { graphEdgeLabelMessages } from '@/shared/i18n/graphEdgeLabelMessages.ts'
import { graphFrameMessages } from '@/shared/i18n/graphFrameMessages.ts'
import { graphZoomMessages } from '@/shared/i18n/graphZoomMessages.ts'
import { homeMessages } from '@/shared/i18n/homeMessages.ts'
import { inputRequestMessages } from '@/shared/i18n/inputRequestMessages.ts'
import { listFindMessages } from '@/shared/i18n/listFindMessages.ts'
import { liveWorkMessages } from '@/shared/i18n/liveWorkMessages.ts'
import { mcpActivityMessages } from '@/shared/i18n/mcpActivityMessages.ts'
import { memoryMessages } from '@/shared/i18n/memoryMessages.ts'
import { memoryProviderMessages } from '@/shared/i18n/memoryProviderMessages.ts'
import { mentionMessages } from '@/shared/i18n/mentionMessages.ts'
import { noticeDeliveryMessages } from '@/shared/i18n/noticeDeliveryMessages.ts'
import { openMessages } from '@/shared/i18n/openMessages.ts'
import { pastedImageMessages } from '@/shared/i18n/pastedImageMessages.ts'
/* Русский каталог; tests/i18n.test.ts проверяет совпадение ключей. */
import { platformMessages } from '@/shared/i18n/platformMessages.ts'
import { refusalGuardMessages } from '@/shared/i18n/refusalGuardMessages.ts'
import { richTextMessages } from '@/shared/i18n/richTextMessages.ts'
import { settingsMessages } from '@/shared/i18n/settingsMessages.ts'
import { spaceWindowMessages } from '@/shared/i18n/spaceWindowMessages.ts'
import { timeMessages } from '@/shared/i18n/timeMessages.ts'
import { transcriptMessages } from '@/shared/i18n/transcriptMessages.ts'
import { treeRowMessages } from '@/shared/i18n/treeRowMessages.ts'
import { viewMenuMessages } from '@/shared/i18n/viewMenuMessages.ts'
import { volumesMessages } from '@/shared/i18n/volumesMessages.ts'
import { workBriefMessages } from '@/shared/i18n/workBriefMessages.ts'
import { workFilterMessages } from '@/shared/i18n/workFilterMessages.ts'
import { workItemAgentMessages } from '@/shared/i18n/workItemAgentMessages.ts'
import { workItemChainMessages } from '@/shared/i18n/workItemChainMessages.ts'
import { workItemClosingMessages } from '@/shared/i18n/workItemClosingMessages.ts'
import { workItemComposeMessages } from '@/shared/i18n/workItemComposeMessages.ts'
import { workItemDividingMessages } from '@/shared/i18n/workItemDividingMessages.ts'
import { workItemEvidenceMessages } from '@/shared/i18n/workItemEvidenceMessages.ts'
import { workItemFacetMessages } from '@/shared/i18n/workItemFacetMessages.ts'
import { workItemFactMessages } from '@/shared/i18n/workItemFactMessages.ts'
import { workItemHeadMessages } from '@/shared/i18n/workItemHeadMessages.ts'
import { workItemLinkMessages } from '@/shared/i18n/workItemLinkMessages.ts'
import { workItemNextStepMessages } from '@/shared/i18n/workItemNextStepMessages.ts'
import { workItemPreviewMessages } from '@/shared/i18n/workItemPreviewMessages.ts'
import { workItemUsageMessages } from '@/shared/i18n/workItemUsageMessages.ts'
import { workItemWatchMessages } from '@/shared/i18n/workItemWatchMessages.ts'

export const ru = {
  chartSummary: { label: 'Сводка графика', period: 'Период', moment: 'Момент' },
  choiceStrip: { before: 'Показать вкладки слева', after: 'Показать вкладки справа' },
  dialogWrite: {
    waiting: 'Ожидаем подтверждения…',
    unconfirmed:
      'Результат неизвестен. Введённое сохранено. Проверьте, вступило ли изменение в силу, прежде чем отправлять снова.',
    acknowledge: 'Я проверил, разрешить повтор',
  },
  buildNotice: {
    available: 'Доступна новая сборка. В этом окне — {loaded}, на сервере — {available}.',
    reload: 'Обновить окно',
    drafts: 'Сохраните черновики перед обновлением окна.',
    confirm: 'Черновики сохранены, обновить',
    later: 'Продолжить работу',
  },
  workFilterRestore: {
    space: 'Прежнее пространство недоступно. Откройте одно из доступных.',
    project: 'Прежний проект недоступен. Открыто его пространство.',
    filter: 'Сохранённый фильтр прочитать не удалось. Открыта доска без фильтра.',
  },
  workBrief: workBriefMessages.ru,
  listVisit: {
    previous: 'Предыдущая задача',
    next: 'Следующая задача',
    position: '{position} из {total}',
    gone: 'Задача вышла из выборки',
    changed: 'Часть задач вышла из выборки',
  },
  workTiming: workItemFactMessages.ru.workTiming,
  triageReview: {
    keep: 'Оставить в «{state}»',
    ended: 'Разбор закончен: в этом виде больше нет неразобранных карточек.',
    position: '{reference} · {position} из {total}',
    failed: 'Не удалось поставить отметку разбора.',
  },
  workCommands: {
    openingForm: 'Открываем форму · Esc для отмены',
    createHint: 'Создать задачу · {key}, когда задача в фокусе',
    help: 'Сочетания клавиш',
    panes: 'Перейти в другую группу вкладок',
    shell: 'Панель и вкладки',
    tabWalk: 'Перейти на соседнюю вкладку, когда вкладка в фокусе',
    tabMove: 'Передвинуть вкладку в фокусе',
    tabClose: 'Закрыть вкладку в фокусе',
    readerClose: 'Закрыть открытую карточку, беседу или документ',
    railMove: 'Передвинуть раздел, пространство или беседу в фокусе',
    railWidth: 'Изменить ширину панели, когда её край в фокусе',
    railFold: 'Свернуть или развернуть панель, когда её край в фокусе',
    open: 'Открыть задачу в фокусе',
    copyLink: 'Скопировать ссылку на задачу',
    previous: 'Перейти к предыдущему элементу',
    next: 'Перейти к следующему элементу',
    first: 'Перейти к первому элементу',
    last: 'Перейти к последнему элементу',
    filter: 'Найти команду или сочетание клавиш',
    close: 'Закрыть справку по клавишам',
    empty: 'Подходящих команд нет.',
    horizontal: 'Перейти влево или вправо',
    page: 'Перейти на страницу строк',
    scope: {
      kanban: 'Когда плитка в фокусе, ↑ и ↓ перемещают по колонке, а ← и → — между колонками.',
      list: 'Когда строка в фокусе, ↑ и ↓ перемещают по списку. Enter открывает задачу.',
      graph: 'Когда узел в фокусе, стрелки перемещают по графу в выбранном направлении.',
    },
  },
  workItemLink: workItemLinkMessages.ru.workItemLink,
  compose: workItemComposeMessages.ru.compose,
  history: activityMessages.ru.history,
  alerts: alertMessages.ru.alerts,
  doctorView: doctorViewMessages.ru,
  transcript: transcriptMessages.ru,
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
  workspace: liveWorkMessages.ru.workspace,
  liveWork: liveWorkMessages.ru.liveWork,
  home: homeMessages.ru.home,
  reviewLines: workItemFactMessages.ru.reviewLines,
  commits: workItemFactMessages.ru.commits,
  mcpActivity: mcpActivityMessages.ru,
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
    compactLabel: 'Разделы',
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
  platform: platformMessages.ru,
  accessibility: {
    skipToContent: 'Перейти к основному содержимому',
  },
  notice: {
    dismiss: 'Закрыть уведомление',
  },
  navigation: {
    home: 'На главную',
    diagnosticsNew: 'Новых замечаний в диагностике: {count}',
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
    title: 'Обновить контекст рабочего пространства и доступные данные текущего раздела',
    done: {
      analytics: 'Обновлены контекст рабочего пространства, расход, состав контекста и квоты.',
      context: 'Контекст рабочего пространства обновлён.',
      view: 'Контекст рабочего пространства и текущий раздел обновлены.',
    },
    surfaceFailed:
      'Контекст рабочего пространства обновлён. Не удалось обновить отчёт. Чтобы повторить, нажмите «Обновить» в отчёте.',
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
    countPopulation: 'В итогах графа учтены задачи из других пространств.',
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
      waiting: 'ждёт, нет признаков работы',
      held: 'у сессии, по задаче нет признаков работы',
      quiet: 'молчит больше суток',
    },
    ...graphZoomMessages.ru,
    key: 'Обозначения на графе',
    chainChip: '{scope} · {reference} · {count}',
    returnView: 'Вернуться · {view}',
    returnFilter: 'Вернуть отбор · {view}',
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
    chainStale: 'Не удалось обновить цепочку {reference}. Показана последняя загруженная версия.',
    chainDismiss: 'Закрыть',
    closed: 'Закрытые · {count}',
    closedToggle: 'Показывать закрытые карточки цепочки',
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
    checkHistory: 'Проверить историю',
    discardDraft: 'Удалить черновик',
    checkFailed: 'Результат неизвестен. Не удалось прочитать историю запусков. Проверьте ещё раз.',
    title: 'Запустить попытку',
    subtitle: 'Начнётся новая сессия. Чтобы продолжить прежнюю, откройте её в клиенте.',
    client: 'Клиент',
    clientUnavailable: '{client} — недоступен',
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
    invalidModel: 'Уберите начальный дефис или пробелы по краям имени модели.',
    unsupportedCharacter: 'Замените недопустимый символ в позиции {position}.',
    singleLine: 'Значение не изменилось. Введите одну строку или очистите поле.',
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
    advisoryWsl: 'WSL доступна. Путь к клиенту внутри дистрибутива проверяется при запуске.',
    advisoryTelemetry: '{client} настраивает телеметрию своим конфигом, а не запуском.',
    start: 'Запустить',
  },
  health: {
    heading: 'Диагностика установки',
    recheck: 'Проверить снова',
    checking: 'Проверяем…',
    loadFailed: 'Не удалось получить отчёт о состоянии. Повторите проверку.',
    refreshFailed: 'Новую проверку завершить не удалось.',
    lastChecked: 'Проверено {at}',
    attention: 'Требует внимания',
    technical: 'Технические детали',
    technicalCode: 'Код',
    technicalDetail: 'Ответ проверки',
    technicalFix: 'Техническая рекомендация',
    overall: {
      ok: 'Всё работает',
      warn: 'Есть замечания',
      fail: 'Установка требует вмешательства',
      unknown: 'Не все проверки смогли ответить',
    },
    level: {
      installation: 'Установка',
      projects: 'Проекты',
      capabilities: 'Запуск агентов',
      connections: 'Подключения',
    },
    findingFallback: {
      title: 'Диагностическая проверка',
      detail: 'Проверка вернула незнакомый результат.',
      fix: 'Откройте технические детали и исправьте указанную причину.',
    },
    finding: {
      'check-failed': {
        title: '{group} — Проверка не выполнилась',
        detail: 'Диагностика завершилась ошибкой.',
        fix: 'Причина указана в технических деталях. Исправьте её или передайте отчёт разработчикам.',
        values: {
          group: {
            'configuration': 'Файл конфигурации',
            'store': 'Хранилище',
            'runtime': 'Среда выполнения',
            'skills': 'Навык Valkama',
            'commits': 'Коммиты',
            'quota': 'Квота',
            'quota-poll': 'Опрос квоты',
            'drivers': 'Клиенты агентов',
            'adapters': 'Адаптеры',
            'projects': 'Проекты',
          },
        },
      },
      'configuration-invalid': {
        title: 'Файл конфигурации — Не читается',
        detail: 'Valkama не может применить локальную конфигурацию.',
        fix: 'Исправьте или удалите файл конфигурации. Без него будут использованы безопасные значения по умолчанию.',
      },
      'configuration-defaults': {
        title: 'Конфигурация — По умолчанию',
        detail: 'Используются встроенные значения и переменные среды.',
      },
      'configuration-unresolved': {
        title: 'Ссылки конфигурации — Не разрешены',
        detail: 'Не заданы значения: {names}.',
        fix: 'Задайте нужные переменные или укажите для ссылок значения по умолчанию.',
      },
      'configuration-file': {
        title: 'Конфигурация — Загружена',
        detail: 'Применены локальные параметры: {names}.',
      },
      'store-missing': {
        title: 'Хранилище — Ещё не создано',
        detail: 'Локальная база данных Valkama не найдена.',
        fix: 'Запустите Valkama: хранилище будет создано при первом открытии.',
      },
      'store-unreadable': {
        title: 'Хранилище — Не открывается',
        detail: 'Valkama не может безопасно прочитать локальную базу.',
        fix: 'Закройте процессы, удерживающие файл, и проверьте диск. Резервные копии доступны в каталоге Valkama.',
      },
      'store-schema-newer': {
        title: 'Схема хранилища — Новее этой сборки',
        detail: 'Схема хранилища: {stored}; сборка понимает до {supported}.',
        fix: 'Перезапустите клиент, чтобы он запустил сервер из текущей сборки.',
      },
      'store-schema-supported': {
        title: 'Схема хранилища — Поддерживается',
        detail: 'Схема {stored} поддерживается этой сборкой.',
      },
      'backups-missing': {
        title: 'Резервные копии — Снимки не найдены',
        detail: 'Рядом с хранилищем нет снимков.',
        fix: 'Создайте снимок перед следующим изменением схемы.',
      },
      'backups-available': {
        title: 'Резервные копии — Есть',
        detail: 'Доступно снимков: {count}.',
      },
      'hook-spool-pending': {
        title: 'Очередь хуков — Есть ждущие события',
        detail: 'В очереди ждут файлы событий хуков: {count}; самое раннее от {oldest}.',
        fix: 'Один раз запустите любую сессию агента или локальный сервер текущей сборки — очередь будет доставлена. Оставшиеся файлы записаны для другой схемы хранилища; переустановите запускатель.',
      },
      'hook-spool-empty': {
        title: 'Очередь хуков — Пуста',
        detail: 'Событий хуков в очереди нет.',
      },
      'hook-spool-rejected': {
        title: 'Отклонённые события хуков — Отложены',
        detail: 'Не удалось прочитать файлы очереди: {count}. Они отложены.',
        fix: 'Прочитайте файлы .rejected в папке очереди: повторно они не обрабатываются. Удаляйте каждый, когда причина понятна.',
      },
      'hook-delivery': {
        title: 'Доставка через очередь\u{A0}—\u{A0}{count}',
        detail: 'Событий хуков, доставленных через очередь за последние {days} дн.: {count}.',
      },
      'planning-write-identity': {
        title: 'Изменения задач — По источникам',
        detail: 'Изменения задач за последние {days} дн. — {writes}',
      },
      'hook-input-unsupported': {
        title: 'Хуки {client} — Неизвестное событие',
        detail: 'Событие {event} для {client} не поддерживается. Получено {at}.',
        fix: 'Сверьте регистрацию хука и форму входного события с контрактом в docs/hook-contract.md.',
      },
      'hook-input-invalid-json': {
        title: 'Хуки {client} — Некорректные данные',
        detail:
          '{client} передал в {event} сообщение, которое не удалось прочитать как объект JSON. Получено {at}.',
        fix: 'Сверьте регистрацию хука и форму входного события с контрактом в docs/hook-contract.md.',
      },
      'hook-input-event-mismatch': {
        title: 'Хуки {client} — Имена не совпадают',
        detail: '{client} вызвал {event}, но имя события в сообщении отличается. Получено {at}.',
        fix: 'Сверьте регистрацию хука и форму входного события с контрактом в docs/hook-contract.md.',
      },
      'hook-input-session-id': {
        title: 'Хуки {client} — Нет номера сессии',
        detail:
          'В сообщении {client} для {event} отсутствует допустимый идентификатор сессии. Получено {at}.',
        fix: 'Сверьте регистрацию хука и форму входного события с контрактом в docs/hook-contract.md.',
      },
      'hook-input-unobserved': {
        title: 'Хуки {client} — Нет событий',
        detail:
          'В хранилище нет принятого события жизненного цикла от {client}. Активность сессий по этому источнику неизвестна.',
        fix: 'Проверьте регистрацию хуков и разрешения в клиенте.',
      },
      'hook-last-event': {
        title: 'События хуков — Поступают',
        detail: 'Последнее событие хуков по клиентам: {clients}.',
      },
      'hook-last-event-none': {
        title: 'События хуков — Нет',
        detail: 'Ни один хук клиента не записал событие в это хранилище.',
        fix: 'Зарегистрируйте хуки клиентов, которые запускают valkama hook. До этого сессии видны только по вызовам инструментов и запускам.',
      },
      'execution-events-unreadable': {
        title: 'События выполнения — Не читаются',
        detail: 'Не удалось прочитать дерево выполнения.',
        fix: 'Один раз откройте хранилище текущей сборкой — она добавит таблицу.',
      },
      'attempts-store-unavailable': {
        title: 'Незавершённые запуски — Не проверены',
        detail: 'Хранилище недоступно, поэтому состояние запусков неизвестно.',
        fix: 'Сначала исправьте проблему хранилища выше.',
      },
      'attempts-unreadable': {
        title: 'Незавершённые запуски — Не читаются',
        detail: 'Данные о незавершённых запусках недоступны.',
        fix: 'Откройте технические детали и устраните ошибку чтения.',
      },
      'attempts-clear': {
        title: 'Незавершённые запуски — Нет',
        detail: 'Нет запусков, оставшихся без исполнителя.',
      },
      'attempts-open': {
        title: 'Запуски без исполнителя\u{A0}—\u{A0}{count}',
        detail: 'Без завершения осталось запусков: {count}.',
        fix: 'Запустите сервер один раз: он закроет запуски, процессы которых уже нельзя опросить.',
      },
      'web-build-available': {
        title: 'Сборка интерфейса — Найдена',
        detail: 'Готовая сборка интерфейса найдена.',
      },
      'web-build-missing': {
        title: 'Сборка интерфейса — Нет',
        detail: 'Готовая сборка интерфейса отсутствует.',
        fix: 'Соберите интерфейс: выполните команду ниже в каталоге web.',
      },
      ...doctorSkillMessages.ru,
      ...doctorArchiveMessages.ru,
      ...doctorCommitMessages.ru,
      ...doctorLoginMessages.ru,
      ...doctorDesktopMessages.ru,
      ...doctorQuotaMessages.ru,
      ...doctorUsageMessages.ru,
      ...doctorProjectMessages.ru,
      'listener-offline': {
        title: 'Локальный сервер — Не запущен',
        detail: 'На порту {port} нет ответа.',
        fix: 'Запустите локальный сервер Valkama.',
      },
      'listener-current': {
        title: 'Локальный сервер — Текущая сборка',
        detail: 'Порт {port} обслуживает текущую сборку.',
      },
      'listener-stale': {
        title: 'Локальный сервер — Устаревшая сборка',
        detail: 'Порт {port} обслуживает другую сборку Valkama.',
        fix: 'Установите нужную сборку: выполните команду ниже в её каталоге. Сервер, запущенный по требованию, перезапустится сам.',
      },
      'driver-available': {
        title: '{title} — Найден',
        detail: 'Исполняемый файл найден.',
      },
      'driver-missing': {
        title: '{title} — Не найден',
        detail: 'Запуск через этот клиент недоступен.',
        fix: 'Установите {title} или задайте абсолютный путь в {variable}.',
      },
      'adapter-ready': {
        title: '{adapter} — На связи',
        detail: 'Источник готов к работе.',
      },
      'adapter-unconfigured': {
        title: '{adapter} — Папка не задана',
        detail: 'Valkama может читать журналы по путям, которые сообщают сессии.',
        fix: 'Укажите папку с журналами, если хотите, чтобы Valkama проверяла её наличие.',
      },
      'adapter-unavailable': {
        title: '{adapter} — Нет ответа',
        detail: 'Valkama не смогла прочитать данные источника.',
        fix: 'Проверьте сам источник. Остальные части Valkama продолжают работать.',
      },
      'adapter-record-refused': {
        title: 'Запись адаптера {adapter} — Непригодна',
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
  memory: memoryMessages.ru,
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
    historyStale: 'Не удалось обновить попытки. Показана последняя известная история.',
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
    plain: 'Беседа',
    since: 'с {date}',
  },
  drawer: {
    close: 'Закрыть',
  },
  workItem: {
    agents: workItemAgentMessages.ru.agents,
    executorQuestions: workItemAgentMessages.ru.executorQuestions,
    closeActions: workItemClosingMessages.ru.closeActions,
    ...workItemDividingMessages.ru,
    usage: workItemUsageMessages.ru.usage,
    preview: workItemPreviewMessages.ru.preview,
    addDescription: 'Добавить описание',
    editDescription: 'Изменить описание',
    saveDescription: 'Сохранить описание',
    noDescription: 'Описания пока нет.',
    editFailed: 'Не удалось сохранить изменения. Черновик сохранён.',
    intent: {
      check:
        'Ответ не получен. Перед повторной отправкой проверьте, сохранил ли сервер ваши данные.',
      missing: 'Сервер не нашёл эту запись. Можно повторить отправку того же черновика.',
      unavailable: 'Не удалось проверить отправку. Повторите проверку перед отправкой новой копии.',
      changed:
        'Запись сохранилась, но её уже изменили или перенесли. Проверьте карточку перед отправкой новой копии.',
      lookup: 'Проверить отправку',
      retry: 'Повторить отправку',
      edit: 'Править как новое',
    },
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
    noticeDelivery: noticeDeliveryMessages.ru,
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
      found: 'Задача {reference} уже создана. Добавьте связь с этой карточкой.',
      linking: 'Задача {reference} создана. Устанавливаем связь…',
      partial:
        'Задача {reference} создана. Сервер отклонил связь. Попробуйте связать задачу ещё раз.',
      uncertain:
        'Задача {reference} создана. Связь не подтверждена. Повтор добавит её, только если она отсутствует.',
      openCreated: 'Открыть {reference}',
      selected: 'Выбрана: {reference}',
      remove: 'Удалить связь с {reference} · {relation}',
      direction: 'Направление',
      outgoing: 'От этой задачи',
      incoming: 'К этой задаче',
    },
    chain: workItemChainMessages.ru.chain,
    inspector: 'Единица работы',
    openedBeside: 'Открыто рядом',
    resize: 'Изменить ширину панели',
    sections: 'Разделы единицы работы',
    overview: 'Обзор',
    relations: 'Связи',
    activity: 'История',
    back: 'Назад',
    loadFailed: 'Не удалось загрузить единицу работы.',
    view: {
      kanban: 'Канбан',
      list: 'Список',
      graph: 'Граф',
    },
    viewLabel: 'Представление',
    countsExclude: {
      fromSpace: 'Из пространства {space} · {state}',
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
    evidence: workItemEvidenceMessages.ru,
    ...workItemNextStepMessages.ru,
    ...workItemWatchMessages.ru,
    filter: workFilterMessages.ru.filter,
    ...viewMenuMessages.ru,
    kindLabel: 'Тип',
    state: 'Состояние',
    priority: 'Приоритет',
    previousOwner: 'Ранее отвечал',
    previousHolder: 'Ранее отвечал: {holder}',
    claim: 'Взять на себя',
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
      relatedCreation: 'проверка отправки связанной задачи (возможно, задача уже создана)',
      relatedLink: 'незавершённая привязка (созданная задача останется)',
    },
    stateMove: {
      complete: 'Закрыть {reference} со статусом «{state}»?',
      close: 'Закрыть задачу',
      question: 'Перевести в «{state}»?',
      submit: 'Перевести',
      to_check: {
        label: 'Что должен проверить владелец?',
        missing: 'Укажите, что должен проверить владелец.',
      },
      to_fix: {
        label: 'Что исправить',
        missing: 'Напишите, что исправить.',
      },
      reason: {
        label: 'Внешняя причина блокировки',
        missing: 'Укажите внешнюю причину блокировки.',
      },
    },
    moveConflict:
      'Работу изменили раньше, чем дошёл перенос. На доске её текущее состояние — повторите.',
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
      guard: refusalGuardMessages.ru,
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
    noClaim: 'Не назначен',
    moveTo: 'Перевести в',
    updated: 'Обновлено',
    source: 'Источник',
    title: 'Название',
    description: 'Описание',
    labels: 'Метки',
    parent: 'Родитель',
    create: 'Новая задача',
    cancel: 'Отмена',
    checklist: 'Условия',
    checkEvidence: 'Проверка условий',
    checkRuns: 'Последние запуски ({n})',
    checkIncomplete: 'Часть изменений не удалось прочитать.',
    checkRevision: 'редакция задачи {n}',
    checkExit: 'код выхода {n}',
    checkState: {
      current: 'Проверка прошла',
      failed: 'Проверка не прошла',
      unknown: 'Результат неизвестен',
      stale: 'Нужна повторная проверка',
      skipped: 'Пропущено',
    },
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
    linkTotals: 'Элементов {items} · Связей {links}',
    attachments: 'Прикреплено {count}',
    withSessions: '{total} · Из них сессий {sessions}',
    refsIntro: 'Сессии, коммиты, записи памяти и ссылки, прикреплённые к работе.',
    noRefs: 'Свидетельства не прикреплены.',
    refAttached: 'прикрепил {author} · {at}',
    noActivity: 'История пуста.',
    note: 'Заметка',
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
      title: 'Задача',
      goal: 'Цель и этап',
      project: 'Проект',
      state: 'Состояние',
      priority: 'Приоритет',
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
    comment_resolved: 'Решение по обсуждению',
    comment_reopened: 'Обсуждение возобновлено',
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
