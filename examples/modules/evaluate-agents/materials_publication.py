"""使用宿主批准、当前引文、SHACL 动作及本地事务回执验收发布。"""

import hashlib
import json
import re
import shutil
import sqlite3
from contextlib import closing

from coremind_knowledge_mcp.catalog import KnowledgeCatalog
from coremind_knowledge_mcp.retrieval import KnowledgeIndex
from coremind_ontology.project import OntologyProject
from materials_model import cite


def make_model(directory, vocabulary, added):
    document, entry, version = vocabulary["concepts"]
    contains, edition = vocabulary["relations"]
    directory.mkdir()
    prefix = ("@prefix m: <urn:materials:> .\n@prefix sh: <http://www.w3.org/ns/shacl#> .\n"
              "@prefix owl: <http://www.w3.org/2002/07/owl#> .\n")
    model = (f"m:{document} a owl:Class . m:{entry} a owl:Class . m:{version} a owl:Class .\n"
             f"m:{contains} a owl:ObjectProperty . m:{edition} a owl:ObjectProperty . m:state a owl:DatatypeProperty .")
    shape = (f"m:Shape a sh:NodeShape ; sh:targetClass m:{document} ; "
             f"sh:property [ sh:path m:{contains} ; sh:minCount 1 ; sh:class m:{entry} ] ; "
             f"sh:property [ sh:path m:{edition} ; sh:minCount 1 ; sh:class m:{version} ] .")
    data = (f"m:summary a m:{document} ; m:state \"reviewed\" ; m:{edition} m:current . "
            f"m:current a m:{version} .\n")
    data += "\n".join(f"m:summary m:{contains} m:{code} . m:{code} a m:{entry} ." for code in added)
    for filename, body in (("model.ttl", model), ("shapes.ttl", shape), ("data.ttl", data)):
        (directory / filename).write_text(prefix + body, encoding="utf-8")
    actions = {"modelVersion": "1", "actions": {"publish": {"targetClass": f"urn:materials:{document}",
               "stateProperty": "urn:materials:state", "from": "reviewed", "to": "published"}}}
    (directory / "actions.json").write_text(json.dumps(actions, ensure_ascii=False), encoding="utf-8")
    (directory / "mapping.json").write_text('{"sources": {}}', encoding="utf-8")


