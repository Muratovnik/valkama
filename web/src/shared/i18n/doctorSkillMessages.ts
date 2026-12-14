export const doctorSkillMessages = {
  en: {
    'skill-installed': {
      title: 'Skill for {title} — Current',
      detail: 'The skill matches the release the launcher pins.',
    },
    'skill-missing': {
      title: 'Skill for {title} — Not installed',
      detail: 'Agents in {title} use the planning tools without the procedure around them.',
      fix: 'Run valkama skill install --client {client}.',
    },
    'skill-outdated': {
      title: 'Skill for {title} — Out of date',
      detail: 'The skill comes from another release than the one the launcher pins.',
      fix: 'Run valkama skill install --client {client}; valkama launcher install also refreshes it.',
    },
    'skill-unsafe': {
      title: 'Check the skill for {title}',
      detail: 'Valkama cannot safely replace the existing copy.',
      fix: 'Move the existing copy aside without following links. Then run valkama skill install --client {client}.',
    },
    'skill-drifted': {
      title: 'Skill for {title} — Edited',
      detail: 'Its files differ from the ones Valkama wrote.',
      fix: 'Run valkama skill install --client {client} --force to restore it; that discards the edits.',
    },
    'skill-unmanaged': {
      title: 'Skill for {title} — Not written by Valkama',
      detail: 'The client already has a different skill named valkama.',
      fix: 'Remove it, or replace it with valkama skill install --client {client} --force.',
    },
    'skill-no-client': {
      title: 'Valkama skill — No client',
      detail: 'Neither Claude Code nor Codex is set up for this user.',
    },
  },
  ru: {
    'skill-installed': {
      title: 'Навык для {title} — Актуален',
      detail: 'Навык совпадает с релизом, закреплённым лаунчером.',
    },
    'skill-missing': {
      title: 'Навык для {title} — Не установлен',
      detail: 'Агенты в {title} работают с инструментами планирования без описанной процедуры.',
      fix: 'Выполните valkama skill install --client {client}.',
    },
    'skill-outdated': {
      title: 'Навык для {title} — Устарел',
      detail: 'Навык взят из другого релиза, чем закреплённый лаунчером.',
      fix: 'Выполните valkama skill install --client {client}; valkama launcher install тоже его обновляет.',
    },
    'skill-unsafe': {
      title: 'Проверьте навык для {title}',
      detail: 'Valkama не может безопасно заменить текущую копию.',
      fix: 'Переместите копию в другую папку, не переходя по символическим ссылкам. Затем выполните valkama skill install --client {client}.',
    },
    'skill-drifted': {
      title: 'Навык для {title} — Изменён',
      detail: 'Его файлы отличаются от записанных Valkama.',
      fix: 'Выполните valkama skill install --client {client} --force, чтобы вернуть его; правки будут потеряны.',
    },
    'skill-unmanaged': {
      title: 'Навык для {title} — Не от Valkama',
      detail: 'В папке клиента уже есть другой навык с именем valkama.',
      fix: 'Удалите его или замените: valkama skill install --client {client} --force.',
    },
    'skill-no-client': {
      title: 'Навык Valkama — Нет клиентов',
      detail: 'Ни Claude Code, ни Codex не настроены для этого пользователя.',
    },
  },
} as const
