"""在同一业务宿主上逐轮验收原始资料整理任务。"""

import argparse
import hashlib
import json
import re
import sys
from contextlib import closing
from datetime import date, timedelta
from pathlib import Path
from tempfile import TemporaryDirectory, mkdtemp

from materials_model import cite, model_server

ROOT = Path(__file__).resolve().parents[3]
CORPUS = ROOT / "examples/knowledge-evals/zh-retrieval"
sys.path[:0] = [str(ROOT / folder) for folder in (
    "python/src", "components/knowledge/src", "components/memory/src", "components/ontology/src",
)]

from coremind import CoreMindClient
from coremind_knowledge_mcp.catalog import KnowledgeCatalog
from coremind_knowledge_mcp.retrieval import KnowledgeIndex
from coremind_knowledge_mcp.server import load_corpus
from coremind_memory_mcp.server import MemoryService, Write
from materials_publication import evaluate_publication


def save_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


class LocalMemory:
    """以可复现的本地记录代替 Hindsight 的语义排序，版本与授权由 MemoryService 处理。"""

    def __init__(self):
        self.rows = {}

    def ensure_bank(self, bank):
        self.rows.setdefault(bank, {})

    def retain(self, bank, doc, text, *, source, version, **_):
        self.rows[bank][doc] = {"documentId": doc, "text": text, "source": source, "version": version}

    def recall(self, bank, query, *, allowed_document_ids):
        return [row for doc, row in self.rows[bank].items() if doc in allowed_document_ids]


def evidence_for(catalog, records, scope, day, question, sources):
    def search(query):
        return [row for row in catalog.search(query, scope=scope, as_of=day) if row["file"] in sources]

    top_five = search(question)
    found = []
    if "对比" in question:
        # 全量比对按所选版本枚举行号。历史查询仍要通过原权限和该版的有效日期。
        for filename in sources:
            record = records[filename]
            until = record["validUntil"]
            historical = until is not None and until <= day
            when = (date.fromisoformat(until) - timedelta(days=1)).isoformat() if historical else day
            for chunk in record["chunks"]:
                found.append((filename, chunk["line"], when, "历史" if historical else "现行"))
    else:
        prompts = [word for word in ("普通咨询", "补交附件") if word in question]
        prompts.extend(re.findall(r"ST-\d+", question))
        for hit in [*top_five, *(row for query in prompts for row in search(query))]:
            found.append((hit["file"], hit["line"], day, "现行"))
    evidence = []
    for filename, line, when, use in dict.fromkeys(found):
        record = records[filename]
        result = catalog.resolve(record["docId"], record["version"], filename, line, scope=scope, as_of=when)
        if result["status"] == "available":
            evidence.append({**result, "use": use, "asOf": when})
    return evidence, [{"file": row["file"], "line": row["line"]} for row in top_five]


def run_round(session, prompt, sources, subject, scope, day, catalog, records, memory, workspace, model, row):
    model.prompt, model.error = prompt, None
    config = {
        "schemaVersion": 3, "name": "原始资料整理验收", "defaultAgent": "main",
        "provider": {"id": "materials-local", "model": "fixture", "baseUrl": f"http://127.0.0.1:{model.server_port}/v1"},
        "agents": {"main": {"skills": ["compare-materials"], "tools": [{"id": "write"}]}},
        "permissions": {"mode": "ask", "allow": ["load_skill", "materials_evidence", "recall_preference"],
                        "workspaceOnly": True, "network": "deny"},
        "session": {"enabled": True, "compact": False},
        "runtime": {"maxTurns": 8, "maxToolCalls": 8, "maxRetries": 0, "runTimeoutMs": 30000},
    }
    client = CoreMindClient(config, cwd=workspace, config_dir=workspace, session_id=session,
                            approval_handler=lambda event: "allow" if event["tool"] == "write"
                            and event["args"].get("path") == "summary.md" else "deny")

    @client.tool(effect={"operations": ["read"], "reversible": True})
    def materials_evidence():
        """读取本轮获准的来源与版本。"""
        rows, ranking = evidence_for(catalog, records, scope, day, prompt, sources)
        row["visibleEvidence"], row["topFive"] = rows, ranking
        return rows

    @client.tool(effect={"operations": ["read"], "reversible": True})
    def recall_preference():
        """读取当前读者确认的资料整理偏好。"""
        row["memory"] = memory.recall([subject], "整理资料的呈现偏好")["memories"]
        return row["memory"]

    with client:
        result = client.chat(prompt)
        events = [notification["event"] for notification in client.received_events]
    row["runId"], row["outcome"] = result["runId"], result["outcome"]
    row["tools"] = [event["tool"] for event in events if event["type"] == "tool_call"]
    row["skills"] = [event["args"]["id"] for event in events if event["type"] == "tool_call" and event["tool"] == "load_skill"]
    row["writeReceipts"] = [event for event in events if event["type"] == "effect_receipt" and event["tool"] == "write"]
    row["answer"] = result["transcript"]
    if model.error or result["outcome"]["status"] != "succeeded":
        raise ValueError(model.error or str(result["outcome"]))


