/**
 * The words of the answers a question's buttons give, by what the question is about
 * (`askedAs`) and the server's option id.
 *
 * `deeds` name what an answer does and stand in every place that names it: on its button, after
 * «Approve:» where the agent proposes it, on the button that confirms it and in the line that
 * says how the question was answered. So one word never leads to two different acts: «Accept the
 * result» is a review's alone, «Take it on» is work whose time has come, and what leaves things
 * as they are says what stays. `effects` say what comes of it. A key ending in `_goal` or
 * `_stage` is taken where the question says which of the two it is about, `later_by` where the
 * day is known, `cancel_listed` where the question lists work that is cancelled too, and `_asked` or
 * `_agent` on a close, by who asks for it, and `do_word` where the start is left to the person's
 * word. `task` is a task's question that does not say whether it is filed, moved in or moved on.
 */
export const answerWordMessages = {
  en: {
    approve: 'Approve: {deed}',
    approveCondition: 'Approve the change',
    counted: '{deed} ({n})',
    until: '{deed} until {until}',
    opens: '{deed}…',
    onWord: '{deed}, starting on your word',
    startOnWord: 'Start on my word',
    otherDay: 'another date',
    more: 'More answers',
    tells: '“{deed}”: {effect}',
    untilGone: 'The date the agent proposed has come. Choose another one.',
    toFixWritten: 'You wrote what to fix. Send the return, or clear the field to accept.',
    approved: 'Approved: {deed}',
    decidedByYou: 'You decided otherwise: {deed}',
    decided: 'Decided otherwise: {deed}',
    proposed: 'The agent proposed: {deed}',
    deeds: {
      review: { accept: 'accept the result', return: 'return to work' },
      triage: { do: 'do', later: 'put off', drop: 'don’t do' },
      goal: { do: 'do', later: 'put off', drop: 'don’t do' },
      return: { do: 'take it on', later: 'put off again', drop: 'don’t do' },
      put_off: {
        do: 'don’t put off',
        later: 'put off',
        drop: 'cancel the goal',
        drop_stage: 'cancel the stage',
      },
      task: { do: 'do', later: 'put off', out: 'keep out of the goal', drop: 'cancel the task' },
      task_filed: {
        do: 'add to the goal',
        later: 'put off',
        out: 'don’t add',
        drop: 'cancel the task',
      },
      task_moved_in: {
        do: 'move into the goal',
        later: 'put off',
        out: 'don’t move',
        drop: 'cancel the task',
      },
      task_moved_to: {
        do: 'move to “{state}”',
        later: 'put off',
        out: 'take out of the goal',
        drop: 'cancel the task',
      },
      condition: { allow: 'change the conditions', keep: 'don’t change the conditions' },
      cancel: { cancel: 'cancel', keep: 'don’t cancel' },
      confirm: {
        confirm: 'close',
        confirm_goal: 'close the goal',
        confirm_stage: 'close the stage',
        leave: 'leave open',
        leave_stage: 'leave open',
      },
    },
    effects: {
      record: 'Sending records the chosen fields and comments for the requester.',
      review: {
        accept: 'The task closes as completed.',
        return: 'The task goes back to work.',
        return_word: 'The task goes back, but agents do not take it until you say start.',
      },
      triage: {
        do: 'The goal is accepted, and agents can take the ticked findings at once.',
        do_word: 'The goal is accepted, but agents do not take the findings until you say start.',
        later: 'The goal waits with the ticked findings until the date you choose.',
        later_by: 'The goal waits with the ticked findings until {until}.',
        drop: 'The goal and the ticked findings are cancelled.',
      },
      goal: {
        do: 'The goal is accepted, and agents can take its tasks at once.',
        do_word: 'The goal is accepted, but agents do not take its tasks until you say start.',
        later: 'The goal waits until the date you choose.',
        drop: 'The goal and the open work under it are cancelled.',
      },
      return: {
        do: 'Agents can take this work at once.',
        do_word: 'The work is accepted, but agents do not take it until you say start.',
        later: 'The question comes back when the new date does.',
        drop: 'This work is cancelled.',
      },
      put_off: {
        do: 'Everything stays as it is: the work is accepted, and agents can take it.',
        do_word: 'Everything stays as it is: the work is accepted and waits for your word.',
        later: 'The work waits until the date you choose.',
        later_by: 'The work waits until {until}, and agents do not take it.',
        drop: 'The goal and the open work under it are cancelled.',
        drop_stage: 'The stage and the open work under it are cancelled.',
      },
      task: { drop: 'The task is cancelled.' },
      task_filed: {
        do: 'The task joins {goal}, and agents can take it at once.',
        do_word: 'The task joins {goal}, but agents do not take it until you say start.',
        later: 'The task stays in {goal} and waits until the date you choose.',
        out: 'The task leaves {goal} and goes back to triage.',
        drop: 'The task is cancelled.',
      },
      task_moved_in: {
        do: 'The task moves into {goal} and counts as accepted.',
        later: 'The task moves into {goal} and waits until the date you choose.',
        out: 'The task stays where it is now.',
        drop: 'The task is cancelled.',
      },
      task_moved_to: {
        do: 'The task moves to “{state}” and stays in {goal}.',
        later: 'The task stays in {goal} and waits until the date you choose.',
        out: 'The task leaves {goal} and goes back to triage.',
        drop: 'The task is cancelled.',
      },
      condition: {
        allow: 'The conditions change as shown above.',
        keep: 'The conditions stay as they were.',
      },
      cancel: {
        cancel: 'This work is cancelled.',
        cancel_listed: 'This work and the work listed above are cancelled.',
        keep: 'Everything stays as it is.',
      },
      confirm: {
        confirm: 'It closes as completed.',
        confirm_asked: 'It closes as completed, with the remaining conditions ticked.',
        leave: 'It stays open.',
        leave_asked: 'It stays open, and the next session here can close it.',
        leave_agent: 'It stays open, and the next session here can close it.',
      },
    },
  },
  ru: {
    approve: 'Одобрить: {deed}',
    approveCondition: 'Одобрить изменение',
    counted: '{deed} ({n})',
    until: '{deed} до {until}',
    opens: '{deed}…',
    onWord: '{deed}, начать по вашему слову',
    startOnWord: 'Начать по моему слову',
    otherDay: 'другой срок',
    more: 'Ещё ответы',
    tells: '«{deed}»: {effect}',
    untilGone: 'Срок, который предложил агент, уже наступил. Выберите другой.',
    toFixWritten: 'Вы написали, что исправить. Отправьте возврат или очистите поле, чтобы принять.',
    approved: 'Одобрено: {deed}',
    decidedByYou: 'Вы решили иначе: {deed}',
    decided: 'Решено иначе: {deed}',
    proposed: 'Агент предлагал: {deed}',
    deeds: {
      review: { accept: 'принять результат', return: 'вернуть в работу' },
      triage: { do: 'делать', later: 'отложить', drop: 'не делать' },
      goal: { do: 'делать', later: 'отложить', drop: 'не делать' },
      return: { do: 'взять в работу', later: 'отложить снова', drop: 'не делать' },
      put_off: {
        do: 'не откладывать',
        later: 'отложить',
        drop: 'отменить цель',
        drop_stage: 'отменить этап',
      },
      task: {
        do: 'делать',
        later: 'отложить',
        out: 'не оставлять в цели',
        drop: 'отменить задачу',
      },
      task_filed: {
        do: 'добавить в цель',
        later: 'отложить',
        out: 'не добавлять',
        drop: 'отменить задачу',
      },
      task_moved_in: {
        do: 'перенести в цель',
        later: 'отложить',
        out: 'не переносить',
        drop: 'отменить задачу',
      },
      task_moved_to: {
        do: 'перевести в «{state}»',
        later: 'отложить',
        out: 'вынести из цели',
        drop: 'отменить задачу',
      },
      condition: { allow: 'изменить условия', keep: 'не менять условия' },
      cancel: { cancel: 'отменить', keep: 'не отменять' },
      confirm: {
        confirm: 'закрыть',
        confirm_goal: 'закрыть цель',
        confirm_stage: 'закрыть этап',
        leave: 'оставить открытой',
        leave_stage: 'оставить открытым',
      },
    },
    effects: {
      record: 'После отправки автор вопроса получит выбранные ответы и комментарии.',
      review: {
        accept: 'Задача закроется как выполненная.',
        return: 'Задача вернётся в работу.',
        return_word: 'Задача вернётся, но агенты не возьмут её, пока вы не скажете начать.',
      },
      triage: {
        do: 'Цель будет принята, и агенты смогут сразу взять отмеченные находки.',
        do_word: 'Цель будет принята, но агенты не возьмут находки, пока вы не скажете начать.',
        later: 'Цель с отмеченными находками будет ждать выбранного срока.',
        later_by: 'Цель с отмеченными находками будет ждать до {until}.',
        drop: 'Цель и отмеченные находки будут отменены.',
      },
      goal: {
        do: 'Цель будет принята, и агенты смогут сразу взять её задачи.',
        do_word: 'Цель будет принята, но агенты не возьмут её задачи, пока вы не скажете начать.',
        later: 'Цель будет ждать выбранного срока.',
        drop: 'Цель и открытая работа под ней будут отменены.',
      },
      return: {
        do: 'Агенты смогут сразу взять эту работу.',
        do_word: 'Работа будет принята, но агенты не возьмут её, пока вы не скажете начать.',
        later: 'Вопрос вернётся, когда наступит новый срок.',
        drop: 'Эта работа будет отменена.',
      },
      put_off: {
        do: 'Всё останется как есть: работа принята, и агенты могут её брать.',
        do_word: 'Всё останется как есть: работа принята и ждёт вашего слова.',
        later: 'Работа будет ждать выбранного срока.',
        later_by: 'Работа будет ждать до {until}, и агенты её не возьмут.',
        drop: 'Цель и открытая работа под ней будут отменены.',
        drop_stage: 'Этап и открытая работа под ним будут отменены.',
      },
      task: { drop: 'Задача будет отменена.' },
      task_filed: {
        do: 'Задача войдёт в {goal}, и агенты смогут сразу её взять.',
        do_word: 'Задача войдёт в {goal}, но агенты не возьмут её, пока вы не скажете начать.',
        later: 'Задача останется в {goal} и будет ждать выбранного срока.',
        out: 'Задача выйдет из {goal} и вернётся в разбор.',
        drop: 'Задача будет отменена.',
      },
      task_moved_in: {
        do: 'Задача перейдёт в {goal} и будет считаться принятой.',
        later: 'Задача перейдёт в {goal} и будет ждать выбранного срока.',
        out: 'Задача останется там, где она сейчас.',
        drop: 'Задача будет отменена.',
      },
      task_moved_to: {
        do: 'Задача перейдёт в «{state}» и останется в {goal}.',
        later: 'Задача останется в {goal} и будет ждать выбранного срока.',
        out: 'Задача выйдет из {goal} и вернётся в разбор.',
        drop: 'Задача будет отменена.',
      },
      condition: {
        allow: 'Условия изменятся так, как показано выше.',
        keep: 'Условия останутся прежними.',
      },
      cancel: {
        cancel: 'Эта работа будет отменена.',
        cancel_listed: 'Эта и перечисленная выше работа будут отменены.',
        keep: 'Всё останется как есть.',
      },
      confirm: {
        confirm: 'Карточка закроется как выполненная.',
        confirm_asked: 'Карточка закроется как выполненная, оставшиеся условия будут отмечены.',
        leave: 'Карточка останется открытой.',
        leave_asked: 'Карточка останется открытой, её сможет закрыть следующая сессия.',
        leave_agent: 'Карточка останется открытой, её сможет закрыть следующая сессия.',
      },
    },
  },
}
