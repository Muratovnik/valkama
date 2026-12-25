# Vulture whitelist: names vulture reports as unused that are reached in a way
# it cannot see. Reading this file is what makes those names "used".
#
# It is no longer a baseline. Everything here is explained by the comment above
# it; the backlog it used to carry — speculative method synonyms, unreachable
# registry operations, constants nobody read — was deleted rather than listed,
# so a new finding fails the gate instead of joining a pile.
#
# Regenerate with `vulture <paths> --make-whitelist`, then re-review.

# The standard library calls these on its own subclass, never this code:
# `log_message` is BaseHTTPRequestHandler's logging hook, `do_PUT` is dispatched
# by method name, and `row_factory` is read by sqlite3 on every fetch.
_.log_message  # unused method (server\http_surface.py)
_.do_POST  # unused method (server\http_surface.py)
_.do_PUT  # unused method (server\http_surface.py)
_.do_OPTIONS  # unused method (server\http_surface.py)
_.close_connection  # unused attribute (server\http_surface.py)
# socketserver reads this class attribute in `server_bind` to decide SO_REUSEADDR.
_.allow_reuse_address  # unused variable (server\http_surface.py)
# ThreadingMixIn reads this in `process_request` and `server_close`: the stream
# tests turn it off so that closing the server waits for every handler thread.
_.daemon_threads  # unused attribute (tests\test_live_stream.py)
_.row_factory  # unused attribute (server\projects\scopes.py)
_.row_factory  # unused attribute (server\store.py)
# unittest's runner reads this class attribute to build the result of every run.
_.resultclass  # unused attribute (tests\__init__.py)

# Hypothesis calls these by decorator, not by name: @rule and @invariant
# register a method on the state machine, and teardown is the framework's own
# hook. Vulture sees a class whose methods nobody calls, which is exactly what
# a state machine looks like from the outside.
_.teardown  # unused method (tests\test_board_properties.py)
_.transition  # unused method (tests\test_board_properties.py)
_.a_stale_revision_is_refused  # unused method (tests\test_board_properties.py)
_.set_checklist  # unused method (tests\test_board_properties.py)
_.tick  # unused method (tests\test_board_properties.py)
_.summarize  # unused method (tests\test_board_properties.py)
_.a_state_orders_its_items_uniquely  # unused method (tests\test_board_properties.py)
_.a_revision_never_goes_backwards  # unused method (tests\test_board_properties.py)
_.a_holder_stands_only_at_work_or_blocked_and_work_always_has_one  # unused method (tests\test_planning_properties.py)

# `redirect_request` is urllib's own hook: `build_opener` calls it by name on
# every 3xx, and its six arguments are the framework's signature. Refusing a
# redirect means overriding it to return None, which reads as dead code from
# outside and is the only way to say no.
_.redirect_request  # unused method (server\platform	ransports.py)
_.msg  # unused variable (server\platform\transports.py)
_.req  # unused variable (server\platform	ransports.py)
_.fp  # unused variable (server\platform	ransports.py)
_.newurl  # unused variable (server\platform	ransports.py)

# The C scanner behind `json` reads these from the context object it is built
# with, as it reads them from a `json.JSONDecoder`; nothing here names them.
_.strict  # unused variable (server\hooks\notify.py)
_.object_hook  # unused variable (server\hooks\notify.py)
_.object_pairs_hook  # unused variable (server\hooks\notify.py)
_.array_hook  # unused variable (server\hooks\notify.py)
_.parse_float  # unused variable (server\hooks\notify.py)
_.parse_int  # unused variable (server\hooks\notify.py)
_.parse_constant  # unused method (server\hooks\notify.py)

# A TypedDict's fields are read by subscript, which vulture does not tie to the
# declaration: the toast executor reads these two of `alerts.messages.Message` by key.
_.aumid  # unused variable (server\alerts\messages.py)
_.xml  # unused variable (server\alerts\messages.py)

# A key of the `/api/alerts/status` answer: the settings page reads it over HTTP.
_.shortcut  # unused variable (server\alerts\readiness.py)

# A probe session's record is written with `dataclasses.asdict` and read back by
# key from its `session.json`, by the judge and by a person reading the run.
_.setup_last_event  # unused variable (tests\agent_probes.py)
_.dropped_hooks  # unused variable (tests\agent_probes.py)

# unittest calls a package's `load_tests` by name when a run reaches the package.
_.load_tests  # unused function (tests\__init__.py)

# A module under `tests/` declares the directories it reads whole and
# the paths it only names, and `tests/affected.py` reads each declaration from its text without importing it.
_.READS_DIRECTORIES  # unused variable (tests\test_docs_lifecycle.py)
_.NAMES_ONLY  # unused variable (tests\commit_fixtures.py)

# The first field of the waits kept for a group's longest, read by order alone:
# the rows are compared as tuples, so that a person's waits go first.
_.not_for_person  # unused variable (server\analytics\waits.py)

# `html.parser.HTMLParser` calls these by name as it reads a page.
_.handle_starttag  # unused method (server\planning\page_condition.py)
_.handle_endtag  # unused method (server\planning\page_condition.py)
_.handle_data  # unused method (server\planning\page_condition.py)
