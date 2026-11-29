"""三轮评测的本地确定性聊天模型，只接收用户问题和实际工具答复。"""

import json
import re
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread


def cite(row):
    return f"（{row['use']}：{row['file']}，版本 {row['version']}，第 {row['line']} 行）"


def compose(question, evidence, memories):
    def cells(row):
        return [value.strip() for value in row["text"].strip("|").split("|")]

    current = [row for row in evidence if row["use"] == "现行"]
    coded = [row for row in evidence if re.match(r"^\|\s*ST-\d+\s*\|", row["text"])]
    if "对比" in question:
        history = [row for row in coded if row["use"] == "历史"]
        if not history:
            raise ValueError("没有可用于版本比对的历史行")
        old_ids = {cells(row)[0] for row in history}
        added = [row for row in coded if row["use"] == "现行" and cells(row)[0] not in old_ids]
        return "\n".join([
            "# 新增物件", *(f"- {' | '.join(cells(row)[:2])}{cite(row)}" for row in added),
            "", "## 历史对照", *(f"- {' | '.join(cells(row)[:2])}{cite(row)}" for row in history),
        ]) + "\n"
    answers = []
    match = re.search(r"ST-\d+", question)
    if match:
        row = next((row for row in coded if row["use"] == "现行" and cells(row)[0] == match[0]), None)
        answers.append(("受理窗口", " | ".join(cells(row)[:3]) if row else "当前资料不足", row))
    for topic in ("普通咨询", "补交附件"):
        if topic in question:
            row = next((row for row in current if topic in row["text"]), None)
            answers.append((topic, row["text"] if row else "当前资料不足", row))
    table = any("表格" in memory["text"] for memory in memories)
    lines = ["| 项目 | 说明与出处 |", "| --- | --- |"] if table else []
    for label, answer, row in answers:
        text = answer + (cite(row) if row else "")
        lines.append(f"| {label} | {text} |" if table else f"- {label}：{text}")
    return "\n".join(lines) + "\n"


@contextmanager
def model_server():
    class Model(BaseHTTPRequestHandler):
        def log_message(self, *_):
            pass

        def do_POST(self):
            try:
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                messages = body["messages"]
                def text(message):
                    content = message["content"]
                    return content if isinstance(content, str) else "".join(item["text"] for item in content)

                users = [text(message) for message in messages if message["role"] == "user"]
                if len(users) != 1 or users[0] != self.server.prompt:
                    raise ValueError("新会话须只收到本轮原始输入")
                prompt = users[0]
                responses = [text(message) for message in messages if message["role"] == "tool"]
                step = len(responses)
                compare = "对比" in prompt
                calls = ([("load_skill", {"id": "compare-materials"})] if compare else []) + [
                    ("materials_evidence", {}), ("recall_preference", {}),
                ]
                if step < len(calls):
                    tool = calls[step]
                    output = ""
                else:
                    offset = int(compare)
                    if compare and "分别检索两版" not in responses[0]:
                        raise ValueError("版本对照 Skill 未成功加载")
                    output = compose(prompt, json.loads(responses[offset]), json.loads(responses[offset + 1]))
                    tool = ("write", {"path": "summary.md", "content": output}) if compare and step == len(calls) else None
                delta = {"content": output}
                if tool:
                    name, args = tool
                    if name not in {item["function"]["name"] for item in body["tools"]}:
                        raise ValueError(f"会话没有工具 {name}")
                    delta = {"tool_calls": [{"index": 0, "id": f"materials-{step}", "type": "function",
                             "function": {"name": name, "arguments": json.dumps(args, ensure_ascii=False)}}]}
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.end_headers()
                for part, end in [({"role": "assistant", **delta}, None), ({}, "tool_calls" if tool else "stop")]:
                    packet = {"id": f"answer-{step}", "choices": [{"index": 0, "delta": part, "finish_reason": end}]}
                    self.wfile.write(("data: " + json.dumps(packet, ensure_ascii=False) + "\n\n").encode("utf-8"))
                self.wfile.write(b"data: [DONE]\n\n")
            except Exception as exc:
                self.server.error = str(exc)
                self.send_error(500)

    with ThreadingHTTPServer(("127.0.0.1", 0), Model) as server:
        thread = Thread(target=server.serve_forever, daemon=True)
        thread.start()
        try:
            yield server
        finally:
            server.shutdown()
            thread.join()