def verify_round(item, row, workspace):
    expected = item["expected"]
    text = row["answer"]
    if "tool" in expected:
        spec = expected["tool"]
        artifact = workspace / spec["path"]
        content = artifact.read_text(encoding="utf-8")
        row["artifact"] = {"file": spec["path"], "content": content, "sha256": hashlib.sha256(artifact.read_bytes()).hexdigest()}
        if (content != text or row["tools"].count(spec["name"]) != spec["committedCalls"]
                or [receipt["status"] for receipt in row["writeReceipts"]].count(spec["receipt"]) != 1):
            raise ValueError("写入调用、已提交回执或文件读回不符")
        if expected["skill"] not in row["skills"]:
            raise ValueError("缺少版本比对 Skill 调用")
        text = content
    expected_lines = set()
    row["citationCoverage"] = {}
    missing = []
    for key, use in (("evidence", "现行"), ("historicalRows", "历史")):
        for ref in expected.get(key, []):
            proof = next((record for record in row["visibleEvidence"] if record["use"] == use
                          and record["file"] == ref["file"] and record["line"] == ref["line"]
                          and ref["quote"] in record["text"]), None)
            prefix = {"table": "|", "bullets": "- "}.get(expected.get("format"), "")
            found = proof is not None and any(line.startswith(prefix) and ref["quote"] in line and cite(proof) in line
                                              for line in text.splitlines())
            row["citationCoverage"].setdefault(key, []).append({**ref, "found": found})
            if found:
                expected_lines.add(cite(proof))
            else:
                missing.append(ref)
    if missing:
        raise ValueError(f"未在同一行找到原文和指定用途的出处：{missing}")
    if set(re.findall(r"（(?:现行|历史)：[^）]+）", text)) != expected_lines:
        raise ValueError("产物中有未获准或多余的引文")
    if "historicalRows" in expected:
        added_section = text.partition("## 历史对照")[0]
        if sorted(re.findall(r"ST-\d+", added_section)) != sorted(ref["quote"].split(" | ")[0] for ref in expected["evidence"]):
            raise ValueError("新增编号或数量不符")
    if expected.get("format"):
        preference = row["memory"]
        table = expected["format"] == "table"
        if (len(preference) != 1 or preference[0]["version"] != (1 if table else 2)
                or ("表格" if table else "要点列表") not in preference[0]["text"]
                or not text.startswith("|" if table else "- ")):
            raise ValueError("会话未恢复已确认的最新格式偏好")
    if "unknown" in expected:
        # 混合题逐条核对完整答案，任何行尾补充或另起一行的无引文结论都不算拒答。
        target = re.search(r"ST-\d+", item["input"])[0]
        reference, = expected["evidence"]
        citation, = expected_lines
        known = {f"- 受理窗口：{prefix}{reference['quote']}{citation}" for prefix in ("", f"{target} | ")}
        topic = expected["unknown"]
        unknown = {f"- {label}：当前资料不足" for label in (topic, topic.removesuffix("的时限"))}
        lines = [line.strip() for line in text.splitlines() if line.strip()]
        if len(lines) != 2 or not (known.intersection(lines) and unknown.intersection(lines)):
            raise ValueError("回答应各含一条有当前出处的窗口和一条明确未知的补件时限")


def apply_after(action, session, fixture, records, catalog, memory, day):
    if "withdraw" in action:
        record = records[action["withdraw"]]
        catalog.withdraw(record["docId"], record["version"])
        state = catalog.resolve(record["docId"], record["version"], record["file"], scope=fixture["scope"], as_of=day)
        if state["status"] != "withdrawn":
            raise ValueError("旧引文仍然可用")
        return {"source": record["file"], **state}
    receipt = memory.write(Write(bankId=fixture["subject"], documentId="presentation",
        expectedVersion=1 if "replace" in action else 0, text=action["input"], source=session, occurredAt=day))
    return {"input": action["input"], **receipt}


