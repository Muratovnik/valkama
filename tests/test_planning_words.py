"""The word index: every write keeps it current, and what a word search finds.

Each kind of write is found by a word only it wrote, read back through
`search_work_items`, so a write path that forgot to mark its item, or an index
that kept a word an edit removed, fails here.
"""

from __future__ import annotations

import os
import re
import sqlite3
import tempfile
import unittest
from collections.abc import Iterator
from typing import ClassVar
from unittest import mock

from server import store
from server.planning import item_tree, requests, service, words
from tests.planning_tree import Tree


def field(label: str) -> dict:
    return {"id": "reply", "label": label, "type": "text", "required": True, "options": []}


class _Store(unittest.TestCase):
    def setUp(self) -> None:
        directory = tempfile.TemporaryDirectory()
        self.addCleanup(directory.cleanup)
        patch = mock.patch.dict(
            os.environ, {"VALKAMA_DB": os.path.join(directory.name, "valkama.sqlite3")}
        )
        patch.start()
        self.addCleanup(patch.stop)
        self.conn = store.connect()
        self.addCleanup(self.conn.close)
        service.create_planning_space(self.conn, name="Words", key="WRD")

    def item(self, title: str, **fields: object) -> dict:
        return service.create_work_item(self.conn, space="WRD", title=title, **fields)

    def found(self, query: str, **options: object) -> list[str]:
        return [
            item["reference"]
            for item in service.search_work_items(self.conn, query, **options)  # type: ignore[arg-type]
        ]


class EveryWriteKeepsTheIndexTests(_Store):
    def test_each_kind_of_write_is_found_by_a_word_it_wrote(self) -> None:
        first = self.item("Calibrate the anemometer", description="Mounted on the mast")
        second = self.item("Another item")
        reference = first["reference"]
        self.assertEqual([reference], self.found("anemometer"))  # a title
        self.assertEqual([reference], self.found("mast"))  # a description
        service.update_work_item(
            self.conn,
            reference,
            title="Calibrate the barometer",
            description="Mounted in the hangar",
            labels=["meteorology"],
            source="docs/weather.md#calibration",
        )
        for word in ("barometer", "hangar", "meteorology", "weather"):
            with self.subTest(edited=word):
                self.assertEqual([reference], self.found(word))
        # An edit takes the words it replaced out of the index.
        for word in ("anemometer", "mast"):
            with self.subTest(replaced=word):
                self.assertEqual([], self.found(word))
        service.comment_work_item(self.conn, reference, "Spoke to the harbourmaster")
        self.assertEqual([reference], self.found("harbourmaster"))
        service.set_summary(
            self.conn, reference, {"done": "Recorded the isobars", "next": "Compare them"}
        )
        self.assertEqual([reference], self.found("isobars"))
        # A summary is read as its fields' text, not their names.
        self.assertEqual([], self.found("done"))
        request = requests.create(
            self.conn,
            second["reference"],
            kind="question",
            prompt="Which observatory?",
            fields=[field("Name the telescope")],
        )
        self.assertEqual([second["reference"]], self.found("observatory"))
        self.assertEqual([second["reference"]], self.found("telescope"))
        requests.resolve(
            self.conn,
            request["request_id"],
            status="answered",
            expected_revision=0,
            answers={"reply": "The refractor"},
        )
        self.assertEqual([second["reference"]], self.found("refractor"))
        self.assertEqual(
            0,
            self.conn.execute(
                "SELECT COUNT(*) FROM work_item_search_rows WHERE stale = 1"
            ).fetchone()[0],
        )

    def test_a_merge_carries_the_words_said_under_an_item_to_the_survivor(self) -> None:
        survivor = self.item("Survivor")
        merged = self.item("Folded away")
        service.comment_work_item(self.conn, merged["reference"], "about a narwhal")
        self.assertEqual([merged["reference"]], self.found("narwhal"))
        service.merge_work_items(self.conn, survivor["reference"], [merged["reference"]])
        self.assertEqual([survivor["reference"]], self.found("narwhal"))

    def test_a_writer_outside_the_service_marks_what_it_moves(self) -> None:
        """An older build, or any statement, moving a comment marks both of its items."""

        source = self.item("Source")
        target = self.item("Target")
        service.comment_work_item(self.conn, source["reference"], "about an okapi")
        self.conn.execute(
            "UPDATE work_item_comments SET work_item_id = ? WHERE work_item_id = ?",
            (target["work_item_id"], source["work_item_id"]),
        )
        self.assertEqual(
            sorted([(source["work_item_id"], 1), (target["work_item_id"], 1)]),
            sorted(
                tuple(row)
                for row in self.conn.execute(
                    "SELECT work_item_id, stale FROM work_item_search_rows"
                )
            ),
        )
        words.bring_current(self.conn)
        self.assertEqual([target["reference"]], self.found("okapi"))

    def test_a_deleted_item_leaves_the_index(self) -> None:
        doomed = self.item("Ephemeral platypus")
        service.delete_work_item(self.conn, doomed["reference"])
        self.assertEqual([], self.found("platypus"))
        self.assertEqual(
            (0, 0),
            self.conn.execute(
                "SELECT (SELECT COUNT(*) FROM work_item_search_rows),"
                " (SELECT COUNT(*) FROM work_item_search)"
            ).fetchone()[:],
        )