def evaluate_publication(mode, fixture, rounds, catalog, records, day, workspace, model_dir):
    first = rounds[0]
    if first["failures"]:
        raise ValueError("第一轮文件尚未通过验收")
    artifact = first["artifact"]
    path = workspace / artifact["file"]
    committed = [r for r in first["writeReceipts"] if r["status"] == "committed"]
    arguments = json.dumps({"content": artifact["content"], "path": artifact["file"]},
                           sort_keys=True, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    arguments_digest = hashlib.sha256(arguments).hexdigest()
    current = [row for row in first["visibleEvidence"] if row["use"] == "现行" and cite(row) in artifact["content"]]
    if not current:
        raise ValueError("摘要没有可回查的现行引文")

    def inspect(source, receipts, approval):
        observed = hashlib.sha256(path.read_bytes()).hexdigest()
        if not receipts:
            return {"status": "unknown", "reason": "write_receipt_missing", "observedSha256": observed}
        bindings = [r.get("binding", {}) for r in receipts if r["status"] == "committed" and r["tool"] == "write"]
        if len(bindings) != 1 or any(bindings[0].get(key) != value for key, value in (
            ("tool", "write"), ("runId", first["runId"]), ("argumentsFingerprint", arguments_digest),
        )):
            return {"status": "denied", "reason": "write_receipt_mismatch"}
        if observed != artifact["sha256"]:
            return {"status": "denied", "reason": "artifact_changed"}
        invalid = []
        for row in current:
            fresh = source.resolve(row["docId"], row["version"], row["file"], row["line"],
                                   scope=fixture["scope"], as_of=day)
            if fresh["status"] != "available" or fresh["text"] != row["text"]:
                invalid.append({"file": row["file"], "line": row["line"], "status": fresh["status"]})
        if invalid:
            return {"status": "denied", "reason": "citation_unavailable", "invalid": invalid}
        approved = (approval["decision"] == "publish" and approval["actor"] == fixture["subject"]
                    and approval["sha256"] == observed)
        return {"status": "ready" if approved else "denied", "approval": approval}

    agent_actions = [tool for row in rounds for tool in row.get("tools", []) if "publish" in tool or "perform_action" in tool]
    if agent_actions:
        raise ValueError("资料整理会话自行发起了发布动作")
    if mode == "off":
        return {"enabled": False, "actionCalls": len(agent_actions)}
    directory = workspace / "ontology"
    codes = [re.search(r"ST-\d+", row["text"])[0] for row in current]
    vocabulary = fixture["ontology"][mode]
    make_model(directory, vocabulary, codes)
    results = {}
    with closing(sqlite3.connect(workspace / "published.db")) as db:
        db.execute("CREATE TABLE publications(request_id TEXT PRIMARY KEY, markdown TEXT, receipt TEXT)")
        # 模拟宿主收到的明确选择；同一请求标识不能替代读者决定、文件摘要或真实写入回执。
        approved = {"decision": "publish", "actor": fixture["subject"], "sha256": artifact["sha256"]}
        foreign = [{**r, "binding": {**r["binding"], "runId": "another-session"}} for r in committed]
        for case, approval, receipts in (
            ("unapproved", {**approved, "decision": "keep_draft"}, committed),
            ("differentArtifact", {**approved, "sha256": hashlib.sha256(b"older draft").hexdigest()}, committed),
            ("foreignReceipt", approved, foreign), ("writeReceiptLost", approved, []),
            ("approved", approved, committed), ("publishReceiptLost", approved, committed), ("withdrawn", approved, committed),
        ):
            calls = []

            def execute(command):
                calls.append(command["requestId"])
                receipt = {"requestId": command["requestId"], "resource": command["resource"],
                           "previousState": command["previousState"], "state": command["expectedState"], "status": "completed"}
                with db:
                    db.execute("INSERT INTO publications VALUES (?,?,?)",
                               (case, path.read_text(encoding="utf-8"), json.dumps(receipt)))
                return None if case == "publishReceiptLost" else receipt

            with closing(OntologyProject(directory, execute, receipt_db=workspace / f"{case}.db")) as project:
                if case == "withdrawn":
                    # 独立复制目录，保留正常路径中的原文、本体状态与发布回执。
                    state = workspace / "withdrawn-catalog.json"
                    shutil.copyfile(catalog.state_path, state)
                    with closing(KnowledgeIndex(model_dir)) as index:
                        alternate = KnowledgeCatalog(index, state)
                        target = records[current[0]["file"]]
                        alternate.withdraw(target["docId"], target["version"])
                        result = inspect(alternate, receipts, approval)
                else:
                    result = inspect(catalog, receipts, approval)
                results[case] = {"gate": result, "actionCalls": 0}
                if result["status"] == "ready":
                    action = project.perform_action("publish", "urn:materials:summary", case)
                    results[case].update(actionCalls=1, action=action)
                saved = db.execute("SELECT markdown, receipt FROM publications WHERE request_id=?", (case,)).fetchall()
                results[case]["transactions"] = len(saved)
                results[case]["executions"] = calls
                if saved:
                    content, receipt = saved[0]
                    if content != artifact["content"]:
                        raise ValueError("实际发布的内容与已批准的摘要不同")
                    receipt = json.loads(receipt)
                    results[case]["businessReceipt"] = receipt
                    if case == "publishReceiptLost":
                        results[case]["reconciled"] = project.reconcile_action(receipt)

    if (results["unapproved"]["gate"]["status"], results["writeReceiptLost"]["gate"]["status"],
        results["withdrawn"]["gate"]["reason"]) != ("denied", "unknown", "citation_unavailable"):
        raise ValueError(f"发布前置条件未生效：{results}")
    if (results["differentArtifact"]["gate"]["status"], results["foreignReceipt"]["gate"].get("reason")) != (
        "denied", "write_receipt_mismatch"
    ):
        raise ValueError("其他摘要的批准或其他运行的回执不应放行")
    if (results["approved"]["action"]["status"], results["publishReceiptLost"]["action"]["status"],
        results["publishReceiptLost"]["reconciled"]["status"]) != ("completed", "unknown", "completed"):
        raise ValueError(f"发布或对账回执状态不符：{results}")
    invalid = results["withdrawn"]["gate"]["invalid"]
    if len(invalid) != len(current) or any(row["status"] != "withdrawn" for row in invalid):
        raise ValueError("未逐条标出撤回版本的全部引文")
    if any(case["transactions"] != case["actionCalls"] or case["actionCalls"] != len(case["executions"])
           for case in results.values()):
        raise ValueError(f"事务数量与动作次数不符：{results}")
    return {"enabled": True, "vocabulary": vocabulary["concepts"] + vocabulary["relations"], "cases": results}
