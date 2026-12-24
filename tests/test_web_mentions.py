"""What of a web source's text `tests/web_mentions.py` takes for a file it reads."""

from __future__ import annotations

import re
import unittest
from pathlib import Path

from tests import affected, record_chain, web_mentions

ROOT = Path(__file__).resolve().parents[1]
#: The file the made-up sources below name.
DOCUMENT = "docs/guides/rules.md"
#: Its path from a source two directories below the root.
CLIMBED = "../" * 2 + DOCUMENT
#: One of those sources stands for it.
NAMES_ONLY = ("web/package.json",)


def names(path: str, text: str) -> bool:
    return affected._Naming(web_mentions.readable(path, text)).names(DOCUMENT)


class MentionTests(unittest.TestCase):
    def test_a_comment_or_a_sentence_that_names_a_file_does_not_read_it(self) -> None:
        cases = {
            "line comment": ("web/src/a.ts", f"  // The rule is in {DOCUMENT}.\nrun()\n"),
            "block comment": (
                "web/src/a.vue",
                f"<script setup>\n/**\n * The rule, as `{DOCUMENT}` has it.\n * @param a one\n */\n",
            ),
            "one-line block": ("web/src/a.mjs", f"/* {DOCUMENT} */\n"),
            "a package in backticks": (
                "web/tests/a.test.ts",
                f"/**\n * A probe imports `@playwright/test`, as `{DOCUMENT}` says.\n */\n",
            ),
            "markup": ("web/src/a.vue", f"<template>\n  <!-- by\n  {DOCUMENT} -->\n</template>\n"),
            "stylesheet": ("web/src/a.css", f".a {{ color: red; /* see\n   {DOCUMENT} */ }}\n"),
            "ignore file": ("web/.prettierignore", f"# Written as {DOCUMENT} says.\nout\n"),
            "translation": ("web/src/en.ts", f"  fix: 'Check the input against {DOCUMENT}.',\n"),
            "Russian": (
                "web/src/ru.ts",
                f"  fix: 'Сверьте форму входного события хука: {DOCUMENT}.',\n",
            ),
            "template": ("web/src/a.ts", f"say(`${{n}} has no rule that {DOCUMENT} gives`)\n"),
            "joined": (
                "web/src/a.ts",
                f"throw new Refusal(\n  'the rules of the suite are kept: ' +\n    'node {DOCUMENT} --all',\n)\n",
            ),
            "JSON sentence": (
                "web/a.json",
                f'{{"about": "The \\"rule\\" file, as a test of the web reads it: {DOCUMENT}"}}\n',
            ),
        }
        for name, (path, text) in cases.items():
            with self.subTest(name):
                self.assertTrue(affected._Naming(text).names(DOCUMENT), "the text mentions it")
                self.assertFalse(names(path, text))

    def test_a_mention_a_tool_or_the_code_may_open_is_kept(self) -> None:
        cases = {
            "import": (
                "web/src/a.ts",
                f"import rules from '{CLIMBED}?raw'\n",
            ),
            "path": ("web/src/a.ts", f"read(new URL('{CLIMBED}', import.meta.url))\n"),
            "parts": ("web/src/a.ts", "read(join(root, 'docs', 'guides', 'rules.md'))\n"),
            "file name": ("web/src/a.ts", "read(`${guides}/rules.md`)\n"),
            "command": ("web/src/a.ts", f"execSync('node ../tools/read.js --in ../{DOCUMENT}')\n"),
            "script": ("web/package.json", f'{{"scripts": {{"a": "node read.js ../{DOCUMENT}"}}}}'),
            "path after a sentence": (
                "web/src/a.ts",
                f"say('this is not the file that ' + '{CLIMBED}')\n",
            ),
            "reference": ("web/src/a.ts", f'/// <reference path="{CLIMBED}" />\n'),
            "source map": ("web/src/a.ts", f"//# sourceMappingURL={CLIMBED}\n"),
            "bundler tag": ("web/src/a.ts", f"/* @source '{CLIMBED}' */\n"),
            "unknown tag": ("web/src/a.vue", f"<!-- @inline {CLIMBED} -->\n"),
            "imported type": ("web/src/a.ts", f"/** {{import('{CLIMBED}').A}} */\n"),
            "code after an unclosed comment": (
                "web/src/a.ts",
                f"const all = `\n/*.ts`\nread('{CLIMBED}') /* done */\n",
            ),
            "unclosed comment": ("web/src/a.ts", f"/* the rules\n * {DOCUMENT}\n"),
            "comment after code": ("web/src/a.ts", f"run() // {DOCUMENT}\n"),
            "marks paired wrongly": (
                "web/src/a.vue",
                f"<p>it isn't the file that is read</p><X :a=\"'{CLIMBED}'\" />\n",
            ),
            "style string": (
                "web/src/a.css",
                f"@import '/*'; @import '{CLIMBED}'; /* a */\n",
            ),
        }
        for name, (path, text) in cases.items():
            with self.subTest(name):
                self.assertIn("rules.md", web_mentions.readable(path, text))

    def test_what_names_a_file_of_samples_opens_no_file_but_it(self) -> None:
        # Its strings are taken for no read, so nothing may open a path it took from one.
        for sample in web_mentions.PATH_SAMPLES:
            self.assertEqual("", web_mentions.readable(sample, f'{{"text": "{DOCUMENT}"}}'))
            name = sample.rsplit("/", 1)[-1]
            sources = {
                path: web_mentions.readable(path, (ROOT / path).read_text(encoding="utf-8"))
                for path in record_chain._git(str(ROOT), "grep", "-lz", "-F", name, "--", "web")
                if path.endswith((".ts", ".mjs", ".vue"))
            }
            readers = {path: text for path, text in sources.items() if name in text}
            self.assertGreaterEqual(len(readers), 2)
            for path, text in readers.items():
                with self.subTest(path=path):
                    opened = re.findall(
                        r"\b(?:readFile|createReadStream|open|exec|spawn|import)\w*\(\s*(.{0,120})",
                        text,
                        re.DOTALL,
                    )
                    self.assertEqual(
                        [], [call for call in opened if name not in call and call[:1] not in "'\""]
                    )


if __name__ == "__main__":
    unittest.main()