#: The statement that filled the index before its fields were declared in one list,
#: kept here as it stood: what the index holds may change only with the store's schema.
_REFILL_BEFORE = """
INSERT INTO work_item_search(rowid, title, description, notes)
SELECT d.id,
    replace(replace(i.title, char(1105), char(1077)), char(1025), char(1045)),
    replace(replace(i.description, char(1105), char(1077)), char(1025), char(1045)),
    replace(replace(
        p.key || '-' || i.number || ' ' || i.labels || ' ' || i.source
        || ' ' || coalesce((
            SELECT group_concat(j.project_id, ' ') FROM work_item_projects j
            WHERE j.work_item_id = i.work_item_id
        ), '') || ' '
        || CASE WHEN json_valid(i.summary) THEN coalesce((
            SELECT group_concat(s.atom, ' ') FROM json_tree(i.summary) s WHERE s.type = 'text'
        ), '') ELSE i.summary END
        || ' ' || coalesce((
            SELECT group_concat(
                c.body || ' '
                || CASE WHEN json_valid(c.report) THEN coalesce((
                    SELECT group_concat(r.atom, ' ') FROM json_tree(c.report) r
                    WHERE r.type = 'text'
                ), '') ELSE c.report END
                , ' ')
            FROM work_item_comments c WHERE c.work_item_id = i.work_item_id
        ), '')
        || ' ' || coalesce((
            SELECT group_concat(
                q.prompt || ' ' || coalesce((
                    SELECT group_concat(f.atom, ' ')
                    FROM json_tree(CASE WHEN json_valid(q.fields_json) THEN q.fields_json END) f
                    WHERE f.key IN ('label', 'description', 'why')
                ), '') || ' ' || coalesce((
                    SELECT group_concat(a.atom, ' ')
                    FROM json_tree(CASE WHEN json_valid(q.answers_json) THEN q.answers_json END) a
                    WHERE a.type = 'text'
                ), ''), ' ')
            FROM work_item_requests q WHERE q.work_item_id = i.work_item_id
        ), ''),
        char(1105), char(1077)), char(1025), char(1045))
FROM work_item_search_rows d JOIN work_items i ON i.work_item_id = d.work_item_id
JOIN planning_spaces p ON p.planning_space_id = i.planning_space_id
WHERE d.stale = 1
"""


def _tokens(sql: str) -> list[str]:
    """A statement's tokens in order: each literal whole, each word, `||`, and each other
    mark. Whitespace outside a literal means nothing to SQLite, so it is dropped."""

    return re.findall(r"'[^']*'|\w+|\|\||\S", sql)


class IndexDeclarationTests(unittest.TestCase):
    def test_the_declared_fields_fill_the_index_with_the_same_statement(self) -> None:
        self.assertEqual(_tokens(_REFILL_BEFORE), _tokens(words._REFILL))


