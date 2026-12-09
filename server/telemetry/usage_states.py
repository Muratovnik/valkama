"""The closed vocabularies of a run's time: the clock's classes and the timeline's words.

Here, apart from the modules that use them, so that the store's declaration
(`usage_store.TIMELINE_SCHEMA`) checks against the same words without importing the
reader: the clock decides the classes (`usage_clock`), the timeline divides them into
states and keeps its calls and hooks (`usage_timeline`).
"""

from __future__ import annotations

#: The clock's classes of time: work, and each kind of time left out of it.
WORK = "work"
HUMAN = "human"
SUBAGENT = "subagent"
PARENT = "parent"
BACKGROUND = "background"
EXTERNAL = "external"
GAP = "gap"

#: The states of the timeline's state track (`usage_timeline`).
MODEL = "model"
TOOL = "tool"
COMPACTION = "compaction"
HUMAN_PROMPT = "human.prompt"
HUMAN_QUESTION = "human.question"
HUMAN_PERMISSION = "human.permission"
HUMAN_NOTICE = "human.notice"
HUMAN_PARENT = "human.parent"
STATES = (
    MODEL,
    TOOL,
    COMPACTION,
    HUMAN_PROMPT,
    HUMAN_QUESTION,
    HUMAN_PERMISSION,
    HUMAN_NOTICE,
    HUMAN_PARENT,
    SUBAGENT,
    BACKGROUND,
    EXTERNAL,
    GAP,
)

#: The kinds of row on the call track: a call, or a hook that ran for no call.
CALL = "call"
HOOK = "hook"

#: The hook events Claude Code names (its Agent SDK's `HookEvent`). A hook of another event
#: is kept with none.
HOOK_EVENTS = frozenset(
    {
        "PreToolUse",
        "PostToolUse",
        "PostToolUseFailure",
        "PostToolBatch",
        "Notification",
        "UserPromptSubmit",
        "UserPromptExpansion",
        "SessionStart",
        "SessionEnd",
        "Stop",
        "StopFailure",
        "SubagentStart",
        "SubagentStop",
        "PreCompact",
        "PostCompact",
        "PreModelSwitch",
        "PostModelSwitch",
        "PermissionRequest",
        "PermissionDenied",
        "Setup",
        "TeammateIdle",
        "TaskCreated",
        "TaskCompleted",
        "Elicitation",
        "ElicitationResult",
        "ConfigChange",
        "DirectoryAdded",
        "WorktreeCreate",
        "WorktreeRemove",
        "InstructionsLoaded",
        "CwdChanged",
        "FileChanged",
        "MessageDisplay",
    }
)

__all__ = [
    "BACKGROUND",
    "CALL",
    "COMPACTION",
    "EXTERNAL",
    "GAP",
    "HOOK",
    "HOOK_EVENTS",
    "HUMAN",
    "HUMAN_NOTICE",
    "HUMAN_PARENT",
    "HUMAN_PERMISSION",
    "HUMAN_PROMPT",
    "HUMAN_QUESTION",
    "MODEL",
    "PARENT",
    "STATES",
    "SUBAGENT",
    "TOOL",
    "WORK",
]
