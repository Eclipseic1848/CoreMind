"""用真实本地 Qdrant 和确定性向量验证持久索引的发布边界。"""

import io
import subprocess
import sys
import tempfile
import unittest
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FutureTimeout
from contextlib import closing, redirect_stderr
from pathlib import Path
from threading import Event
from types import SimpleNamespace
from unittest.mock import patch

from knowledge_catalog import KnowledgeCatalog
from coremind_knowledge_mcp import retrieval
from coremind_knowledge_mcp.server import main


class TestIndex(retrieval.KnowledgeIndex):
    def __init__(self, path):
        with (
            patch.object(retrieval, "verify_model"),
            patch.object(retrieval, "Tokenizer"),
            patch.object(retrieval.ort, "InferenceSession"),
        ):
            super().__init__(path.parent, index_dir=path)
        self.encoded = []

    def _encode(self, texts):
        self.encoded.extend(texts)
        for value in texts:
            terms = sorted({ord(char) for char in value})
            yield [1.0] + [0.0] * 1023, retrieval.models.SparseVector(
                indices=terms, values=[1.0] * len(terms)
            )


def document(ident, text, version=1, access="public", until=None):
    return {
        "docId": ident, "version": version, "file": f"{ident}.pdf", "access": access,
        "validFrom": "2026-01-01", "validUntil": until,
        "chunks": [{"locator": "page:1", "text": text}, {"locator": "page:1", "text": "固定页脚"}],
    }


def search(catalog, text, scope="public", day="2026-02-01"):
    return catalog.search(text, scope=scope, as_of=day)