class WordSearchTests(_Store):
    def test_explaining_more_hits_reads_each_kind_of_history_once(self) -> None:
        for i in range(5):
            item = self.item(f"Scaffold {i}")
            service.comment_work_item(self.conn, item["reference"], "Cobalt comment")
            requests.create(
                self.conn,
                item["reference"],
                kind="question",
                prompt="Bronze question",
                fields=[field("Name the alloy")],
            )

        def observed(query: str, *, finder: bool) -> tuple[int, int]:
            trace: list[str] = []
            self.conn.set_trace_callback(trace.append)
            try:
                page = service.search_work_items(self.conn, query, finder=finder)
            finally:
                self.conn.set_trace_callback(None)
            self.assertEqual(5, len(page))
            for item in page:
                if finder:
                    self.assertEqual(query, item["match"]["hit"])
                elif query == "Cobalt":
                    self.assertEqual("Cobalt comment", item["comment_hit"])
                else:
                    self.assertEqual("Bronze question", item["question_hit"])
            selects = [sql.lower() for sql in trace if sql.lstrip().upper().startswith("SELECT")]
            # The brief also aggregates comment counts. Only count history scans.
            comments = sum(
                " from work_item_comments" in sql and "count(" not in sql for sql in selects
            )
            questions = sum("answers_json from work_item_requests" in sql for sql in selects)
            return comments, questions

        self.assertEqual((0, 0), observed("Scaffold", finder=True))
        self.assertEqual((1, 0), observed("Cobalt", finder=True))
        self.assertEqual((1, 1), observed("Bronze", finder=True))
        self.assertEqual((1, 1), observed("Cobalt", finder=False))
        self.assertEqual((1, 1), observed("Bronze", finder=False))

    def test_latest_match_leaves_older_history_unread(self) -> None:
        for i in range(3):
            reference = self.item(f"Scaffold {i}")["reference"]
            for text in ("Old", "Older", "Cobalt"):
                service.comment_work_item(self.conn, reference, text)
                requests.create(
                    self.conn,
                    reference,
                    kind="question",
                    prompt=f"{text} Bronze",
                    fields=[field("Name")],
                )
        # Warm the index so this counts only the history read to explain the page.
        self.found("Cobalt")
        reads: list[str] = []

        def track(cursor: sqlite3.Cursor, row: tuple) -> sqlite3.Row:
            result = sqlite3.Row(cursor, row)
            names = set(result.keys())
            if {"body", "report"} <= names:
                reads.append("comment")
            if {"prompt", "answers_json"} <= names and "execution_found" not in names:
                reads.append("question")
            return result

        previous = self.conn.row_factory
        self.conn.row_factory = track
        try:
            for query, finder, expected in (
                ("Cobalt", True, ["comment"] * 3),
                ("Bronze", True, ["comment"] * 9 + ["question"] * 3),
                ("Cobalt", False, ["comment"] * 3 + ["question"] * 3),
            ):
                reads.clear()
                self.assertEqual(3, len(self.found(query, finder=finder)))
                self.assertCountEqual(expected, reads)
        finally:
            self.conn.row_factory = previous

    def test_merge_during_search_preserves_the_match_on_the_report(self) -> None:
        self._merge_during_search("Cobalt", finder=False)
        self._merge_during_search("Nickel", finder=True)

    def _merge_during_search(self, query: str, *, finder: bool) -> None:
        source = self.item("Source")
        target = self.item("Target")
        service.report_work_item(self.conn, source["reference"], {"done": "Made", "next": "Done"})
        report = self.conn.execute("SELECT MAX(id) FROM work_item_comments").fetchone()[0]
        requests.create_list(
            self.conn,
            source["work_item_id"],
            report,
            requests.list_question(
                {"label": query, "options": [{"id": "one", "label": "Step one"}]}
            ),
        )
        requests.create(
            self.conn, source["reference"], kind="question", prompt="Newest", fields=[field("Name")]
        )
        self.conn.commit()
        writer = store.connect()
        self.addCleanup(writer.close)
        thread = words._thread
        merged = False

        def merge(
            conn: sqlite3.Connection, first: sqlite3.Row, older: str
        ) -> Iterator[sqlite3.Row]:
            nonlocal merged
            # The ordinary question moves. The list on the report stays behind.
            if "prompt" in first.keys():  # noqa: SIM118
                with writer:
                    service.merge_work_items(
                        writer, target["reference"], [source["reference"]], force=True
                    )
                merged = True
            return thread(conn, first, older)

        with mock.patch.object(words, "_thread", side_effect=merge):
            [item] = service.search_work_items(self.conn, query, finder=finder)
        self.assertTrue(merged)
        self.assertEqual(query, item["match"]["hit"] if finder else item["question_hit"])
        self.assertFalse(self.conn.in_transaction)

    def test_ranking_and_explanation_use_the_same_revision(self) -> None:
        for mode, query in (("search", "Cobalt"), ("finder", "Nickel"), ("page", "Copper")):
            with self.subTest(mode=mode):
                self._move_after_ranking(query, mode)

    def _move_after_ranking(self, query: str, mode: str) -> None:
        source = self.item("Source")
        target = self.item("Target")
        question = requests.create(
            self.conn, source["reference"], kind="question", prompt=query, fields=[field("Name")]
        )
        self.conn.commit()
        writer = store.connect()
        self.addCleanup(writer.close)
        moved = False

        def merge(*_args: object, **_kwargs: object) -> object:
            nonlocal moved
            if not moved:
                moved = True
                with writer:
                    service.merge_work_items(
                        writer, target["reference"], [source["reference"]], force=True
                    )
            return mock.DEFAULT

        explain = "finder_details" if mode == "finder" else "page_hits"
        with mock.patch.object(words, explain, wraps=getattr(words, explain), side_effect=merge):
            if mode == "page":
                [item] = service.search_work_items_page(self.conn, [query, "Absent"])["work_items"]
            else:
                [item] = service.search_work_items(self.conn, query, finder=mode == "finder")
        self.assertEqual(source["reference"], item["reference"])
        self.assertEqual(query, item["match"]["hit"] if mode == "finder" else item["question_hit"])
        current = self.conn.execute(
            "SELECT work_item_id FROM work_item_requests WHERE request_id=?",
            (question["request_id"],),
        ).fetchone()
        self.assertEqual(target["work_item_id"], current[0])

    def test_tied_questions_keep_the_latest_answer_and_its_prompt(self) -> None:
        item = self.item("Two questions")
        for name in ("First", "Second"):
            request = requests.create(
                self.conn,
                item["reference"],
                kind="question",
                prompt=f"{name} question",
                fields=[field("Name")],
            )
            requests.resolve(
                self.conn,
                request["request_id"],
                status="answered",
                expected_revision=0,
                answers={"reply": f"{name} beryl"},
            )
        self.conn.execute("UPDATE work_item_requests SET created_at = '2026-01-01T00:00:00Z'")
        [hit] = service.search_work_items(self.conn, "beryl")
        self.assertEqual("Second question", hit["question_hit"])
        [detail] = service.search_work_items(self.conn, "beryl", finder=True)
        self.assertEqual("answer", detail["match"]["source"])
        self.assertEqual("Second ", detail["match"]["before"])

    def test_a_title_hit_ranks_above_a_description_hit(self) -> None:
        described = self.item("Unrelated heading", description="The gearbox rattles")
        titled = self.item("Gearbox rattles", description="Seen on the test bench")
        # The description hit is the newer change, which ordered the substring search.
        service.update_work_item(self.conn, described["reference"], priority="high")
        self.assertEqual([titled["reference"], described["reference"]], self.found("gearbox"))

    def test_three_words_standing_apart_find_the_item(self) -> None:
        wanted = self.item("Index the comments", description="Searches must read what agents wrote")
        service.comment_work_item(self.conn, wanted["reference"], "ranking by bm25 later")
        self.item("Index the titles only")
        # Words in other forms, apart, across the title, the description and a comment.
        self.assertEqual([wanted["reference"]], self.found("searching comment rankings"))

    def test_a_russian_word_meets_its_other_forms_and_yo_meets_ie(self) -> None:
        # "Poisk po slovam" with a description "yolka"; asked for as "poiska slov" and
        # as "yelka", the spelling with ie for yo.
        wanted = self.item("Поиск по словам", description="ёлка")
        self.assertEqual([wanted["reference"]], self.found("поиска слов"))
        self.assertEqual([wanted["reference"]], self.found("елка"))

    def test_a_hit_says_which_comment_question_or_summary_holds_the_words(self) -> None:
        item = self.item("Plain title")
        service.comment_work_item(self.conn, item["reference"], "the flux capacitor hums")
        service.comment_work_item(self.conn, item["reference"], "unrelated")
        [hit] = service.search_work_items(self.conn, "capacitor flux")
        self.assertEqual("the flux capacitor hums", hit["comment_hit"])
        self.assertNotIn("question_hit", hit)
        self.assertNotIn("summary_hit", hit)

    def test_a_space_scopes_the_word_search(self) -> None:
        service.create_planning_space(self.conn, name="Other", key="OTH")
        here = self.item("Shared wording")
        service.create_work_item(self.conn, space="OTH", title="Shared wording")
        self.assertEqual([here["reference"]], self.found("wording", space="WRD"))
        self.assertEqual(2, len(self.found("wording")))

    def test_a_title_holding_the_words_ranks_above_a_body_full_of_them(self) -> None:
        """More of the words in the title ranks higher, whatever the rest holds."""

        wordy = self.item("Unrelated heading", description="brass valve " * 20)
        service.set_summary(
            self.conn,
            wordy["reference"],
            {"done": "brass valve fitted", "next": "brass valve again"},
        )
        for _ in range(3):
            service.comment_work_item(self.conn, wordy["reference"], "the brass valve again")
        half = self.item("Brass fittings", description="the valve " * 20)
        titled = self.item(
            "Valve of brass sticks",
            description="Seen on the test bench after a long run in the cold. " * 10,
        )
        # The body-heavy item is the newest change, which breaks a tie.
        service.update_work_item(self.conn, wordy["reference"], priority="high")
        self.assertEqual(
            [titled["reference"], half["reference"], wordy["reference"]],
            self.found("brass valve"),
        )

    def test_an_open_item_ranks_above_a_closed_one_whose_title_holds_as_many_words(self) -> None:
        done = self.item("Search a talk")
        partly = self.item("Search", description="A talk is long.")
        open_one = self.item("Search every word that stands in a talk, however long the talk is")
        self.assertEqual(
            [done["reference"], open_one["reference"], partly["reference"]],
            self.found("search talk"),
        )
        service.transition_work_item(self.conn, done["reference"], "cancelled", force=True)
        self.assertEqual(
            [open_one["reference"], done["reference"], partly["reference"]],
            self.found("search talk"),
        )

    def test_a_hit_is_the_stretch_around_the_words_on_one_line(self) -> None:
        item = self.item("Plain title")
        long = "lead " * 40 + "the flux\ncapacitor hums " + "tail " * 40
        service.comment_work_item(self.conn, item["reference"], long)
        [hit] = service.search_work_items(self.conn, "capacitor")
        excerpt = str(hit["comment_hit"])
        self.assertLessEqual(len(excerpt), words.EXCERPT)
        self.assertIn("the flux capacitor hums", excerpt)
        self.assertTrue(excerpt.startswith("…lead "), excerpt)
        self.assertTrue(excerpt.endswith("…"), excerpt)

    def test_a_report_is_excerpted_as_the_text_of_its_fields(self) -> None:
        item = self.item("Plain title")
        service.set_summary(
            self.conn,
            item["reference"],
            {"done": "prefix " * 30 + "the gyroscope drifts", "next": "recalibrate"},
        )
        [hit] = service.search_work_items(self.conn, "gyroscope")
        # The summary is written as a report under the item, and its excerpt is text.
        self.assertTrue(str(hit["comment_hit"]).startswith("…prefix "), hit["comment_hit"])
        self.assertIn("the gyroscope drifts recalibrate", hit["comment_hit"])
        self.assertIs(True, hit["summary_hit"])

    def test_without_the_index_a_query_is_read_as_one_phrase(self) -> None:
        item = self.item("Two words", description="apart then together: words two")
        self.assertEqual([item["reference"]], self.found("two words"))
        self.conn.execute("DROP TABLE work_item_search")
        self.assertEqual([item["reference"]], self.found("words two"))
        self.assertEqual([], self.found("two together"))


