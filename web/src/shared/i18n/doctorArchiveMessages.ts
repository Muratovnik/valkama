/** What the doctor can verify about saved copies and planning records. */
export const doctorArchiveMessages = {
  en: {
    'transcript-archive': {
      title: 'Transcript archive',
      answer: '{archived} saved',
      detail: 'Waiting to be copied — {pending}.',
    },
    'transcript-archive-attention': {
      title: 'The session archive needs a check',
      detail:
        'Missing from disk: {lost}. Without a record in the database: {orphans}. Waiting to be copied: {pending}.',
      advice: {
        lost: 'Valkama cannot recover missing files. Check the original session logs or a separate backup of the archive.',
        orphans:
          'Keep files without a record until you check your backups. They may be the only copies left.',
        pending: 'Leave the server running so it can retry pending copies.',
      },
    },
    'transcript-archive-unreadable': {
      title: 'The session archive was not checked',
      detail: 'Whether the copies of past sessions are intact is unknown.',
      fix: 'Check again.',
    },
    'backups-none-yet': {
      title: 'Backups',
      answer: 'None yet',
      detail: 'Valkama takes the first snapshot before it upgrades the store schema.',
    },
    'backups-history-unknown': {
      title: 'Whether a backup should exist is unknown',
      detail:
        'There are no snapshots beside the database, and whether it was upgraded before could not be told.',
      fix: 'Keep a copy of the database yourself before the next update of Valkama.',
    },
    'backups-unreadable': {
      title: 'The database backup could not be confirmed',
      detail:
        'The snapshot cannot be read or does not match this database, so it may not help after a failure.',
      fix: 'Check access to the snapshot folder, then check again.',
    },
    'store-schema-migration': {
      title: 'The database needs an upgrade',
      detail:
        'This build does not work with schema {stored}: tasks are unavailable until the upgrade.',
      fix: 'Stop all sessions and run the command below.',
    },
    'store-schema-legacy': {
      title: 'The database is too old for this build',
      detail: 'It cannot be upgraded straight from schema {stored}, and its tasks are unavailable.',
      fix: 'Keep the database and open a copy of it in Valkama 2.9, which upgrades the schema.',
    },
    'store-schema-development': {
      title: 'The database is from an experimental build',
      detail: 'It cannot be upgraded from schema {stored}, and its tasks are unavailable.',
      fix: 'Keep the database with its images and restore the snapshot from before the upgrade.',
    },
    'planning-write-identity-fallback': {
      title: 'Which session changed the tasks is unknown',
      detail:
        'Such changes in the last {hours} hours: {clients}, the latest at {at}. The conversation that made them does not show them.',
      fix: 'Restart the session that changed the tasks. If the finding comes back, the technical details give the cause.',
    },
    'planning-write-other-clients': {
      title: 'Task changes',
      answer: 'Some from other programs',
      detail:
        'In the last {hours} hours these changed tasks without a session: {clients}. The latest change was at {at}.',
    },
  },
  ru: {
    'transcript-archive': {
      title: 'Архив сессий',
      answer: 'Копий: {archived}',
      detail: 'Ждут копирования — {pending}.',
    },
    'transcript-archive-attention': {
      title: 'Архив сессий требует проверки',
      detail:
        'Не найдено на диске: {lost}. Без записи в базе: {orphans}. Ждут копирования: {pending}.',
      advice: {
        lost: 'Valkama не может восстановить пропавшие файлы. Проверьте исходные журналы сессий или отдельную резервную копию архива.',
        orphans:
          'Сохраните файлы без записи до сверки с резервными копиями. Это могут быть единственные экземпляры.',
        pending: 'Оставьте сервер запущенным, чтобы он повторил копирование файлов из очереди.',
      },
    },
    'transcript-archive-unreadable': {
      title: 'Архив сессий не проверен',
      detail: 'Неизвестно, целы ли копии прошлых сессий.',
      fix: 'Повторите проверку.',
    },
    'backups-none-yet': {
      title: 'Резервные копии',
      answer: 'Ещё нет',
      detail: 'Valkama сделает первый снимок перед обновлением схемы хранилища.',
    },
    'backups-history-unknown': {
      title: 'Неизвестно, должна ли быть резервная копия',
      detail: 'Снимков рядом с базой нет, а обновлялась ли она раньше, установить не удалось.',
      fix: 'Перед следующим обновлением Valkama сохраните копию базы сами.',
    },
    'backups-unreadable': {
      title: 'Резервная копия базы не подтверждена',
      detail: 'Снимок не читается или не подходит к этой базе: при сбое он может не помочь.',
      fix: 'Проверьте доступ к папке снимков и повторите проверку.',
    },
    'store-schema-migration': {
      title: 'Базу нужно обновить',
      detail: 'Эта сборка не работает со схемой {stored}: до обновления задачи недоступны.',
      fix: 'Остановите все сессии и выполните команду ниже.',
    },
    'store-schema-legacy': {
      title: 'База слишком старая для этой сборки',
      detail: 'Сразу со схемы {stored} обновить её нельзя, задачи недоступны.',
      fix: 'Сохраните базу и откройте её копию в Valkama 2.9: та обновит схему.',
    },
    'store-schema-development': {
      title: 'База от экспериментальной сборки',
      detail: 'Обновить её со схемы {stored} нельзя, задачи недоступны.',
      fix: 'Сохраните базу вместе с изображениями и восстановите снимок, сделанный до обновления.',
    },
    'planning-write-identity-fallback': {
      title: 'Неизвестно, из какой сессии меняли задачи',
      detail:
        'За {hours} ч. таких изменений: {clients}, последнее {at}. Они не видны в беседе, где их сделали.',
      fix: 'Перезапустите сессию, которая меняла задачи. Если замечание вернётся, причина — в технических деталях.',
    },
    'planning-write-other-clients': {
      title: 'Изменения задач',
      answer: 'Есть от других программ',
      detail: 'За {hours} ч. задачи меняли без сессии: {clients}. Последнее изменение {at}.',
    },
  },
}
