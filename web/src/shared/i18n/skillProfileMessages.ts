/** The current local configuration and a hypothetical change, separate from usage. */
export const skillProfileMessages = {
  en: {
    title: 'Project skill profile',
    choose: 'Choose a project in the top bar to see its local skill settings.',
    notes:
      'Current settings for {project}. Make changes in the client. Previews never save anything.',
    help: 'What the profile covers',
    sources:
      'Checks project and user skill folders and the client’s plugin cache. Session options, permissions and managed policies may change availability.',
    limits:
      'An uncertain plugin version or project trust setting leaves the state unknown. Check the client for the final list.',
    period:
      'Skill watch counts observations by name in the selected period. A name can refer to several installations.',
    loading: 'Reading skill settings…',
    refreshing: 'Checking for changes…',
    refresh: 'Refresh settings',
    failed: 'Could not read the skill profile. Try refreshing.',
    stale: 'Refresh failed. Showing the previous settings. Refresh before previewing changes.',
    missing: 'No local profile for this project. Check its registration and folder.',
    search: 'Find an installed skill or plugin',
    noMatch: 'No matching names or locations.',
    empty: 'No skills found in the folders checked.',
    more: 'Show more from {client}',
    absent: 'Client folder not found.',
    partial: 'Some sources could not be checked. Linked folders and unsupported files are skipped.',
    unavailable: 'Could not read this client’s settings. Check the files in the client.',
    client: { claude: 'Claude Code', codex: 'Codex' },
    source: {
      project: 'Project',
      agents: 'User',
      user: 'Client folder',
      plugin: 'Plugin',
      bundled: 'Bundled',
    },
    state: {
      'on': 'Enabled',
      'off': 'Disabled',
      'unknown': 'State unknown',
      'shadowed': 'Hidden by personal skill',
      'name-only': 'Name only',
      'user-invocable-only': 'Manual use only',
      'model-only': 'Model use only',
    },
    rule: {
      default: 'Default',
      metadata: 'Skill file',
      user: 'User settings',
      project: 'Project settings',
      local: 'Local project settings',
      path: 'User rule for this file',
      name: 'User rule for this name',
    },
    seen: 'Name in this report',
    unseen: 'No records for this name in this report',
    preview: 'Preview change',
    hide: 'Close preview',
    action: '{action} · {name} · {location}',
    fromTo: '{current} → {next}',
    switches: {
      plugin: 'Plugin · {current} → {next}',
      bundled: 'Bundled skills · {current} → {next}',
    },
    target: {
      file: 'A user rule for this file in config.toml (skills.config) would affect every project using this installation.',
      skill:
        'A skillOverrides rule in .claude/settings.local.json would change this name for you in this project.',
      plugin:
        'Changing {plugin} in this project would affect the entire plugin, including other skills and tools. Individual restrictions still apply.',
      bundled:
        'Turning on bundled skills in a trusted project would affect the entire set. Individual rules still apply.',
    },
  },
  ru: {
    title: 'Профиль навыков проекта',
    choose: 'Выберите проект на верхней панели, чтобы увидеть настройки навыков.',
    notes:
      'Текущие настройки проекта «{project}». Менять их можно в клиенте. Предпросмотр ничего не сохраняет.',
    help: 'Что учитывает профиль',
    sources:
      'Проверяются папки навыков в проекте и у пользователя, а также кеш плагинов клиента. На доступность могут влиять параметры сеанса, разрешения и правила организации.',
    limits:
      'Если версию плагина или доверие к проекту определить не удалось, состояние остаётся неизвестным. Итоговый список можно проверить в клиенте.',
    period:
      'Наблюдения за выбранный период сгруппированы по имени. Одно имя может относиться к нескольким установкам.',
    loading: 'Читаем настройки навыков…',
    refreshing: 'Проверяем изменения…',
    refresh: 'Обновить настройки',
    failed: 'Не удалось прочитать профиль навыков. Попробуйте обновить настройки.',
    stale: 'Обновление не удалось. Показаны прежние данные. Для предпросмотра обновите настройки.',
    missing: 'Локальный профиль недоступен. Проверьте регистрацию проекта и его папку.',
    search: 'Поиск по навыкам и плагинам',
    noMatch: 'Совпадений по имени и пути нет.',
    empty: 'В проверенных папках навыки не найдены.',
    more: 'Показать ещё из {client}',
    absent: 'Папка клиента не найдена.',
    partial:
      'Часть источников проверить не удалось. Ссылки на папки и файлы неизвестного формата пропущены.',
    unavailable: 'Не удалось прочитать настройки клиента. Проверьте файлы в клиенте.',
    client: { claude: 'Claude Code', codex: 'Codex' },
    source: {
      project: 'Проект',
      agents: 'Пользователь',
      user: 'Папка клиента',
      plugin: 'Плагин',
      bundled: 'Встроенный',
    },
    state: {
      'on': 'Включён',
      'off': 'Выключен',
      'unknown': 'Состояние неизвестно',
      'shadowed': 'Скрыт личным навыком',
      'name-only': 'Только имя',
      'user-invocable-only': 'Только ручной вызов',
      'model-only': 'Только вызов моделью',
    },
    rule: {
      default: 'По умолчанию',
      metadata: 'Файл навыка',
      user: 'Настройки пользователя',
      project: 'Настройки проекта',
      local: 'Личные настройки проекта',
      path: 'Правило пользователя для файла',
      name: 'Правило пользователя для имени',
    },
    seen: 'Имя встречается в отчёте',
    unseen: 'В отчёте нет записей с этим именем',
    preview: 'Просмотр изменения',
    hide: 'Скрыть изменение',
    action: '{action} · {name} · {location}',
    fromTo: '{current} → {next}',
    switches: {
      plugin: 'Плагин · {current} → {next}',
      bundled: 'Набор встроенных навыков · {current} → {next}',
    },
    target: {
      file: 'Правило для файла в личном config.toml (skills.config) затронет все проекты, в которых используется эта установка.',
      skill:
        'Правило для имени в .claude/settings.local.json (skillOverrides) подействует только для вас в этом проекте.',
      plugin:
        'Изменение «{plugin}» в этом проекте затронет весь плагин, включая другие навыки и инструменты. Индивидуальные ограничения сохранятся.',
      bundled:
        'Включение встроенных навыков в доверенном проекте затронет весь набор. Индивидуальные правила продолжат действовать.',
    },
  },
} as const