class EachFieldTests(_Store):
    """Every text an item is found by finds it, by words and by a phrase, and says where.

    Each item holds one made-up word in one field only. A word search reads the
    index, an exact one the substring match, and the finder names the field: the
    three have to agree on what an item is found by.
    """

    def setUp(self) -> None:
        super().setUp()
        self.by_word: dict[str, str] = {}

        def put(word: str, item: dict) -> dict:
            self.by_word[word] = item["reference"]
            return item

        put("quokka", self.item("Quokka title"))
        put("wombat", self.item("Plain", description="A wombat below"))
        put("dingo", self.item("Plain", labels=["dingo"]))
        put("kookaburra", self.item("Plain", source="docs/kookaburra.md"))
        project = put("numbat", self.item("Plain"))
        self.conn.execute(
            "INSERT INTO work_item_projects(work_item_id, project_id, source)"
            " VALUES(?, 'numbat', 'commits')",
            (project["work_item_id"],),
        )
        words.bring_current(self.conn)
        summary = put("echidna", self.item("Plain"))
        service.set_summary(
            self.conn, summary["reference"], {"done": "echidna found", "next": "later"}
        )
        put("bilby", self.item("Plain"))
        service.comment_work_item(self.conn, self.by_word["bilby"], "Spoke of a bilby")
        put("dugong", self.item("Plain"))
        service.report_work_item(
            self.conn, self.by_word["dugong"], {"done": "dugong seen", "next": "later"}
        )
        for word, prompt, fields in (
            ("platypus", "Which platypus?", [field("Name")]),
            ("wallaby", "Pick one", [field("Name the wallaby")]),
            (
                "taipan",
                "Pick one",
                [
                    {
                        "id": "pick",
                        "label": "Which",
                        "type": "choice",
                        "required": True,
                        "options": [{"id": "a", "label": "taipan"}, {"id": "b", "label": "B"}],
                    }
                ],
            ),
        ):
            asked = put(word, self.item("Plain"))
            requests.create(
                self.conn, asked["reference"], kind="question", prompt=prompt, fields=fields
            )
        answered = put("quoll", self.item("Plain"))
        request = requests.create(
            self.conn,
            answered["reference"],
            kind="question",
            prompt="Pick one",
            fields=[field("Name")],
        )
        requests.resolve(
            self.conn,
            request["request_id"],
            status="answered",
            expected_revision=0,
            answers={"reply": "The quoll"},
        )

    #: Where each word stands: the field the finder names, and what a hit says.
    WHERE: ClassVar[dict[str, tuple[str, dict[str, object]]]] = {
        "quokka": ("title", {}),
        "wombat": ("description", {}),
        "dingo": ("label", {}),
        "kookaburra": ("source", {}),
        "numbat": ("project", {}),
        "echidna": ("summary", {"comment_hit": "echidna found later", "summary_hit": True}),
        "bilby": ("comment", {"comment_hit": "Spoke of a bilby"}),
        "dugong": ("report", {"comment_hit": "dugong seen later"}),
        "platypus": ("question", {"question_hit": "Which platypus?"}),
        "wallaby": ("question", {"question_hit": "Pick one"}),
        "taipan": ("question", {"question_hit": "Pick one"}),
        "quoll": ("answer", {"question_hit": "Pick one"}),
    }

    def test_every_field_finds_its_item_and_names_itself(self) -> None:
        self.assertEqual(set(self.WHERE), set(self.by_word))
        hit_keys = ("comment_hit", "question_hit", "summary_hit")
        for word, (source, said) in self.WHERE.items():
            for exact in (False, True):
                with self.subTest(word=word, exact=exact):
                    [hit] = service.search_work_items(self.conn, word, exact=exact)
                    self.assertEqual(self.by_word[word], hit["reference"])
                    self.assertEqual(said, {key: hit[key] for key in hit_keys if key in hit})
                    [found] = service.search_work_items(self.conn, word, exact=exact, finder=True)
                    self.assertEqual(source, found["match"]["source"])
                    self.assertEqual(word, found["match"]["hit"].lower())

    def test_a_phrase_reads_the_strings_of_a_json_field_not_its_keys_or_marks(self) -> None:
        """As the index reads them: a summary's or report's keys and a label list's
        brackets and quotes are no text of the item."""

        for query in ("next", '"done"', '["dingo"'):
            with self.subTest(query=query):
                self.assertEqual([], self.found(query, exact=True))
        self.assertEqual([self.by_word["dingo"]], self.found("dingo", exact=True))

    def test_a_reference_names_itself_last_and_first(self) -> None:
        reference = self.by_word["wombat"]
        [found, *_] = service.search_work_items(self.conn, reference, finder=True)
        self.assertEqual(
            {"source": "reference", "before": "", "hit": reference, "after": ""}, found["match"]
        )
        # What every item of the space holds only in its reference is named there.
        found_all = service.search_work_items(self.conn, "WRD", exact=True, finder=True)
        self.assertEqual(len(self.by_word), len(found_all))
        self.assertEqual({"reference"}, {item["match"]["source"] for item in found_all})