class PersistentIndexTest(unittest.TestCase):
    def test_long_tables_keep_exact_citations_and_original_chunk_numbers_after_reopen(self):
        header = "| 物料 | 库存 |\n|---|---|"
        rows = [f"| 商品{row} | " + "正常" * 6 + " |" for row in range(45)]
        rows[0] += "青鹭"
        rows[-1] += "绛猬"
        raw = header + "\n" + "\n".join(rows)
        record = document("inventory", raw, access="staff")
        with tempfile.TemporaryDirectory() as folder:
            state, vectors = Path(folder) / "catalog.json", Path(folder) / "vectors"
            for reopened in (False, True):
                with closing(TestIndex(vectors)) as index:
                    index.tokenizer.encode.side_effect = lambda text: SimpleNamespace(ids=range(len(text) + 2))
                    catalog = KnowledgeCatalog(index, state)
                    if not reopened:
                        catalog.import_documents([record, document("short", header + "\n| 甲 | 一 |")])
                    def resolve(chunk_id, scope="staff"):
                        return catalog.resolve("inventory", 1, "inventory.pdf", locator="page:1",
                                               scope=scope, as_of="2026-02-01", chunk_id=chunk_id)
                    self.assertEqual(resolve(1)["text"], raw)
                    self.assertEqual(resolve(2)["text"], "固定页脚")
                    self.assertEqual(search(catalog, "甲")[0]["chunkId"], 1)
                    ids = []
                    for marker in ("青鹭", "绛猬"):
                        hit = search(catalog, marker, "staff")[0]
                        ids.append(hit["chunkId"])
                        self.assertIn(marker, hit["text"])
                        self.assertTrue(hit["text"].startswith(header))
                        self.assertEqual(resolve(hit["chunkId"])["text"], hit["text"])
                        self.assertEqual(resolve(hit["chunkId"], "public")["status"], "unknown")
                    self.assertGreater(ids[0], 2)
                    self.assertGreater(ids[1], ids[0])
                    long_cell = "碧" * 2000
                    pieces = index.split_table(header + "\n" + long_cell)
                    self.assertEqual("".join(piece.removeprefix(header + "\n") for piece in pieces), long_cell)
                    self.assertTrue(all(len(index.tokenizer.encode(piece).ids) <= 512 for piece in pieces))

    def test_reopening_an_older_encoding_rebuilds_once_from_the_catalog(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            state, vectors = root / "catalog.json", root / "vectors"
            with patch.object(retrieval, "INDEX_ENCODING_REVISION", 2), closing(TestIndex(vectors)) as index:
                KnowledgeCatalog(index, state).import_document(document("old", "蓝鹭"))
            committed = state.read_bytes()

            with closing(TestIndex(vectors)) as index:
                catalog = KnowledgeCatalog(index, state)
                self.assertIn("蓝鹭", index.encoded)
                self.assertEqual(search(catalog, "蓝鹭")[0]["docId"], "old")
                self.assertEqual(state.read_bytes(), committed)

            with closing(TestIndex(vectors)) as index:
                KnowledgeCatalog(index, state)
                self.assertEqual(index.encoded, [])

    def test_overlapping_imports_preserve_both_documents_and_index_after_reopen(self):
        entered, release, second_started = Event(), Event(), Event()
        first, second = document("first", "蓝鹭"), document("second", "翠谷")

        def delayed_records():
            entered.set()
            self.assertTrue(release.wait(10))
            yield first

        def import_second(catalog):
            second_started.set()
            return catalog.import_document(second)

        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            state, vectors = root / "catalog.json", root / "vectors"
            with closing(TestIndex(vectors)) as index, ThreadPoolExecutor(max_workers=2) as pool:
                catalog = KnowledgeCatalog(index, state)
                one = pool.submit(catalog.import_documents, delayed_records())
                try:
                    self.assertTrue(entered.wait(5))
                    two = pool.submit(import_second, catalog)
                    self.assertTrue(second_started.wait(5))
                    with self.assertRaises(FutureTimeout):
                        two.result(timeout=0.25)
                finally:
                    release.set()
                self.assertEqual(one.result(timeout=5)["imported"], 1)
                self.assertEqual(two.result(timeout=5), "imported")
                self.assertEqual(set(catalog.documents), {("first", 1), ("second", 1)})
            with closing(TestIndex(vectors)) as index:
                restored = KnowledgeCatalog(index, state)
                self.assertEqual(index.encoded, [])
                for record in (first, second):
                    self.assertIn((record["docId"], 1), restored.documents)
                    self.assertEqual(search(restored, record["chunks"][0]["text"])[0]["docId"], record["docId"])

    def test_explicit_identifier_ranks_visible_current_chunks_ahead_of_similar_ids(self):
        with tempfile.TemporaryDirectory() as folder, closing(TestIndex(Path(folder) / "vectors")) as index:
            catalog = KnowledgeCatalog(index)
            target = document("DOC-123", "榆木台", access="records")
            distractor = document("DOC-1234", "DOC-123 办理窗口")
            catalog.import_documents([
                target,
                distractor,
                document("DOC-123", "过期", version=2, until="2026-01-04"),
                document("特别 名称", "编号只在元数据"),
            ])
            for mode in ("dense", "sparse", "hybrid"):
                q = {"as_of": "2026-02-01", "mode": mode, "limit": 1}
                card = catalog.search("请查DOC-123的办理窗口", scope="records", **q)[0]
                self.assertEqual((card["docId"], card["version"]), ("DOC-123", 1))
                self.assertNotEqual(catalog.search("DOC-123 办理窗口", scope="public", **q)[0]["docId"], "DOC-123")
                self.assertEqual(catalog.search("「特别 名称」", scope="records", **q)[0]["docId"], "特别 名称")
            catalog.withdraw("DOC-123", 1)
            self.assertEqual(search(catalog, "DOC-123 办理窗口", "records")[0]["docId"], "DOC-1234")

    def test_cli_index_directory_must_be_separate_from_catalog_assets(self):
        with tempfile.TemporaryDirectory() as folder:
            project = Path(folder)
            manifest, model, state = project / "manifest.json", project / "model", project / "catalog.json"
            for path in (project, project / "sources" / "index", model, state, state.with_suffix(".json.tmp")):
                with self.subTest(index_dir=path):
                    argv = ["coremind-knowledge-mcp", "--manifest", str(manifest), "--model-dir", str(model),
                            "--state", str(state), "--scope", "public", "--index-dir", str(path)]
                    env = {"COREMIND_KNOWLEDGE_AUTHORIZATION": "Bearer " + "x" * 24}
                    output = io.StringIO()
                    with patch.object(sys, "argv", argv), patch.dict("os.environ", env), redirect_stderr(output):
                        with self.assertRaises(SystemExit) as error:
                            main()
                    self.assertEqual(error.exception.code, 2)
                    self.assertIn("--index-dir 必须与状态文件", output.getvalue())

    def test_cold_open_update_and_withdraw(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            path = root / "vectors"
            state = root / "catalog.json"
            original = document("manual", "蓝鹭")
            restricted = document("private", "紫藤", access="records", until="2026-03-01")
            with closing(TestIndex(path)) as index:
                catalog = KnowledgeCatalog(index, state)
                catalog.import_documents([original, restricted])
                self.assertEqual(index.encoded, ["蓝鹭", "固定页脚", "紫藤", "固定页脚"])
                lock = subprocess.run(
                    [sys.executable, "-B", "-X", "utf8", "-c",
                     "import sys; from qdrant_client import QdrantClient; QdrantClient(path=sys.argv[1]).close()",
                     str(path)],
                    capture_output=True, timeout=20, encoding="utf-8",
                )
                self.assertNotEqual(lock.returncode, 0)
                self.assertIn("already accessed", lock.stderr)

            with closing(TestIndex(path)) as index:
                catalog = KnowledgeCatalog(index, state)
                self.assertEqual(index.encoded, [])
                self.assertEqual(search(catalog, "紫藤"), [])
                self.assertEqual(search(catalog, "紫藤", "records", "2026-03-01"), [])
                (hit,) = search(catalog, "紫藤", "records")
                self.assertEqual(hit["chunkId"], 1)
                self.assertNotIn("_generation", hit)
                resolved = catalog.resolve("private", 1, "private.pdf", chunk_id=hit["chunkId"],
                                           scope="records", as_of="2026-02-01")
                self.assertEqual(resolved["text"], hit["text"])

                index.encoded.clear()
                catalog.import_documents([document("manual", "翠谷", version=2)],
                                         withdrawals=[("manual", 1)])
                self.assertEqual(index.encoded, ["翠谷"])
                self.assertEqual(search(catalog, "蓝鹭"), [])
                self.assertEqual(search(catalog, "翠谷")[0]["version"], 2)
                index.encoded.clear()
                catalog.withdraw("manual", 2)
                self.assertEqual(index.encoded, [])

            with closing(TestIndex(path)) as index:
                catalog = KnowledgeCatalog(index, state)
                self.assertEqual(index.encoded, [])
                self.assertEqual(search(catalog, "翠谷"), [])
                resolved = catalog.resolve("manual", 2, "manual.pdf", chunk_id=1,
                                           scope="public", as_of="2026-02-01")
                self.assertEqual(resolved["status"], "withdrawn")

    def test_partial_upsert_and_failed_catalog_save_survive_reopen(self):
        for failure in ("partial-upsert", "catalog-save"):
            with self.subTest(failure=failure), tempfile.TemporaryDirectory() as folder:
                root = Path(folder)
                path, state = root / "vectors", root / "catalog.json"
                original, replacement = document("manual", "蓝鹭"), document("manual", "翠谷", version=2)
                with closing(TestIndex(path)) as index:
                    catalog = KnowledgeCatalog(index, state)
                    catalog.import_document(original)
                    old = state.read_bytes()
                    write = index.db.upsert

                    def fail_after_one(collection_name, points, **kwargs):
                        write(collection_name, points[:1], **kwargs)
                        raise OSError("模拟索引写入中断")

                    fault = (
                        patch.object(index.db, "upsert", side_effect=fail_after_one)
                        if failure == "partial-upsert"
                        else patch.object(catalog, "_save", side_effect=OSError("模拟目录发布失败"))
                    )
                    with fault, self.assertRaises(OSError):
                        catalog.import_documents([replacement], withdrawals=[("manual", 1)])
                    self.assertEqual(state.read_bytes(), old)
                    self.assertEqual(search(catalog, "蓝鹭")[0]["version"], 1)
                    self.assertEqual(search(catalog, "翠谷"), [])

                with closing(TestIndex(path)) as index:
                    catalog = KnowledgeCatalog(index, state)
                    self.assertEqual(index.encoded, [])
                    self.assertEqual(search(catalog, "蓝鹭")[0]["version"], 1)
                    self.assertEqual(search(catalog, "翠谷"), [])
                    catalog.import_documents([replacement], withdrawals=[("manual", 1)])
                    self.assertEqual(search(catalog, "蓝鹭"), [])
                    self.assertEqual(search(catalog, "翠谷")[0]["version"], 2)

    def test_matching_point_count_does_not_accept_changed_reader_metadata(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            path, state = root / "vectors", root / "catalog.json"
            with closing(TestIndex(path)) as index:
                catalog = KnowledgeCatalog(index, state)
                catalog.import_document(document("private", "紫藤", access="records"))
                points, _ = index.db.scroll("knowledge")
                index.db.set_payload("knowledge", {"access": "public"},
                                     points=[point.id for point in points])

            with closing(TestIndex(path)) as index:
                catalog = KnowledgeCatalog(index, state)
                self.assertEqual(set(index.encoded), {"紫藤", "固定页脚"})
                self.assertEqual(search(catalog, "紫藤"), [])
                self.assertEqual(search(catalog, "紫藤", "records")[0]["access"], "records")

    def test_failed_generations_are_collected_on_reopen_and_publish(self):
        with tempfile.TemporaryDirectory() as folder:
            path, state = Path(folder) / "vectors", Path(folder) / "catalog.json"
            with closing(TestIndex(path)) as index:
                catalog = KnowledgeCatalog(index, state)
                catalog.import_document(document("manual", "蓝鹭"))
                for attempt in range(3):
                    candidate = document(f"draft-{attempt}", "暂存")
                    candidate["chunks"] *= 22
                    with patch.object(catalog, "_save", side_effect=OSError), self.assertRaises(OSError):
                        catalog.import_document(candidate)
                self.assertEqual(search(catalog, "暂存"), [])

            with closing(TestIndex(path)) as index:
                catalog = KnowledgeCatalog(index, state)
                self.assertEqual(search(catalog, "蓝鹭")[0]["docId"], "manual")
                self.assertEqual(search(catalog, "暂存"), [])
                self.assertEqual(index.db.count("knowledge").count, 2)
                with patch.object(catalog, "_save", side_effect=OSError), self.assertRaises(OSError):
                    catalog.import_document(document("draft", "暂存"))
                catalog.import_document(document("confirmed", "归档"))
                self.assertEqual(index.db.count("knowledge").count, 4)
                self.assertEqual(search(catalog, "暂存"), [])
                self.assertEqual(search(catalog, "归档")[0]["docId"], "confirmed")
                with patch.object(index.db, "delete", side_effect=OSError), self.assertLogs(retrieval.__name__):
                    self.assertEqual(catalog.import_document(document("receipt", "回执")), "imported")
                self.assertEqual(search(catalog, "回执")[0]["docId"], "receipt")
                catalog.withdraw("receipt", 1)
                self.assertEqual(index.db.count("knowledge").count, 4)

    def test_last_point_persistence_error_rewrites_in_process_before_publish(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            path, state = root / "vectors", root / "catalog.json"
            original, replacement = document("manual", "蓝鹭"), document("manual", "翠谷", version=2)
            with closing(TestIndex(path)) as index:
                catalog = KnowledgeCatalog(index, state)
                catalog.import_document(original)
                old = state.read_bytes()
                storage = index.db._client.collections["knowledge"].storage
                persist = storage.persist
                writes = 0

                def fail_last_point(point):
                    nonlocal writes
                    writes += 1
                    if writes == len(replacement["chunks"]):
                        raise OSError("模拟最后一点 SQLite 写入失败")
                    persist(point)

                with patch.object(storage, "persist", side_effect=fail_last_point), self.assertRaises(OSError):
                    catalog.import_documents([replacement], withdrawals=[("manual", 1)])
                self.assertEqual(writes, 2)
                self.assertEqual(state.read_bytes(), old)
                self.assertEqual(search(catalog, "蓝鹭")[0]["version"], 1)
                self.assertEqual(search(catalog, "翠谷"), [])

                with patch.object(storage, "persist", wraps=persist) as rewrite:
                    catalog.import_documents([replacement], withdrawals=[("manual", 1)])
                self.assertEqual(rewrite.call_count, 2)
                self.assertEqual(search(catalog, "蓝鹭"), [])
                self.assertEqual(search(catalog, "翠谷")[0]["version"], 2)

            with closing(TestIndex(path)) as index:
                catalog = KnowledgeCatalog(index, state)
                self.assertEqual(index.encoded, [])
                self.assertEqual(search(catalog, "翠谷")[0]["version"], 2)


if __name__ == "__main__":
    unittest.main()
