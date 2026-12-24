/** What the doctor can verify about saved copies and planning records. */
export const doctorArchiveMessages = {
  en: {
    'transcript-archive': {
      title: 'Transcript archive — {archived} saved',
      detail: 'Waiting to be copied — {pending}.',
    },
    'transcript-archive-attention': {
      title: 'Transcript archive — Check copies',
      detail: 'Waiting — {pending}. Files without a record — {orphans}. Missing files — {lost}.',
      advice: {
        lost: 'Valkama cannot recover missing files. Check the original session logs or a separate backup of the archive.',
        orphans:
          'Keep files without a record until you check your backups. They may be the only copies left.',
        pending: 'Leave the server running so it can retry pending copies.',
      },
    },
    'transcript-archive-unreadable': {
      title: 'Transcript archive — Unavailable',
      detail: 'Valkama could not read the record of archived sessions.',
      fix: 'Check that the current version of Valkama can open the store, then run this check again.',
    },
    'backups-none-yet': {
      title: 'Backups — None yet',
      detail: 'Valkama takes the first snapshot before it upgrades the store schema.',
    },
    'backups-history-unknown': {
      title: 'Backups — History unavailable',
      detail:
        'No snapshot was found. Valkama cannot tell whether this store has ever been upgraded.',
      fix: 'Check for an earlier copy of the store before the next upgrade.',
    },
    'backups-unreadable': {
      title: 'Backups — No verified snapshot',
      detail: 'Valkama could not verify a migration snapshot for this store.',
      fix: 'Check folder access, then compare the store, schema and images with an independent backup.',
    },
    'store-schema-migration': {
      title: 'Store — Migration required',
      detail: 'Schema {stored} needs an upgrade before you can use this build.',
      fix: 'Stop all sessions, then run the command below.',
    },
    'store-schema-legacy': {
      title: 'Store — Earlier release required',
      detail: 'This build cannot migrate schema {stored} directly.',
      fix: 'Keep the original store and open a separate copy with Valkama 2.9 first.',
    },
    'store-schema-development': {
      title: 'Store — Development schema {stored}',
      detail: 'This build cannot migrate the development schema.',
      fix: 'Keep the original store and its images. Open a separate copy with the build that created it or restore a pre-upgrade snapshot.',
    },
    'planning-write-identity-fallback': {
      title: 'Planning changes — Unverified sessions',
      detail:
        'In the last {hours} hours, {count} changes could not be traced to a verified session: {clients}. The latest was at {at}.',
      fix: 'Check the client connection and hook registration, then check the source of the next change.',
    },
    'planning-write-other-clients': {
      title: 'Planning changes — Other clients',
      detail:
        'In the last {hours} hours, changes without a session came from clients other than Claude Code and Codex, such as scripts: {clients}. The latest was at {at}.',
    },
  },
  ru: {
    'transcript-archive': {
      title: 'Архив транскриптов — Сохранено {archived}',
      detail: 'Ждут копирования — {pending}.',
    },
    'transcript-archive-attention': {
      title: 'Архив транскриптов — Проверьте копии',
      detail:
        'Ждут копирования — {pending}. Файлов без записи — {orphans}. Не найдено на диске — {lost}.',
      advice: {
        lost: 'Valkama не может восстановить пропавшие файлы. Проверьте исходные журналы сессий или отдельную резервную копию архива.',
        orphans:
          'Сохраните файлы без записи до сверки с резервными копиями. Это могут быть единственные экземпляры.',
        pending: 'Оставьте сервер запущенным, чтобы он повторил копирование файлов из очереди.',
      },
    },
    'transcript-archive-unreadable': {
      title: 'Архив транскриптов — Недоступен',
      detail: 'Valkama не смогла прочитать сведения о сохранённых сессиях.',
      fix: 'Проверьте, открывается ли хранилище в текущей версии Valkama, и повторите проверку.',
    },
    'backups-none-yet': {
      title: 'Резервные копии — Ещё нет',
      detail: 'Valkama сделает первый снимок перед обновлением схемы хранилища.',
    },
    'backups-history-unknown': {
      title: 'Резервные копии — История неизвестна',
      detail: 'Снимков нет. Установить, обновлялась ли раньше схема этого хранилища, не удалось.',
      fix: 'Перед следующим обновлением проверьте, сохранилась ли прежняя копия хранилища.',
    },
    'backups-unreadable': {
      title: 'Резервные копии — Снимок не подтверждён',
      detail: 'Не удалось подтвердить пригодность снимка перед миграцией этого хранилища.',
      fix: 'Проверьте доступ к папке. Сверьте хранилище, схему и изображения с независимой резервной копией.',
    },
    'store-schema-migration': {
      title: 'Хранилище — Нужна миграция',
      detail: 'Для работы с этой сборкой нужно обновить схему {stored}.',
      fix: 'Остановите все сессии и выполните команду ниже.',
    },
    'store-schema-legacy': {
      title: 'Хранилище — Нужна предыдущая версия',
      detail: 'Эта сборка не поддерживает прямую миграцию со схемы {stored}.',
      fix: 'Сохраните исходное хранилище и сначала откройте отдельную копию в Valkama 2.9.',
    },
    'store-schema-development': {
      title: 'Хранилище — Экспериментальная схема {stored}',
      detail: 'Эта сборка не поддерживает миграцию с экспериментальной схемы.',
      fix: 'Сохраните исходное хранилище вместе с изображениями. Откройте отдельную копию в создавшей его сборке или восстановите снимок до обновления.',
    },
    'planning-write-identity-fallback': {
      title: 'Записи в планировании — Сессия не подтверждена',
      detail:
        'За последние {hours} ч. не удалось подтвердить сессию автора для {count} записей: {clients}. Последняя запись — {at}.',
      fix: 'Проверьте подключение клиента и регистрацию хуков. После следующего изменения проверьте его источник.',
    },
    'planning-write-other-clients': {
      title: 'Записи в планировании — Другие клиенты',
      detail:
        'За последние {hours} ч. без сессии писали не Claude Code и не Codex, а другие клиенты, например скрипты: {clients}. Последняя запись — {at}.',
    },
  },
}