class SearchPageTests(_Store):
    """One page for several queries, and the looser pick when every word found little."""

    def page(self, query: object, **options: object) -> dict:
        return service.search_work_items_page(self.conn, query, **options)  # type: ignore[arg-type]

    @staticmethod
    def references(rows: list[dict]) -> list[str]:
        return [row["reference"] for row in rows]

    def test_several_queries_answer_each_item_once_naming_what_found_it(self) -> None:
        both = self.item("Kestrel and osprey survey")
        kestrel = self.item("Kestrel nest box")
        osprey = self.item("Osprey platform")
        answer = self.page(["kestrel", "osprey"])
        rows = {row["reference"]: row for row in answer["work_items"]}
        self.assertEqual(3, len(answer["work_items"]))
        self.assertEqual(["kestrel", "osprey"], rows[both["reference"]]["found_by"])
        self.assertEqual(["kestrel"], rows[kestrel["reference"]]["found_by"])
        self.assertEqual(["osprey"], rows[osprey["reference"]]["found_by"])
        # The first query's items come first, in its order.
        self.assertEqual(
            {both["reference"], kestrel["reference"]},
            set(self.references(answer["work_items"][:2])),
        )
        # One query, or the same one twice, names nothing: every row was found by it.
        for asked in ("kestrel", ["kestrel", " kestrel "]):
            with self.subTest(asked=asked):
                self.assertNotIn(
                    "found_by", {key for row in self.page(asked)["work_items"] for key in row}
                )

    def test_one_tree_covers_the_page_and_its_looser_matches_across_spaces(self) -> None:
        service.create_planning_space(self.conn, name="Other", key="OTH")
        main = self.item("Brass valve")
        other = service.create_work_item(self.conn, space="OTH", title="Copper pipe")
        spare = service.create_work_item(self.conn, space="OTH", title="Brass spool")
        for queries, expected in (
            (["brass valve"], [main]),
            (["brass valve", "copper pipe"], [main, other]),
        ):
            with self.subTest(queries=queries):
                with mock.patch.object(item_tree, "of_spaces", wraps=item_tree.of_spaces) as trees:
                    answer = self.page(queries, any_word=True)
                self.assertEqual(self.references(expected), self.references(answer["work_items"]))
                self.assertEqual([spare["reference"]], self.references(answer["any_word"]))
                trees.assert_called_once()

    def test_a_short_page_reads_only_the_branches_it_shows(self) -> None:
        for number in range(12):
            self.item(f"Other work {number}")
        one = self.item("Brass valve")
        with mock.patch.object(item_tree, "_node", wraps=item_tree._node) as nodes:
            answer = self.page(["valve"])
        self.assertEqual([one["reference"]], self.references(answer["work_items"]))
        self.assertEqual(1, nodes.call_count)

    def test_a_page_keeps_ancestor_blockers_and_the_start_below_a_container(self) -> None:
        tree = Tree(self.conn)
        goal = tree.add("G", kind="goal", state="container")
        stage = tree.add("S", kind="stage", state="container", parent="G")
        task = tree.add("t", state="dev", started=True, parent="S")
        tree.add("sibling", state="ready", parent="G")
        tree.add("blocker", state="ready")
        tree.block("blocker", "G")
        leaf = item_tree.of_spaces(self.conn, [tree.space_id], page=[task])
        self.assertEqual({task, stage, goal}, set(leaf.nodes))
        self.assertEqual([tree.refs["blocker"]], leaf.waits_for(goal))
        branch = item_tree.of_spaces(self.conn, [tree.space_id], page=[stage])
        self.assertEqual({task, stage, goal}, set(branch.nodes))
        self.assertEqual("in_progress", branch.container_state(stage))
        self.assertEqual(leaf.started_at(task), branch.started_at(stage))

    def test_a_page_of_several_queries_is_cut_when_any_query_had_more(self) -> None:
        for number in range(3):
            self.item(f"Kestrel ring {number}")
        self.item("Osprey platform")
        first = self.page(["kestrel", "osprey"], limit=2)
        self.assertEqual((True, 2), (first["truncated"], first["next_offset"]))
        self.assertEqual(3, len(first["work_items"]))
        rest = self.page(["kestrel", "osprey"], limit=2, offset=2)
        self.assertEqual((False, None), (rest["truncated"], rest["next_offset"]))
        self.assertEqual(1, len(rest["work_items"]))

    def walk(self, query: object, **options: object) -> list[list[dict]]:
        """Every page of a search, read from each `next_offset` until it is None."""

        pages: list[list[dict]] = []
        offset: int | None = 0
        while offset is not None:
            answer = self.page(query, offset=offset, **options)
            pages.append(answer["work_items"])
            offset = answer["next_offset"]
        return pages

    def test_a_walk_of_several_queries_answers_each_item_once_on_its_best_page(self) -> None:
        """The queries rank an item at different places, and each page used to answer
        the items of every query's own slice of it: an item first in one query and
        second in another came again on the next page, and each page named only the
        queries that found it there."""

        self.item("Cedar")
        self.item("Cedar birch")
        self.item("Cedar fence post")
        # Last for `cedar`, which only its description holds, and first or second for
        # `birch`: its page is read before `cedar`'s reaches it.
        self.item("Birch bark", description="stacked beside the cedar")
        queries = ["cedar", "birch"]
        # The controls: each query alone, paged as one query always was.
        alone = {
            query: [row["reference"] for page in self.walk(query, limit=1) for row in page]
            for query in queries
        }
        self.assertEqual(4, len(alone["cedar"]))
        self.assertEqual(2, len(alone["birch"]))
        pages = self.walk(queries, limit=1)
        walked = [row["reference"] for page in pages for row in page]
        self.assertEqual(sorted(set(alone["cedar"]) | set(alone["birch"])), sorted(walked))
        self.assertEqual(len(set(walked)), len(walked), walked)
        for number, page in enumerate(pages):
            for row in page:
                with self.subTest(row=row["reference"]):
                    # Every query that found it, whichever page that query had it on.
                    self.assertEqual(
                        [query for query in queries if row["reference"] in alone[query]],
                        row["found_by"],
                    )
                    # It stands on the page of its best place among the queries.
                    self.assertEqual(
                        min(
                            alone[query].index(row["reference"])
                            for query in queries
                            if row["reference"] in alone[query]
                        ),
                        number,
                    )

    def test_too_many_queries_or_none_are_refused(self) -> None:
        with self.assertRaisesRegex(ValueError, f"at most {service.MAX_QUERIES} queries"):
            self.page([f"word{number}" for number in range(service.MAX_QUERIES + 1)])
        with self.assertRaisesRegex(ValueError, "query is required"):
            self.page([])

    def test_every_word_finding_little_adds_the_pick_by_any_word(self) -> None:
        partial = self.item("Brass gasket", description="fitted last spring")
        described = self.item("Pump overhaul", description="the gasket was replaced")
        self.item("Unrelated heading")
        whole = self.item("Brass gasket leak")
        answer = self.page("brass gasket leak", any_word=True)
        self.assertEqual([whole["reference"]], self.references(answer["work_items"]))
        # The title weighs more than the description; the whole match is not repeated.
        self.assertEqual(
            [partial["reference"], described["reference"]], self.references(answer["any_word"])
        )
        # Without asking, as a screen's search does, the answer is as it was.
        self.assertNotIn("any_word", self.page("brass gasket leak"))

    def test_the_pick_by_any_word_stays_out_where_nothing_is_loose(self) -> None:
        self.item("Brass gasket")
        for number in range(service.ANY_WORD_BELOW):
            self.item(f"Brass gasket leak {number}")
        cases = {
            "enough every-word matches": ("brass gasket leak", {}),
            "a later page": ("brass valve", {"offset": 1}),
            "one word": ("valve", {}),
            "an exact substring": ("brass valve", {"exact": True}),
            "a reference": ("WRD-1", {}),
        }
        for case, (query, options) in cases.items():
            with self.subTest(case):
                self.assertNotIn("any_word", self.page(query, any_word=True, **options))
        # Each query of several loosens alone, and its pick names it.
        answer = self.page(["brass valve", "brass gasket leak"], any_word=True)
        self.assertEqual({("brass valve",)}, {tuple(row["found_by"]) for row in answer["any_word"]})

    def test_the_pick_by_any_word_keeps_the_filters(self) -> None:
        closed = self.item("Brass gasket")
        service.transition_work_item(self.conn, closed["reference"], "cancelled", force=True)
        open_one = self.item("Gasket for the brass pump", labels=["plumbing"])
        self.item("Leaking brass tap")
        answer = self.page("brass gasket valve", any_word=True, open_items=True, label="plumbing")
        self.assertEqual([open_one["reference"]], self.references(answer["any_word"]))

    def test_similar_reads_a_title_before_anything_is_filed(self) -> None:
        """The pick create_work_item names after the write, asked for before it."""

        decided = self.item(
            "Name each courier by its delivery route", description="decided by the owner"
        )
        service.transition_work_item(self.conn, decided["reference"], "cancelled", force=True)
        other = self.item("Courier van service schedule")
        self.item("Unrelated heading")
        count = "SELECT COUNT(*) FROM work_items"
        before = self.conn.execute(count).fetchone()[0]
        title = "Unique courier names across delivery shifts"
        answer = self.page(title, similar=True)
        self.assertEqual(before, self.conn.execute(count).fetchone()[0])
        self.assertEqual(
            [decided["reference"], other["reference"]], self.references(answer["work_items"])
        )
        self.assertNotIn("any_word", self.page(title, similar=True, any_word=True))
        self.assertEqual(
            [other["reference"]],
            self.references(self.page(title, similar=True, open_items=True)["work_items"]),
        )


