-- Fresh schema 36 from the last build at it, commit 56c45537. SQLite creates FTS shadow tables.
CREATE TABLE planning_spaces(
    planning_space_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    key TEXT NOT NULL UNIQUE,
    provider_kind TEXT NOT NULL DEFAULT 'local' CHECK(provider_kind IN ('local')),
    next_number INTEGER NOT NULL DEFAULT 1 CHECK(next_number >= 1),
    launch_place TEXT NOT NULL DEFAULT 'space'
        CHECK(launch_place IN ('space','item_project')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    UNIQUE(name)
);
CREATE TABLE workflows(
    workflow_id TEXT PRIMARY KEY,
    planning_space_id TEXT NOT NULL
        REFERENCES planning_spaces(planning_space_id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    initial_state_id TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    UNIQUE(planning_space_id, name)
);
CREATE TABLE workflow_states(
    state_id TEXT PRIMARY KEY,
    workflow_id TEXT NOT NULL REFERENCES workflows(workflow_id) ON DELETE CASCADE,
    key TEXT NOT NULL,
    name TEXT NOT NULL,
    category TEXT NOT NULL CHECK(category IN ('triage','deferred','ready','active','review','completed','blocked','cancelled','container')),
    position INTEGER NOT NULL,
    is_terminal INTEGER NOT NULL DEFAULT 0 CHECK(is_terminal IN (0,1)),
    UNIQUE(workflow_id, key),
    UNIQUE(workflow_id, position)
);
CREATE TABLE workflow_transitions(
    workflow_id TEXT NOT NULL REFERENCES workflows(workflow_id) ON DELETE CASCADE,
    from_state_id TEXT NOT NULL REFERENCES workflow_states(state_id) ON DELETE CASCADE,
    to_state_id TEXT NOT NULL REFERENCES workflow_states(state_id) ON DELETE CASCADE,
    PRIMARY KEY(workflow_id, from_state_id, to_state_id)
);
CREATE TABLE work_items(
    work_item_id TEXT PRIMARY KEY,
    planning_space_id TEXT NOT NULL
        REFERENCES planning_spaces(planning_space_id) ON DELETE CASCADE,
    number INTEGER NOT NULL CHECK(number >= 1),
    workflow_id TEXT NOT NULL REFERENCES workflows(workflow_id),
    state_id TEXT NOT NULL REFERENCES workflow_states(state_id),
    kind TEXT NOT NULL DEFAULT 'task' CHECK(kind IN ('bug','container','improvement','task')),
    parent_id TEXT REFERENCES work_items(work_item_id),
    priority TEXT NOT NULL DEFAULT 'medium' CHECK(priority IN ('low','medium','high','urgent')),
    claim_ref TEXT NOT NULL DEFAULT '',
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    summary TEXT NOT NULL DEFAULT '',
    summary_comment_id INTEGER REFERENCES work_item_comments(id) ON DELETE SET NULL,
    labels TEXT NOT NULL DEFAULT '[]',
    source TEXT NOT NULL DEFAULT '',
    checklist TEXT NOT NULL DEFAULT '[]',
    revision INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    -- The write call that took the current claim: its session, agent, time and
    -- whether that identity was confirmed are read from that row, so they are
    -- never a second copy here. NULL for a claim recorded before identity
    -- existed, and for one an older build wrote; see `migrate_identity`.
    claim_call_id INTEGER REFERENCES execution_events(id),
    -- Why the item was accepted (`model.ACCEPTANCE_BASES`) and when; both null
    -- until it is. When work on it first started: set once, never cleared, and
    -- never on a container, whose start is read from the work under it.
    acceptance TEXT CHECK(acceptance IS NULL OR acceptance IN ('owner','assignment','inherited','label_rule','agent','migrated')),
    accepted_at TEXT,
    started_at TEXT,
    UNIQUE(planning_space_id, number)
);
CREATE INDEX work_items_state ON work_items(planning_space_id, state_id);
CREATE TRIGGER work_items_state_fits_kind_insert BEFORE INSERT ON work_items BEGIN
    SELECT RAISE(ABORT, 'only a container stands in the service state')
    WHERE NEW.kind != 'container' AND EXISTS (
        SELECT 1 FROM workflow_states s
        WHERE s.state_id = NEW.state_id AND s.category = 'container'
    );
    SELECT RAISE(ABORT, 'a container never stands in ready, active, review or blocked')
    WHERE NEW.kind = 'container' AND EXISTS (
        SELECT 1 FROM workflow_states s
        WHERE s.state_id = NEW.state_id AND s.category IN ('ready','active','review','blocked')
    );
    SELECT RAISE(ABORT, 'accepted work stands only with the basis it was accepted on')
    WHERE NEW.acceptance IS NULL AND EXISTS (
        SELECT 1 FROM workflow_states s
        WHERE s.state_id = NEW.state_id AND s.category IN ('ready','active','review','blocked','completed','container')
    );
END;
CREATE TRIGGER work_items_state_fits_kind_update BEFORE UPDATE OF state_id, kind, acceptance ON work_items BEGIN
    SELECT RAISE(ABORT, 'only a container stands in the service state')
    WHERE NEW.kind != 'container' AND EXISTS (
        SELECT 1 FROM workflow_states s
        WHERE s.state_id = NEW.state_id AND s.category = 'container'
    );
    SELECT RAISE(ABORT, 'a container never stands in ready, active, review or blocked')
    WHERE NEW.kind = 'container' AND EXISTS (
        SELECT 1 FROM workflow_states s
        WHERE s.state_id = NEW.state_id AND s.category IN ('ready','active','review','blocked')
    );
    SELECT RAISE(ABORT, 'accepted work stands only with the basis it was accepted on')
    WHERE NEW.acceptance IS NULL AND EXISTS (
        SELECT 1 FROM workflow_states s
        WHERE s.state_id = NEW.state_id AND s.category IN ('ready','active','review','blocked','completed','container')
    );
END;
CREATE INDEX work_items_parent ON work_items(parent_id);
CREATE UNIQUE INDEX work_items_improvement_source
  ON work_items(source) WHERE source LIKE 'improvement://%';
CREATE TABLE work_item_links(
    id INTEGER PRIMARY KEY,
    from_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    to_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('blocks','discovered-from','duplicates','relates-to')),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    UNIQUE(from_id, to_id, kind)
);
CREATE INDEX work_item_links_to ON work_item_links(to_id, kind);
CREATE TABLE work_item_comments(
    id INTEGER PRIMARY KEY,
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    author TEXT NOT NULL DEFAULT 'agent',
    body TEXT NOT NULL,
    report TEXT NOT NULL DEFAULT '',
    checklist_item_id TEXT,
    checklist_item_text TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    call_id INTEGER REFERENCES execution_events(id),
    reply_to INTEGER REFERENCES work_item_comments(id) ON DELETE CASCADE,
    reply_to_request TEXT REFERENCES work_item_requests(request_id) ON DELETE CASCADE,
    awaits_reply INTEGER NOT NULL DEFAULT 0 CHECK(awaits_reply IN (0,1))
);
CREATE INDEX work_item_comments_item ON work_item_comments(work_item_id, id);
CREATE TABLE work_item_refs(
    id INTEGER PRIMARY KEY,
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('memory','session','url')),
    value TEXT NOT NULL,
    label TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL DEFAULT 'agent',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    call_id INTEGER REFERENCES execution_events(id),
    UNIQUE(work_item_id, kind, value)
);
CREATE TABLE work_item_events(
    id INTEGER PRIMARY KEY,
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    action TEXT NOT NULL CHECK(action IN ('created','transitioned','claimed','released','taken_over','linked','unlinked','checklist_replaced','checklist_claimed','checklist_taken_over','checklist_released','checklist_completed','checklist_reopened','summarized','execution_attached','overridden','request_created','request_answered','request_declined','request_expired','comment_resolved','comment_reopened','request_changed','mentioned','labels_changed','accepted','opened','child_left','awaiting_confirmation','returned','converted','checklist_removed','split_off','split_from','action_dropped','commit_attached','commit_detached','commit_rewritten','triage_seen','watch_set','watch_fired','watch_expired','watch_cancelled','option_action','estimated')),
    detail TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL DEFAULT 'agent',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    call_id INTEGER REFERENCES execution_events(id)
);
CREATE INDEX work_item_events_item ON work_item_events(work_item_id, id);
CREATE INDEX work_item_events_entered ON work_item_events(work_item_id, id, action, created_at) WHERE action IN ('created', 'transitioned', 'opened');
CREATE INDEX work_item_events_released ON work_item_events(work_item_id, id, detail) WHERE action = 'released';
CREATE TABLE work_item_requests(
    request_id TEXT PRIMARY KEY,
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK(kind IN ('question','decision')),
    prompt TEXT NOT NULL,
    fields_json TEXT NOT NULL,
    answers_json TEXT,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','answered','declined','expired')),
    author TEXT NOT NULL,
    answered_by TEXT NOT NULL DEFAULT '',
    execution_id TEXT REFERENCES executions(execution_id),
    session_id TEXT REFERENCES sessions(id),
    expires_at TEXT,
    created_at TEXT NOT NULL,
    resolved_at TEXT,
    revision INTEGER NOT NULL DEFAULT 0,
    expired_reason TEXT CHECK(expired_reason IN ('deadline','withdrawn','execution_closed','item_completed','item_cancelled')),
    answer_version INTEGER NOT NULL DEFAULT 0,
    comment_id INTEGER REFERENCES work_item_comments(id) ON DELETE CASCADE,
    addressee TEXT REFERENCES sessions(id),
    purpose TEXT CHECK(purpose IS NULL OR purpose IN ('review','confirm','return','goal','task','cancel','condition','consent','triage')),
    action_id TEXT REFERENCES pending_actions(action_id) ON DELETE CASCADE,
    prompt_key TEXT,
    prompt_values TEXT,
    option_results TEXT,
    CHECK((prompt_key IS NULL) = (prompt_values IS NULL))
);
CREATE INDEX work_item_requests_item ON work_item_requests(work_item_id,created_at);
CREATE INDEX work_item_requests_addressee ON work_item_requests(addressee, status) WHERE addressee IS NOT NULL;
CREATE TABLE work_item_request_answers(
    request_id TEXT NOT NULL REFERENCES work_item_requests(request_id) ON DELETE CASCADE,
    version INTEGER NOT NULL CHECK(version >= 1),
    answers_json TEXT NOT NULL,
    answered_by TEXT NOT NULL,
    answered_at TEXT NOT NULL,
    call_id INTEGER REFERENCES execution_events(id),
    PRIMARY KEY(request_id, version)
);
CREATE TABLE pinned_work_items(
    work_item_id TEXT PRIMARY KEY REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    pinned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    call_id INTEGER REFERENCES execution_events(id)
);
CREATE TABLE work_item_subscriptions(
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    session_id TEXT NOT NULL,
    agent_id TEXT NOT NULL DEFAULT '',
    follows INTEGER NOT NULL CHECK(follows IN (0,1)),
    call_id INTEGER NOT NULL REFERENCES execution_events(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    heard_after INTEGER REFERENCES execution_events(id),
    PRIMARY KEY(work_item_id, session_id, agent_id)
);
CREATE INDEX work_item_subscriptions_session
    ON work_item_subscriptions(session_id, agent_id);
CREATE TABLE work_item_images(
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    sha256 TEXT NOT NULL CHECK(length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
    media_type TEXT NOT NULL
        CHECK(media_type IN ('image/png','image/jpeg','image/webp','image/gif')),
    size INTEGER NOT NULL CHECK(size BETWEEN 1 AND 10485760),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    call_id INTEGER REFERENCES execution_events(id),
    PRIMARY KEY(work_item_id, sha256)
);
CREATE INDEX work_item_images_sha256 ON work_item_images(sha256);
CREATE TABLE work_item_waiting_notices(
    notice_id INTEGER PRIMARY KEY,
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    scope TEXT NOT NULL CHECK(scope IN ('tree','space')),
    from_call INTEGER NOT NULL REFERENCES execution_events(id),
    created_call INTEGER NOT NULL REFERENCES execution_events(id),
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    delivered_session TEXT,
    delivered_agent TEXT NOT NULL DEFAULT '',
    delivered_call INTEGER REFERENCES execution_events(id),
    delivered_at TEXT,
    CHECK((delivered_call IS NULL) = (delivered_at IS NULL))
);
CREATE UNIQUE INDEX work_item_waiting_notices_open ON work_item_waiting_notices(work_item_id, scope) WHERE delivered_call IS NULL;
CREATE INDEX work_item_waiting_notices_delivered ON work_item_waiting_notices(delivered_session, notice_id) WHERE delivered_call IS NOT NULL;
CREATE TABLE work_item_confirmations(
    work_item_id TEXT PRIMARY KEY REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    since TEXT NOT NULL,
    call_id INTEGER REFERENCES execution_events(id),
    request_id TEXT REFERENCES work_item_requests(request_id),
    left_at TEXT
);
CREATE TABLE work_item_deferrals(
    work_item_id TEXT PRIMARY KEY REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    until_at TEXT,
    until_item_id TEXT REFERENCES work_items(work_item_id),
    until_comments INTEGER,
    comments_after INTEGER,
    reason TEXT NOT NULL,
    call_id INTEGER REFERENCES execution_events(id),
    since TEXT NOT NULL,
    reached_at TEXT,
    CHECK(until_item_id IS NULL OR (until_at IS NULL AND until_comments IS NULL)),
    CHECK(until_at IS NOT NULL OR until_item_id IS NOT NULL OR until_comments IS NOT NULL),
    CHECK((until_comments IS NULL) = (comments_after IS NULL)),
    CHECK(until_comments IS NULL OR until_comments BETWEEN 1 AND 999)
);
CREATE INDEX work_item_deferrals_until_at ON work_item_deferrals(until_at) WHERE until_at IS NOT NULL;
CREATE INDEX work_item_deferrals_until_item ON work_item_deferrals(until_item_id) WHERE until_item_id IS NOT NULL;
CREATE TABLE participation_settings(
    planning_space_id TEXT REFERENCES planning_spaces(planning_space_id) ON DELETE CASCADE,
    key TEXT NOT NULL CHECK(key IN ('queue','estimate_required','finding','proposed_goal','task_in_goal','decision','cancel_outside','cancel_shared','condition','goal_close','goal_defer','triage_reminder','triage_age_days','triage_count','lease_quiet_days','recent_close_minutes')),
    value TEXT NOT NULL,
    call_id INTEGER REFERENCES execution_events(id),
    updated_at TEXT NOT NULL
);
CREATE UNIQUE INDEX participation_settings_scope ON participation_settings(ifnull(planning_space_id, ''), key);
CREATE TABLE label_settings(
    planning_space_id TEXT REFERENCES planning_spaces(planning_space_id) ON DELETE CASCADE,
    label TEXT NOT NULL,
    ready INTEGER CHECK(ready IN (0, 1)),
    description TEXT,
    call_id INTEGER REFERENCES execution_events(id),
    updated_at TEXT NOT NULL,
    CHECK(ready IS NOT NULL OR description IS NOT NULL)
);
CREATE UNIQUE INDEX label_settings_scope ON label_settings(ifnull(planning_space_id, ''), label);
CREATE TABLE agent_decisions(
    event_id INTEGER PRIMARY KEY REFERENCES work_item_events(id) ON DELETE CASCADE,
    point TEXT NOT NULL CHECK(point IN ('finding','proposed_goal','task_in_goal','decision','cancel_outside','cancel_shared','condition','goal_close','goal_defer','assignment')),
    what TEXT NOT NULL,
    what_key TEXT,
    what_values TEXT,
    CHECK((what_key IS NULL) = (what_values IS NULL))
);
CREATE TABLE pending_actions(
    action_id TEXT PRIMARY KEY,
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    point TEXT NOT NULL CHECK(point IN ('finding','proposed_goal','task_in_goal','cancel_outside','cancel_shared','condition','goal_close','goal_defer')),
    action_json TEXT NOT NULL,
    asked_call INTEGER NOT NULL REFERENCES execution_events(id),
    created_at TEXT NOT NULL,
    outcome TEXT CHECK(outcome IN ('carried_out','declined','dropped','withdrawn')),
    ended_call INTEGER REFERENCES execution_events(id),
    ended_at TEXT,
    CHECK((outcome IS NULL) = (ended_at IS NULL))
);
CREATE UNIQUE INDEX pending_actions_open ON pending_actions(work_item_id, point) WHERE outcome IS NULL;
CREATE INDEX work_item_requests_action ON work_item_requests(action_id) WHERE action_id IS NOT NULL;
CREATE TABLE work_item_projects(
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    project_id TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('named','commits','migrated')),
    PRIMARY KEY(work_item_id, project_id)
) WITHOUT ROWID;
CREATE INDEX work_item_projects_by_project ON work_item_projects(project_id);
CREATE TABLE commits(
    commit_id INTEGER PRIMARY KEY,
    project_id TEXT,
    hash TEXT NOT NULL CHECK(length(hash) BETWEEN 7 AND 64 AND hash NOT GLOB '*[^0-9a-f]*'),
    subject TEXT NOT NULL DEFAULT '',
    committed_at TEXT,
    session_id TEXT,
    agent_id TEXT,
    client TEXT,
    reported_at TEXT NOT NULL,
    rewritten_to INTEGER REFERENCES commits(commit_id),
    rewrite_recorded_ns INTEGER
);
CREATE UNIQUE INDEX commits_pair ON commits(COALESCE(project_id, ''), hash);
CREATE INDEX commits_session ON commits(session_id, reported_at);
CREATE TABLE work_item_commits(
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    commit_id INTEGER NOT NULL REFERENCES commits(commit_id),
    attached_by TEXT NOT NULL CHECK(attached_by IN ('server','manual','migrated')),
    label TEXT NOT NULL DEFAULT '',
    author TEXT NOT NULL DEFAULT 'agent',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    call_id INTEGER REFERENCES execution_events(id),
    PRIMARY KEY(work_item_id, commit_id)
);
CREATE INDEX work_item_commits_by_commit ON work_item_commits(commit_id);
CREATE TABLE work_item_baselines(
    work_item_id TEXT PRIMARY KEY REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    tasks INTEGER NOT NULL CHECK(tasks >= 0),
    basis TEXT NOT NULL CHECK(basis IN ('accepted','started')),
    taken_at TEXT NOT NULL
) WITHOUT ROWID;
CREATE TABLE triage_marks(
    work_item_id TEXT PRIMARY KEY REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    seen_at TEXT NOT NULL,
    author TEXT NOT NULL,
    call_id INTEGER REFERENCES execution_events(id)
);
CREATE TRIGGER triage_marks_item_moved
AFTER UPDATE OF state_id, parent_id ON work_items
WHEN NEW.state_id IS NOT OLD.state_id OR NEW.parent_id IS NOT OLD.parent_id
BEGIN DELETE FROM triage_marks WHERE work_item_id = NEW.work_item_id; END;
CREATE TRIGGER triage_marks_comment
AFTER INSERT ON work_item_comments
BEGIN DELETE FROM triage_marks WHERE work_item_id = NEW.work_item_id; END;
CREATE TRIGGER triage_marks_thread_moved
AFTER UPDATE OF work_item_id ON work_item_comments
WHEN NEW.work_item_id IS NOT OLD.work_item_id
BEGIN DELETE FROM triage_marks WHERE work_item_id = NEW.work_item_id; END;
CREATE TRIGGER triage_marks_question
AFTER INSERT ON work_item_requests
WHEN NEW.status = 'pending' AND NEW.comment_id IS NULL AND NEW.addressee IS NULL
BEGIN DELETE FROM triage_marks WHERE work_item_id = NEW.work_item_id; END;
CREATE TRIGGER triage_marks_question_moved
AFTER UPDATE OF work_item_id ON work_item_requests
WHEN NEW.work_item_id IS NOT OLD.work_item_id AND NEW.status = 'pending' AND NEW.comment_id IS NULL AND NEW.addressee IS NULL
BEGIN DELETE FROM triage_marks WHERE work_item_id = NEW.work_item_id; END;
CREATE TABLE work_item_watches(
    watch_id TEXT PRIMARY KEY,
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    condition TEXT NOT NULL CHECK(condition IN ('state','answer','silence','moment','signal','script')),
    target_item_id TEXT,
    target_state TEXT,
    request_id TEXT,
    quiet_days INTEGER,
    at TEXT,
    at_source TEXT CHECK(at_source IS NULL OR at_source IN ('quota')),
    signal TEXT,
    script_hash TEXT REFERENCES watch_scripts(script_hash),
    action TEXT NOT NULL CHECK(action IN ('wake','triage','ask')),
    wakes TEXT NOT NULL CHECK(wakes IN ('all','setter')),
    session_id TEXT NOT NULL,
    agent_id TEXT,
    set_call INTEGER REFERENCES execution_events(id),
    since TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'waiting' CHECK(state IN ('waiting','fired','expired','cancelled')),
    ended_at TEXT,
    ended_call INTEGER REFERENCES execution_events(id),
    ended_event INTEGER,
    outcome TEXT,
    note TEXT,
    outcome_key TEXT,
    outcome_values TEXT CHECK((outcome_key IS NULL) = (outcome_values IS NULL)),
    CHECK((state = 'waiting') = (ended_at IS NULL)),
    CHECK(CASE condition WHEN 'state' THEN target_item_id IS NOT NULL AND target_state IS NOT NULL WHEN 'answer' THEN request_id IS NOT NULL WHEN 'silence' THEN quiet_days IS NOT NULL AND (target_item_id IS NOT NULL OR request_id IS NOT NULL) WHEN 'moment' THEN at IS NOT NULL WHEN 'script' THEN script_hash IS NOT NULL ELSE signal IS NOT NULL END)
);
CREATE INDEX work_item_watches_item ON work_item_watches(work_item_id, state);
CREATE INDEX work_item_watches_target ON work_item_watches(target_item_id) WHERE state = 'waiting' AND target_item_id IS NOT NULL;
CREATE INDEX work_item_watches_request ON work_item_watches(request_id) WHERE state = 'waiting' AND request_id IS NOT NULL;
CREATE INDEX work_item_watches_session ON work_item_watches(session_id) WHERE state = 'waiting';
CREATE INDEX work_item_watches_expires ON work_item_watches(expires_at) WHERE state = 'waiting';
CREATE TABLE watch_scripts(
    script_hash TEXT PRIMARY KEY CHECK(length(script_hash) = 64),
    text_json TEXT NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('asked','approved','refused','revoked')),
    request_id TEXT,
    decided_call INTEGER REFERENCES execution_events(id),
    decided_at TEXT,
    created_at TEXT NOT NULL,
    started_at TEXT
);
CREATE INDEX watch_scripts_request ON watch_scripts(request_id);
CREATE TABLE watch_script_runs(
    watch_id TEXT PRIMARY KEY REFERENCES work_item_watches(watch_id) ON DELETE CASCADE,
    every_minutes INTEGER NOT NULL,
    timeout_seconds INTEGER NOT NULL,
    next_at TEXT NOT NULL,
    ran_at TEXT,
    result TEXT,
    output TEXT,
    errors INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE watch_runner(
    id INTEGER PRIMARY KEY CHECK(id = 1),
    process_id INTEGER NOT NULL,
    started_at TEXT NOT NULL,
    passed_at TEXT NOT NULL
);
CREATE TABLE work_item_check_receipts(
    id INTEGER PRIMARY KEY,
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    client TEXT NOT NULL,
    session_id TEXT NOT NULL,
    agent_id TEXT NOT NULL,
    tool_use_id TEXT NOT NULL,
    project_id TEXT NOT NULL,
    worktree TEXT NOT NULL,
    command TEXT NOT NULL,
    exit_code INTEGER,
    failed INTEGER NOT NULL CHECK(failed IN (0,1)),
    revision INTEGER NOT NULL,
    head TEXT NOT NULL,
    fingerprint TEXT NOT NULL,
    dirty_paths TEXT NOT NULL,
    conditions TEXT NOT NULL,
    recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    UNIQUE(client,session_id,agent_id,tool_use_id)
);
CREATE INDEX work_item_check_receipts_item ON work_item_check_receipts(work_item_id,id);
CREATE TABLE work_item_description_versions(
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    revision INTEGER NOT NULL,
    description TEXT NOT NULL,
    replaced_by TEXT NOT NULL,
    replaced_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    PRIMARY KEY(work_item_id,revision)
);
CREATE TABLE work_item_estimates(
    estimate_id INTEGER PRIMARY KEY,
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    step_id TEXT,
    minutes INTEGER NOT NULL CHECK(minutes BETWEEN 1 AND 6000),
    named_at TEXT NOT NULL,
    call_id INTEGER REFERENCES execution_events(id)
);
CREATE INDEX work_item_estimates_item
    ON work_item_estimates(work_item_id, step_id, estimate_id);
CREATE TABLE sessions(
    id TEXT PRIMARY KEY,
    client TEXT NOT NULL,
    cwd TEXT NOT NULL DEFAULT '',
    label TEXT NOT NULL DEFAULT '',
    work_item_id TEXT,
    status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','ended','failed')),
    attention TEXT NOT NULL DEFAULT '',
    attention_seen INTEGER NOT NULL DEFAULT 0,
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    last_seen TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    ended_at TEXT,
    parent_session_id TEXT NOT NULL DEFAULT '',
    agent_id TEXT NOT NULL DEFAULT '',
    transcript_path TEXT NOT NULL DEFAULT '',
    client_version TEXT NOT NULL DEFAULT '',
    opened_in TEXT NOT NULL DEFAULT '',
    opened_host TEXT NOT NULL DEFAULT '',
    opened_folder TEXT NOT NULL DEFAULT '',
    host_session_id TEXT NOT NULL DEFAULT ''
);
CREATE TABLE session_events(
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    klass TEXT NOT NULL CHECK(klass IN ('analytics','stream')),
    kind TEXT NOT NULL,
    tool TEXT NOT NULL DEFAULT '',
    server TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT '',
    detail TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX session_events_session ON session_events(session_id, id);
CREATE INDEX session_events_klass ON session_events(klass, id);
CREATE TABLE execution_events(
    id INTEGER PRIMARY KEY,
    event_uid TEXT NOT NULL UNIQUE,
    kind TEXT NOT NULL,
    identity_state TEXT NOT NULL,
    identity_source TEXT NOT NULL,
    delivery TEXT NOT NULL DEFAULT 'direct',
    received_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
    occurred_at TEXT,
    spooled_at TEXT,
    client TEXT,
    client_version TEXT,
    hook_event TEXT,
    tool TEXT,
    session_id TEXT,
    agent_id TEXT,
    agent_type TEXT,
    parent_session_id TEXT,
    turn_id TEXT,
    tool_use_id TEXT,
    permission_mode TEXT,
    model TEXT,
    source TEXT,
    reason TEXT,
    cwd TEXT,
    transcript_path TEXT,
    archive_path TEXT,
    archive_sha256 TEXT,
    work_item_id TEXT
);
CREATE INDEX execution_events_session
    ON execution_events(session_id, id) WHERE session_id IS NOT NULL;
CREATE TRIGGER execution_events_append_only_update
BEFORE UPDATE ON execution_events
BEGIN
    SELECT RAISE(ABORT, 'execution_events is append-only');
END;
CREATE TRIGGER execution_events_append_only_delete
BEFORE DELETE ON execution_events
BEGIN
    SELECT RAISE(ABORT, 'execution_events is append-only');
END;
CREATE INDEX execution_events_write_time
    ON execution_events(received_at, id) WHERE kind = 'planning_write';
CREATE INDEX execution_events_write_item
    ON execution_events(work_item_id, session_id) WHERE kind = 'planning_write';
CREATE TABLE executions(
    execution_id TEXT PRIMARY KEY,
    work_item_id TEXT NOT NULL REFERENCES work_items(work_item_id) ON DELETE CASCADE,
    project_id TEXT NOT NULL DEFAULT '',
    adapter_lineage_id TEXT NOT NULL DEFAULT '',
    client_family TEXT NOT NULL,
    role TEXT NOT NULL,
    environment TEXT NOT NULL,
    model TEXT NOT NULL DEFAULT '',
    effort TEXT NOT NULL DEFAULT '',
    expected_effect TEXT NOT NULL,
    review_mode TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL CHECK(status IN ('starting','running','complete','partial','refused','failed','cancelled','attached')),
    outcome TEXT NOT NULL DEFAULT '',
    launch_id TEXT NOT NULL DEFAULT '',
    cwd TEXT NOT NULL DEFAULT '',
    resumed_from TEXT NOT NULL DEFAULT '',
    exit_code INTEGER,
    result_json TEXT NOT NULL DEFAULT '',
    base_artifact_json TEXT NOT NULL DEFAULT '',
    final_artifact_json TEXT NOT NULL DEFAULT '',
    started_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    ended_at TEXT,
    revision INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX executions_work_item
    ON executions(work_item_id, started_at DESC);
CREATE INDEX executions_open
    ON executions(status) WHERE ended_at IS NULL;
CREATE TABLE execution_sessions(
    execution_id TEXT NOT NULL REFERENCES executions(execution_id) ON DELETE CASCADE,
    session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    relation TEXT NOT NULL CHECK(relation IN ('launched','resumed','attached')),
    linked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    PRIMARY KEY(execution_id, session_id)
);
CREATE INDEX execution_sessions_session
    ON execution_sessions(session_id);
CREATE TABLE platform_store_metadata(
    singleton INTEGER PRIMARY KEY CHECK(singleton = 1),
    data_scope_id TEXT NOT NULL UNIQUE,
    owner_id TEXT NOT NULL,
    is_primary INTEGER NOT NULL CHECK(is_primary IN (0, 1)),
    is_writable INTEGER NOT NULL CHECK(is_writable IN (0, 1)),
    created_at TEXT NOT NULL
);
CREATE TABLE platform_ui_prefs(
    key TEXT PRIMARY KEY CHECK(key='last-route'),
    record_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE owner_alert_settings(
    key TEXT PRIMARY KEY CHECK(key='settings'),
    record_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE usage_runs(
    id INTEGER PRIMARY KEY,
    session_id TEXT NOT NULL,
    agent_id TEXT NOT NULL DEFAULT '',
    client TEXT NOT NULL,
    path TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'reading'
        CHECK(status IN ('reading','missing','truncated','unreadable')),
    read_offset INTEGER NOT NULL DEFAULT 0,
    events_after INTEGER NOT NULL DEFAULT 0,
    state TEXT NOT NULL DEFAULT '{}',
    packet_item TEXT,
    human_seconds REAL NOT NULL DEFAULT 0,
    subagent_seconds REAL NOT NULL DEFAULT 0,
    external_seconds REAL NOT NULL DEFAULT 0,
    gap_seconds REAL NOT NULL DEFAULT 0,
    first_at TEXT,
    last_at TEXT,
    read_at TEXT,
    launch_class TEXT,
    reading INTEGER NOT NULL DEFAULT 0,
    reread_refused TEXT,
    refused_reading INTEGER,
    reread_at TEXT,
    priced_with TEXT,
    parent_seconds REAL NOT NULL DEFAULT 0,
    background_seconds REAL NOT NULL DEFAULT 0,
    parent_run_id INTEGER REFERENCES usage_runs(id) ON DELETE SET NULL,
    launch_call_id TEXT,
    UNIQUE(session_id, agent_id)
);
CREATE TABLE usage_segments(
    id INTEGER PRIMARY KEY,
    run_id INTEGER NOT NULL REFERENCES usage_runs(id) ON DELETE CASCADE,
    session_id TEXT NOT NULL,
    agent_id TEXT NOT NULL DEFAULT '',
    model TEXT,
    started_at TEXT NOT NULL,
    ended_at TEXT NOT NULL,
    seconds REAL NOT NULL,
    work_item_id TEXT,
    signal TEXT,
    input_tokens INTEGER,
    cached_read_tokens INTEGER,
    cache_write_5m_tokens INTEGER,
    cache_write_1h_tokens INTEGER,
    output_tokens INTEGER,
    reasoning_tokens INTEGER,
    estimated_api_cost_usd REAL,
    price_book TEXT,
    quality TEXT NOT NULL CHECK(quality IN ('observed','estimated')),
    provisional INTEGER NOT NULL DEFAULT 0,
    organization TEXT,
    environment TEXT,
    effort TEXT,
    advisor INTEGER NOT NULL DEFAULT 0,
    advisor_model TEXT
);
CREATE INDEX usage_segments_item
    ON usage_segments(work_item_id, started_at) WHERE work_item_id IS NOT NULL;
CREATE INDEX usage_segments_session
    ON usage_segments(session_id, agent_id, started_at);
CREATE INDEX usage_segments_provisional
    ON usage_segments(run_id) WHERE provisional = 1;
CREATE TABLE usage_requests(
    request INTEGER PRIMARY KEY,
    run_id INTEGER NOT NULL,
    request_id INTEGER
);
CREATE INDEX usage_requests_run ON usage_requests(run_id);
CREATE TABLE usage_yields(
    run_id INTEGER NOT NULL REFERENCES usage_runs(id) ON DELETE CASCADE,
    request INTEGER NOT NULL,
    PRIMARY KEY (run_id, request)
);
CREATE INDEX usage_yields_request ON usage_yields(request);
CREATE TABLE usage_context_parts(
    segment_id INTEGER NOT NULL REFERENCES usage_segments(id) ON DELETE CASCADE,
    class TEXT NOT NULL CHECK(class IN ('advisor', 'base', 'compaction', 'hook', 'instructions', 'output', 'reminder', 'skill', 'subagent', 'tool', 'unattributed', 'user')),
    subject TEXT,
    part TEXT CHECK(part IS NULL OR part IN ('advisor', 'attachment', 'base', 'call', 'context', 'file', 'launch', 'listing', 'reinsert', 'report', 'response', 'result', 'summary', 'text')),
    listing_version INTEGER,
    calls INTEGER NOT NULL DEFAULT 0,
    chars INTEGER NOT NULL DEFAULT 0,
    appended_tokens INTEGER NOT NULL DEFAULT 0,
    input_tokens INTEGER,
    cached_read_tokens INTEGER,
    cache_write_5m_tokens INTEGER,
    cache_write_1h_tokens INTEGER,
    output_tokens INTEGER,
    reasoning_tokens INTEGER,
    estimated_api_cost_usd REAL,
    estimated_tokens INTEGER NOT NULL DEFAULT 0,
    CHECK(listing_version IS NULL OR (class = 'skill' AND subject = '*' AND part = 'listing'))
);
CREATE INDEX usage_context_parts_segment ON usage_context_parts(segment_id);
CREATE TABLE usage_skill_listing_shares(
    run_id INTEGER NOT NULL REFERENCES usage_runs(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    skill TEXT NOT NULL,
    chars INTEGER NOT NULL,
    PRIMARY KEY(run_id, version, skill)
) WITHOUT ROWID;
CREATE TABLE usage_skill_windows(
    segment_id INTEGER NOT NULL REFERENCES usage_segments(id) ON DELETE CASCADE,
    skill TEXT,
    requests INTEGER NOT NULL DEFAULT 0,
    input_tokens INTEGER,
    cached_read_tokens INTEGER,
    cache_write_5m_tokens INTEGER,
    cache_write_1h_tokens INTEGER,
    output_tokens INTEGER,
    reasoning_tokens INTEGER,
    estimated_api_cost_usd REAL
);
CREATE INDEX usage_skill_windows_segment ON usage_skill_windows(segment_id);
CREATE TABLE usage_run_states(
    run_id INTEGER NOT NULL REFERENCES usage_runs(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('background', 'compaction', 'external', 'gap', 'human.notice', 'human.parent', 'human.permission', 'human.prompt', 'human.question', 'model', 'subagent', 'tool')),
    started_at TEXT NOT NULL,
    ended_at TEXT NOT NULL,
    seconds REAL NOT NULL,
    work_item_id TEXT,
    provisional INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(run_id, ordinal)
) WITHOUT ROWID;
CREATE INDEX usage_run_states_item
    ON usage_run_states(work_item_id, started_at) WHERE work_item_id IS NOT NULL;
CREATE TABLE usage_run_calls(
    run_id INTEGER NOT NULL REFERENCES usage_runs(id) ON DELETE CASCADE,
    ordinal INTEGER NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('call', 'hook')),
    call_id TEXT,
    started_at TEXT NOT NULL,
    ended_at TEXT,
    tool TEXT,
    command_class TEXT
        CHECK(command_class IS NULL OR command_class IN ('build', 'file', 'lint', 'network', 'other', 'package', 'process', 'read', 'script', 'search', 'service', 'shell', 'test', 'vcs', 'wait')),
    program TEXT,
    hook_event TEXT CHECK(hook_event IS NULL OR hook_event IN ('ConfigChange', 'CwdChanged', 'DirectoryAdded', 'Elicitation', 'ElicitationResult', 'FileChanged', 'InstructionsLoaded', 'MessageDisplay', 'Notification', 'PermissionDenied', 'PermissionRequest', 'PostCompact', 'PostModelSwitch', 'PostToolBatch', 'PostToolUse', 'PostToolUseFailure', 'PreCompact', 'PreModelSwitch', 'PreToolUse', 'SessionEnd', 'SessionStart', 'Setup', 'Stop', 'StopFailure', 'SubagentStart', 'SubagentStop', 'TaskCompleted', 'TaskCreated', 'TeammateIdle', 'UserPromptExpansion', 'UserPromptSubmit', 'WorktreeCreate', 'WorktreeRemove')),
    hook_matcher TEXT,
    held_seconds REAL NOT NULL DEFAULT 0,
    held_background_seconds REAL NOT NULL DEFAULT 0,
    ran_seconds REAL,
    hook_before_ms INTEGER NOT NULL DEFAULT 0,
    hook_after_ms INTEGER NOT NULL DEFAULT 0,
    hook_timed_out INTEGER NOT NULL DEFAULT 0,
    work_item_id TEXT,
    provisional INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(run_id, ordinal)
) WITHOUT ROWID;
CREATE INDEX usage_run_calls_item
    ON usage_run_calls(work_item_id, started_at) WHERE work_item_id IS NOT NULL;
CREATE TABLE usage_run_call_holds(
    run_id INTEGER NOT NULL,
    call_ordinal INTEGER NOT NULL,
    ordinal INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('background', 'tool')),
    started_at TEXT NOT NULL,
    ended_at TEXT NOT NULL,
    seconds REAL NOT NULL,
    work_item_id TEXT,
    provisional INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(run_id, call_ordinal, ordinal),
    FOREIGN KEY(run_id, call_ordinal) REFERENCES usage_run_calls(run_id, ordinal) ON DELETE CASCADE
) WITHOUT ROWID;
CREATE INDEX usage_run_call_holds_window
    ON usage_run_call_holds(run_id, started_at, ended_at);
CREATE TABLE analytics_surface_uses(
    day TEXT NOT NULL CHECK(day GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]'),
    kind TEXT NOT NULL CHECK(kind GLOB '[a-z]*_*[a-z]' AND kind NOT GLOB '*[^a-z_]*' AND length(kind) <= 40),
    count INTEGER NOT NULL CHECK(typeof(count) = 'integer' AND count > 0),
    PRIMARY KEY(day, kind)
) WITHOUT ROWID;
CREATE TABLE analytics_tunnel_reads(
    minute INTEGER PRIMARY KEY,
    count INTEGER NOT NULL CHECK(typeof(count) = 'integer' AND count > 0)
) WITHOUT ROWID;
CREATE TABLE quota_accounts(
    organization TEXT NOT NULL,
    account_uuid TEXT NOT NULL,
    plan TEXT,
    PRIMARY KEY(organization, account_uuid)
) WITHOUT ROWID;
CREATE TABLE quota_account_names(
    account TEXT PRIMARY KEY CHECK(length(account) BETWEEN 1 AND 512),
    name TEXT NOT NULL CHECK(length(name) BETWEEN 1 AND 80),
    updated_at TEXT NOT NULL
) WITHOUT ROWID;
CREATE TABLE quota_samples(
    id INTEGER PRIMARY KEY,
    at TEXT NOT NULL,
    source TEXT NOT NULL CHECK(source IN ('statusline', 'mod', 'poll', 'import', 'rollout')),
    organization TEXT,
    session_id TEXT,
    account_uuid TEXT,
    seat TEXT,
    kind TEXT NOT NULL CHECK(kind IN ('five_hour', 'week', 'week_model', 'extra_usage', 'spend_limit')),
    model TEXT,
    percent REAL,
    resets_at TEXT,
    amount REAL,
    currency TEXT,
    CHECK((source IN ('poll', 'import', 'rollout')) = (organization IS NOT NULL)),
    CHECK((organization IS NULL) = (session_id IS NOT NULL)),
    CHECK(account_uuid IS NULL OR organization IS NOT NULL),
    CHECK((kind = 'week_model') = (model IS NOT NULL)),
    CHECK(kind IN ('extra_usage', 'spend_limit') OR (amount IS NULL AND currency IS NULL)),
    CHECK(percent IS NOT NULL OR amount IS NOT NULL)
);
CREATE INDEX quota_samples_organization
    ON quota_samples(organization, at) WHERE organization IS NOT NULL;
CREATE INDEX quota_samples_session
    ON quota_samples(session_id, at) WHERE session_id IS NOT NULL;
CREATE INDEX quota_samples_at ON quota_samples(at);
CREATE INDEX quota_samples_account_seat
    ON quota_samples(organization, seat) WHERE account_uuid IS NOT NULL;
CREATE TABLE quota_alerts(
    organization TEXT NOT NULL,
    seat TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('five_hour', 'week', 'week_model')),
    model TEXT NOT NULL,
    resets_at TEXT NOT NULL,
    level TEXT NOT NULL CHECK(level IN ('75', '90', 'exhausted')),
    account_uuid TEXT,
    sample_at TEXT NOT NULL,
    raised_at TEXT NOT NULL,
    CHECK((kind = 'week_model') = (model != '')),
    PRIMARY KEY(organization, seat, kind, model, resets_at, level)
) WITHOUT ROWID;
CREATE TABLE quota_settings(
    key TEXT PRIMARY KEY CHECK(key IN ('poll')),
    record_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
) WITHOUT ROWID;
CREATE TRIGGER work_items_summary_matches_report
        BEFORE UPDATE OF summary,summary_comment_id ON work_items
        WHEN (NEW.summary = '' AND NEW.summary_comment_id IS NOT NULL)
          OR (NEW.summary != '' AND NOT EXISTS (
            SELECT 1 FROM work_item_comments report
            WHERE report.id = NEW.summary_comment_id
              AND report.work_item_id = NEW.work_item_id
              AND CASE WHEN json_valid(report.report) AND json_valid(NEW.summary) THEN
                json_extract(report.report,'$.done') = json_extract(NEW.summary,'$.done')
                AND json_extract(report.report,'$.next') = json_extract(NEW.summary,'$.next')
                AND coalesce(json_extract(report.report,'$.why'),'') =
                    coalesce(json_extract(NEW.summary,'$.why'),'')
              ELSE 0 END
          ))
        BEGIN
            SELECT RAISE(ABORT, 'work item summary must match its selected report');
        END;
CREATE TRIGGER work_items_claim_follows_call
AFTER UPDATE OF claim_ref ON work_items
WHEN NEW.claim_call_id IS OLD.claim_call_id AND NEW.claim_call_id IS NOT NULL
BEGIN
    UPDATE work_items SET claim_call_id = NULL WHERE work_item_id = NEW.work_item_id;
END;
CREATE INDEX sessions_parent ON sessions(parent_session_id) WHERE parent_session_id != '';
CREATE INDEX work_item_comments_reply_to ON work_item_comments(reply_to) WHERE reply_to IS NOT NULL;
CREATE INDEX work_item_comments_reply_to_request ON work_item_comments(reply_to_request) WHERE reply_to_request IS NOT NULL;
CREATE INDEX work_item_requests_comment ON work_item_requests(comment_id) WHERE comment_id IS NOT NULL;
CREATE INDEX work_item_events_mentioned ON work_item_events(detail) WHERE action = 'mentioned';
CREATE TRIGGER work_item_comments_thread_shape_insert BEFORE INSERT ON work_item_comments BEGIN
    SELECT RAISE(ABORT, 'a reply names one parent: a comment or a question')
    WHERE NEW.reply_to IS NOT NULL AND NEW.reply_to_request IS NOT NULL;
    SELECT RAISE(ABORT, 'a reply answers a root, not another reply')
    WHERE EXISTS (
        SELECT 1 FROM work_item_comments parent
        WHERE parent.id = NEW.reply_to
          AND (parent.reply_to IS NOT NULL OR parent.reply_to_request IS NOT NULL)
    );
    SELECT RAISE(ABORT, 'a reply stays on the same work item as its parent')
    WHERE EXISTS (
        SELECT 1 FROM work_item_comments parent
        WHERE parent.id = NEW.reply_to AND parent.work_item_id != NEW.work_item_id
    ) OR EXISTS (
        SELECT 1 FROM work_item_requests parent
        WHERE parent.request_id = NEW.reply_to_request
          AND parent.work_item_id != NEW.work_item_id
    );
END;
CREATE TRIGGER work_item_comments_thread_shape_update BEFORE UPDATE OF reply_to, reply_to_request ON work_item_comments BEGIN
    SELECT RAISE(ABORT, 'a reply names one parent: a comment or a question')
    WHERE NEW.reply_to IS NOT NULL AND NEW.reply_to_request IS NOT NULL;
    SELECT RAISE(ABORT, 'a reply answers a root, not another reply')
    WHERE EXISTS (
        SELECT 1 FROM work_item_comments parent
        WHERE parent.id = NEW.reply_to
          AND (parent.reply_to IS NOT NULL OR parent.reply_to_request IS NOT NULL)
    );
    SELECT RAISE(ABORT, 'a reply stays on the same work item as its parent')
    WHERE EXISTS (
        SELECT 1 FROM work_item_comments parent
        WHERE parent.id = NEW.reply_to AND parent.work_item_id != NEW.work_item_id
    ) OR EXISTS (
        SELECT 1 FROM work_item_requests parent
        WHERE parent.request_id = NEW.reply_to_request
          AND parent.work_item_id != NEW.work_item_id
    );
END;
CREATE UNIQUE INDEX work_item_links_symmetric_once ON work_item_links(min(from_id, to_id), max(from_id, to_id), kind) WHERE kind IN ('relates-to');
CREATE TABLE work_item_search_rows(
    id INTEGER PRIMARY KEY,
    work_item_id TEXT NOT NULL UNIQUE,
    stale INTEGER NOT NULL DEFAULT 1 CHECK(stale IN (0,1))
);
CREATE INDEX work_item_search_rows_stale
    ON work_item_search_rows(id) WHERE stale = 1;
CREATE TRIGGER work_items_search_insert
AFTER INSERT ON work_items BEGIN
    INSERT INTO work_item_search_rows(work_item_id) VALUES (NEW.work_item_id);
END;
CREATE TRIGGER work_items_search_update
AFTER UPDATE OF title, description, labels, source, summary ON work_items BEGIN
    UPDATE work_item_search_rows SET stale = 1 WHERE work_item_id = NEW.work_item_id;
END;
CREATE TRIGGER work_items_search_delete
AFTER DELETE ON work_items BEGIN
    UPDATE work_item_search_rows SET stale = 1 WHERE work_item_id = OLD.work_item_id;
END;
CREATE TRIGGER work_item_comments_search_insert
AFTER INSERT ON work_item_comments BEGIN
    UPDATE work_item_search_rows SET stale = 1 WHERE work_item_id = NEW.work_item_id;
END;
CREATE TRIGGER work_item_comments_search_update
AFTER UPDATE OF work_item_id, body, report ON work_item_comments BEGIN
    UPDATE work_item_search_rows SET stale = 1
    WHERE work_item_id IN (OLD.work_item_id, NEW.work_item_id);
END;
CREATE TRIGGER work_item_comments_search_delete
AFTER DELETE ON work_item_comments BEGIN
    UPDATE work_item_search_rows SET stale = 1 WHERE work_item_id = OLD.work_item_id;
END;
CREATE TRIGGER work_item_requests_search_insert
AFTER INSERT ON work_item_requests BEGIN
    UPDATE work_item_search_rows SET stale = 1 WHERE work_item_id = NEW.work_item_id;
END;
CREATE TRIGGER work_item_requests_search_update
AFTER UPDATE OF work_item_id, prompt, fields_json, answers_json ON work_item_requests BEGIN
    UPDATE work_item_search_rows SET stale = 1
    WHERE work_item_id IN (OLD.work_item_id, NEW.work_item_id);
END;
CREATE TRIGGER work_item_requests_search_delete
AFTER DELETE ON work_item_requests BEGIN
    UPDATE work_item_search_rows SET stale = 1 WHERE work_item_id = OLD.work_item_id;
END;
CREATE TRIGGER work_item_projects_search_insert
AFTER INSERT ON work_item_projects BEGIN
    UPDATE work_item_search_rows SET stale = 1 WHERE work_item_id = NEW.work_item_id;
END;
CREATE TRIGGER work_item_projects_search_delete
AFTER DELETE ON work_item_projects BEGIN
    UPDATE work_item_search_rows SET stale = 1 WHERE work_item_id = OLD.work_item_id;
END;
CREATE VIRTUAL TABLE work_item_search USING fts5(title, description, notes, content='', contentless_delete=1, tokenize='unicode61');