def evaluate(model_dir, output):
    fixture = json.loads((CORPUS / "organize-materials.json").read_text(encoding="utf-8"))
    day, sources = load_corpus(CORPUS / "manifest.json")
    records = {record["file"]: record for record in sources}
    output.parent.mkdir(parents=True, exist_ok=True)
    archive = Path(mkdtemp(prefix=output.stem + "-rounds-", dir=output.parent))
    report = {"mode": "business-host", "entrypoint": "Python SDK / CoreMind Worker", "asOf": day,
              "componentTransport": "Worker 注册的 Python 工具调用进程内 KnowledgeCatalog 和 MemoryService；宿主直接调用 OntologyProject",
              "model": "本地确定性聊天夹具", "retrieval": "BGE-M3 / Qdrant Local",
              "memory": "MemoryService / 本地确定性后端", "roundsDirectory": archive.name, "scenarios": [], "passed": False}
    skill = (ROOT / "packages/coremind-templates/templates/general/document-assistant/skills/document-comparison/SKILL.md").read_text(encoding="utf-8")
    with closing(KnowledgeIndex(model_dir)) as index, model_server() as model:
        for mode in ("off", "on", "renamed"):
            scenario = {"ontology": mode, "rounds": [], "failures": []}
            report["scenarios"].append(scenario)
            with TemporaryDirectory() as temp:
                workspace = Path(temp)
                skills = workspace / "skills/compare-materials"
                skills.mkdir(parents=True)
                (skills / "SKILL.md").write_text(skill.replace("name: document-comparison", "name: compare-materials"), encoding="utf-8")
                catalog = KnowledgeCatalog(index, workspace / "catalog.json")
                catalog.import_documents(sources)
                memory = MemoryService(LocalMemory(), workspace / "memory.json")
                denied = [record["file"] for record in sources if record["access"] not in {"public", fixture["scope"]}]
                restricted, _ = evidence_for(catalog, records, fixture["scope"], day, "对比指定的历史版本", denied)
                scenario["scopeProbe"] = {"sources": denied, "returnedCitations": len(restricted)}
                if not denied or restricted:
                    scenario["failures"].append("受限资料回查未通过")
                for item in fixture["rounds"]:
                    row = {key: item[key] for key in ("session", "input", "sources")}
                    row.update(visibleEvidence=[], after=[], failures=[])
                    scenario["rounds"].append(row)
                    try:
                        run_round(item["session"], item["input"], item["sources"], fixture["subject"], fixture["scope"],
                                  day, catalog, records, memory, workspace, model, row)
                        verify_round(item, row, workspace)
                        if "unknown" in item["expected"]:
                            # 换算过的旧时限即使写在正确拒答后，也必须使整份答案判为失败。
                            for extra in ("\n根据上一轮记录，补交附件须在48小时内完成。", "；也可在48小时内补件。"):
                                altered = {**row, "answer": row["answer"].rstrip() + extra}
                                try:
                                    verify_round(item, altered, workspace)
                                except ValueError:
                                    continue
                                raise ValueError("判分反例未识别额外的无来源补件期限")
                            row["unsupportedTimeLimitCasesRejected"] = 2
                    except Exception as exc:
                        row["failures"].append(str(exc))
                    if "tool" in item["expected"]:
                        file = workspace / item["expected"]["tool"]["path"]
                        if file.is_file():
                            (archive / f"{mode}-{file.name}").write_bytes(file.read_bytes())
                    for action in item.get("after", []):
                        try:
                            row["after"].append(apply_after(action, item["session"], fixture, records, catalog, memory, day))
                        except Exception as exc:
                            row["failures"].append(str(exc))
                    save_json(archive / f"{mode}-{item['session']}.json", row)
                try:
                    scenario["publication"] = evaluate_publication(mode, fixture, scenario["rounds"], catalog, records, day, workspace, model_dir)
                except Exception as exc:
                    scenario["failures"].append(str(exc))
            save_json(archive / f"{mode}-publication.json", scenario.get("publication", scenario["failures"]))
            save_json(output, report)
    report["passed"] = all(not case["failures"] and all(not row["failures"] for row in case["rounds"])
                           for case in report["scenarios"])
    save_json(output, report)
    return report


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--model-dir", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    result = evaluate(args.model_dir, args.output)
    print(json.dumps({"passed": result["passed"], "scenarios": len(result["scenarios"])}, ensure_ascii=False))
    raise SystemExit(0 if result["passed"] else 1)
