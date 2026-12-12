"""Skill availability comes from local configuration, even with no usage records."""

from __future__ import annotations

import json
import os
from pathlib import Path
from unittest import mock

from server.analytics import skill_profile
from server.projects import project_registry
from tests.analytics_fixtures import UsageStore
from tests.registry_fixtures import registry_bytes, space_entry


class SkillProfileTests(UsageStore):
    def setUp(self) -> None:
        super().setUp()
        self.codex = self.root / "example-codex"
        self.claude = self.root / "example-claude"
        self.alpha_root.mkdir(parents=True)
        self.enterContext(
            mock.patch.dict(
                os.environ, {"CODEX_HOME": str(self.codex), "CLAUDE_CONFIG_DIR": str(self.claude)}
            )
        )
        self.enterContext(
            mock.patch.object(
                project_registry,
                "_read_registry_bytes",
                return_value=registry_bytes(
                    [space_entry(self.conn, "alpha", self.alpha_root, "MAIN")]
                ),
            )
        )

    @staticmethod
    def write(path: Path, text: str) -> Path:
        path.parent.mkdir(exist_ok=True, parents=True)
        path.write_text(text, encoding="utf-8")
        return path

    def skill(self, folder: Path, name: str) -> Path:
        return self.write(
            folder / "SKILL.md", f"---\nname: {name}\ndescription: Example.\n---\nHidden text\n"
        )

    def clients(self) -> dict:
        profile = skill_profile.profile(self.conn, "alpha")
        if profile is None:
            self.fail("the fixture project should be mapped")
        self.assertNotIn(str(self.root), str(profile))
        self.assertNotIn("Hidden text", str(profile))
        return {client["client"]: client for client in profile["clients"]}

    def test_codex_matches_exact_names_and_paths_in_order_without_reading_selector_paths(
        self,
    ) -> None:
        project = self.skill(self.alpha_root / ".agents/skills/first", "outline")
        self.skill(self.root / ".agents/skills/second", "outline")
        self.skill(self.codex / "skills/third", "outline-more")
        outside = self.skill(self.beta_root / ".agents/skills/private", "outsider")
        config = self.write(
            self.codex / "config.toml",
            f"""other = "Hidden text"
[[skills.config]]
name = 'outline'
enabled = false
[[skills.config]]
path = '{project}'
enabled = true
[[skills.config]]
path = '{outside}'
enabled = true
""",
        )
        original = config.read_bytes()
        before = self.conn.total_changes
        clients = self.clients()
        self.assertEqual("absent", clients["claude"]["status"])
        self.assertEqual("ready", clients["codex"]["status"])
        rows = clients["codex"]["entries"]
        self.assertEqual(3, len(rows))
        self.assertEqual(
            {
                "agents": ("outline", "off", "name"),
                "project": ("outline", "on", "path"),
                "user": ("outline-more", "on", "default"),
            },
            {r["source"]: (r["name"], r["state"], r["rule"]) for r in rows},
        )
        self.assertEqual(original, config.read_bytes())
        self.assertEqual(before, self.conn.total_changes)

    def test_codex_project_controls_bundled_and_plugin_switches_only_when_trusted(self) -> None:
        self.skill(self.codex / "skills/.system/builder", "builder")
        self.skill(self.codex / "plugins/cache/market/docs/1/skills/index", "index")
        self.skill(self.codex / "skills/sample", "sample")
        self.write(
            self.alpha_root / ".codex/config.toml",
            """[plugins."docs@market"]
enabled = false
[skills.bundled]
enabled = false
[[skills.config]]
name = 'sample'
enabled = false
""",
        )

        def states() -> dict:
            return {r["name"]: r["state"] for r in self.clients()["codex"]["entries"]}

        self.assertEqual({"docs:index": "unknown", "builder": "unknown", "sample": "on"}, states())
        self.write(
            self.codex / "config.toml",
            f"[projects.'{self.alpha_root}']\ntrust_level = 'trusted'\n",
        )
        self.assertEqual({"docs:index": "off", "builder": "off", "sample": "on"}, states())
        self.skill(self.codex / "plugins/cache/market/docs/2/skills/index", "index")
        rows = self.clients()["codex"]["entries"]
        self.assertEqual(4, len(rows))
        self.assertEqual(["unknown", "unknown"], [r["state"] for r in rows if r["plugin"]])

    def test_claude_local_override_wins_and_personal_skill_shadows_project_copy(self) -> None:
        self.skill(self.claude / "skills/draft", "draft")
        self.skill(self.alpha_root / ".claude/skills/draft", "draft")
        self.skill(self.alpha_root / ".claude/skills/build", "build")
        self.write(self.claude / "settings.json", '{"skillOverrides":{"draft":"on"}}')
        self.write(
            self.alpha_root / ".claude/settings.json",
            '{"skillOverrides":{"draft":"off","build":"name-only"}}',
        )
        self.write(
            self.alpha_root / ".claude/settings.local.json",
            '{"skillOverrides":{"draft":"user-invocable-only"}}',
        )
        rows = self.clients()["claude"]["entries"]
        self.assertEqual(3, len(rows))
        self.assertEqual(
            {
                ("user", "draft"): ("user-invocable-only", "local"),
                ("project", "draft"): ("shadowed", "personal"),
                ("project", "build"): ("name-only", "project"),
            },
            {(r["source"], r["name"]): (r["state"], r["rule"]) for r in rows},
        )

    def test_claude_invocation_restrictions_and_an_unsupported_plugin_record(self) -> None:
        for folder, attribute in [
            ("only-user", "disable-model-invocation: true"),
            ("only-model", "user-invocable: false"),
        ]:
            self.write(
                self.claude / "skills" / folder / "SKILL.md",
                f"---\n{attribute}\n---\nHidden text\n",
            )
        self.write(
            self.claude / "plugins/installed_plugins.json",
            '{"plugins":{"draft@market":[{},{"scope":[]}]}}',
        )
        client = self.clients()["claude"]
        rows = client["entries"]
        self.assertEqual(2, len(rows))
        self.assertEqual(
            {
                "only-user": ("user-invocable-only", "metadata"),
                "only-model": ("model-only", "metadata"),
            },
            {row["name"]: (row["state"], row["rule"]) for row in rows},
        )

    def test_plugin_index_neither_grants_other_roots_nor_selects_another_project(self) -> None:
        cache = self.claude / "plugins/cache/market/docs"
        for root, name in [
            (cache / "1", "own"),
            (cache / "2", "other"),
            (self.beta_root, "private"),
        ]:
            self.skill(root / "skills" / name, name)
        plugin = "docs@market"
        index = [
            {
                "scope": "local",
                "projectPath": str(self.alpha_root),
                "installPath": str(cache / "1"),
            },
            {
                "scope": "project",
                "projectPath": str(self.beta_root),
                "installPath": str(cache / "2"),
            },
            {"scope": "user", "installPath": str(self.beta_root)},
        ]
        self.write(
            self.claude / "plugins/installed_plugins.json", json.dumps({"plugins": {plugin: index}})
        )
        self.write(
            self.claude / "settings.json",
            '{"enabledPlugins":{"docs@market":true},"skillOverrides":{"docs:own":"off"}}',
        )
        client = self.clients()["claude"]
        self.assertEqual("partial", client["status"])
        self.assertEqual(
            [("docs:own", "on", plugin)],
            [(r["name"], r["state"], r["plugin"]) for r in client["entries"]],
        )

    def test_malformed_settings_and_linked_files_do_not_default_to_enabled(self) -> None:
        self.skill(self.claude / "skills/test", "test")
        self.write(self.claude / "settings.json", '{"invalid":"Hidden text"')
        self.skill(self.codex / "skills/valid", "valid")
        linked = self.skill(self.beta_root / "outside", "outside")
        folder = self.codex / "skills/link"
        folder.mkdir()
        (folder / "SKILL.md").hardlink_to(linked)
        clients = self.clients()
        self.assertEqual("unavailable", clients["claude"]["status"])
        self.assertEqual(["unknown"], [r["state"] for r in clients["claude"]["entries"]])
        self.assertEqual("partial", clients["codex"]["status"])
        self.assertEqual(["valid"], [r["name"] for r in clients["codex"]["entries"]])

    def test_missing_directory_and_unmapped_project_do_not_read_any_clients(self) -> None:
        self.alpha_root.rmdir()
        with mock.patch.object(skill_profile, "Catalog", side_effect=AssertionError):
            for project in ("alpha", "beta", str(self.root), "../alpha"):
                with self.subTest(project=project):
                    self.assertIsNone(skill_profile.profile(self.conn, project))
