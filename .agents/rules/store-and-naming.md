# The store, the platform names, and what the former names still own

Routed from `AGENTS.md`. Read this before touching a table name, an interface
id, `LEGACY_LAYOUTS`, or anything under `%USERPROFILE%\.valkama`.

The kernel no longer carries a former product name. What it names is the module
platform, so `server/platform/` is the package, `platform_*` the tables, and
`platform.*` the i18n key space; what it publishes is the product's contract, so
the interface ids are `valkama-*`. None of them carry a version suffix — the
improvements and skills contracts never did, and a `-v1` that no second version
was ever going to join read as a promise nobody had made.

That was a contract migration, which is why it is written down here. A store
written before it keeps its rows: `store_rename.migrate_off_former_name()`
renames the tables and rewrites the interface ids inside the records once,
stamped by `STORE_SCHEMA_VERSION`, and `tests/test_store_rename_migration.py`
proves the carry-over against a throwaway store. The public literals deliberately
still spelled the old way name what earlier generations wrote on real disks:
`LEGACY_LAYOUTS`, `store_identity.metadata.FORMER_OWNER_IDS`, and the stale
backup names in `tests/test_store_migration.py`'s `build_legacy_root` fixture.
A concrete namespace owned by an external provider belongs only in local
configuration and is neither enumerated nor inferred here.

Schema 9 dropped the extension registry's tables (`platform_services`,
`platform_adapters`, `platform_connections`, `platform_assignments`,
`platform_grants`, `platform_actions`, `platform_action_inputs`,
`platform_packages`, `platform_core_ref_bindings`, `platform_known_stores`,
`platform_registry_meta`, `platform_adapter_links`), the module rows
(`platform_modules`) with their audit (`platform_registry_audit`), and
`integration_settings`. What a store at 9 holds of the Kernel is
`platform_store_metadata` and `platform_ui_prefs`, declared in
`platform/core.py`. The dropped tables keep their names and DDL in
`platform/migrations.py`, frozen as schema 8 declared them, beside the historical
migrations and `store_rename`, which renamed those tables and rewrote the
registry's former interface ids inside them. No store this build opens reaches
any of them: `store.connect()` refuses a store older than the one Valkama 2.9
leaves with "open it with Valkama 2.9 first" and leaves it as it was, because 2.9
carries a store of any earlier schema, the former name and the schema-9 drop
included, to schema 18 with its word index (a 2.9 build before 2.9.0 left 17 with
it). A store 2.9 left, at either, is refused too, by
`WorkModelMigrationRequiredError`, until `valkama migrate work-model` carries it
to this build once, after a verified recovery point labelled `pre3.0`.

Schema 11 added the usage tables (`telemetry/usage_store.py`), which a store can lose
and read again from the transcripts. The ticks of `telemetry/liveness.py` are the one
record kept in a file of its own, `<store>.liveness`, because a tick in the
store would move `PRAGMA data_version` every minute and wake every watcher and stream.
That file is not in a store snapshot, and a lost one turns its time back to `estimated`
only for rows read after the loss. A second file, `<store>.landed` (`landed_known.py`),
keeps what Git said of attached commits. It is derived whole from the repositories, so it has
a number of its own instead of the store's schema: a build empties one of another number.

Runtime state lives at `%USERPROFILE%\.valkama`. `store.adopt_legacy_store()`
walks `LEGACY_LAYOUTS` newest-first, moves the whole directory once, and refuses
loudly rather than opening an empty board. A store of any schema `connect()`
would refuse is refused where it lies, before the move. The database is renamed
last, after its journal, so a move cut short leaves it under its former name, and
the next open finishes the move rather than create a store beside it. The store's `owner_id` is immutable
by design so a second product cannot claim someone else's board;
`store_identity.metadata.migrate_store_owner()` is the one sanctioned way past it
and spends only this product's own former names, never an arbitrary value.