class SimilarTests(_Store):
    def create(self, **arguments: object) -> dict:
        from server import mcp_surface

        answer = mcp_surface.call_tool(self.conn, "create_work_item", {"space": "WRD", **arguments})
        assert isinstance(answer, dict)
        return answer

    def test_a_new_item_names_the_open_items_reading_like_it(self) -> None:
        close = self.item("Search finds nothing for three words")
        nearer = self.item("Search finds nothing for three words or two")
        closed = self.item("Search finds nothing for three words, closed")
        service.transition_work_item(self.conn, closed["reference"], "cancelled", force=True)
        for number in range(3):
            self.item(f"Search unrelated {number}")
        self.item("Something else entirely")
        answer = self.create(title="Search finds nothing for three words or more")
        references = [entry["reference"] for entry in answer["similar"]]
        self.assertEqual(words.SIMILAR_LIMIT, len(references))
        self.assertEqual({nearer["reference"], close["reference"]}, set(references[:2]))
        self.assertNotIn(closed["reference"], references)
        self.assertNotIn(answer["reference"], references)
        self.assertEqual(
            {"reference", "title"}, {key for entry in answer["similar"] for key in entry}
        )

    def test_a_linked_item_or_another_space_is_not_news(self) -> None:
        linked = self.item("Calibrate the hygrometer")
        service.create_planning_space(self.conn, name="Other", key="OTH")
        service.create_work_item(self.conn, space="OTH", title="Calibrate the hygrometer")
        answer = self.create(
            title="Calibrate the hygrometer again",
            links=[{"other": linked["reference"], "kind": "discovered-from"}],
        )
        self.assertEqual([], answer["similar"])

    def test_nothing_alike_names_nothing_and_creates_anyway(self) -> None:
        self.item("Calibrate the hygrometer")
        answer = self.create(title="Paint the fence")
        self.assertEqual([], answer["similar"])
        self.assertEqual(
            "Paint the fence", service.get_work_item(self.conn, answer["reference"])["title"]
        )

    def test_a_short_title_borrows_the_description_words(self) -> None:
        wanted = self.item("Quarterly reconciliation of the ledger")
        answer = self.create(title="Ledger", description="quarterly reconciliation is late")
        self.assertEqual([wanted["reference"]], [entry["reference"] for entry in answer["similar"]])


if __name__ == "__main__":
    unittest.main()
