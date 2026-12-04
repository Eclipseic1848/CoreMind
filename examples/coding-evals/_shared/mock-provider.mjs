import { createServer } from "node:http";

/** 为真实缺陷仓库提供确定性的 OpenAI-compatible 工具调用序列。 */
export function createCodingEvalMockServer(profile) {
  const steps = codingSteps(profile);
  let nextStep = 0;
  return createServer((request, response) => {
    if (request.method !== "POST" || !request.url?.includes("/chat/completions")) {
      response.statusCode = 404;
      response.end("not found");
      return;
    }
    let body = "";
    request.setEncoding("utf8");
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => {
      const { messages } = JSON.parse(body);
      const step = steps[nextStep++];
      if (!step) {
        const target = profile === "typescript" ? "src/discount.ts" : "src/pricing.py";
        sendText(
          response,
          `已检查 ${target} 的改动，执行了目标测试和回归测试。结果见测试回执与 Git diff。`,
        );
        return;
      }
      if (step.name === "edit") {
        const read = messages.findLast(
          (item) => item.role === "tool" && item.tool_call_id === `${profile}-call-2`,
        );
        const edit = pricingEdit(profile, read?.content);
        if (!edit) {
          sendText(response, "未找到可确认的定价函数返回式，未申请修改。");
          return;
        }
        step.args.edits = [edit];
      }
      sendTool(response, step.name, step.args, `${profile}-call-${nextStep}`);
    });
  });
}

// 只处理演示函数的双参数乘法。整段原文用于定位，避免编辑内容相同的辅助函数。
export function pricingEdit(profile, source) {
  if (typeof source !== "string") return;
  const ts = profile === "typescript";
  const declaration = ts
    ? /^export[ \t]+function[ \t]+finalPrice[ \t]*\(([^()\r\n]*)\)[ \t]*(?::[ \t]*number[ \t]*)?\{([^{}]*)^\}/gmu
    : /^def[ \t]+calculate_total[ \t]*\(([^()\r\n]*)\)[ \t]*(?:->[ \t]*float[ \t]*)?:[ \t]*\r?\n((?:[ \t]+[^\r\n]*(?:\r?\n|$))+)/gmu;
  const matches = [...source.matchAll(declaration)];
  if (matches.length !== 1) return;
  const [[oldText, args, body]] = matches;
  const parameters = args
    .split(",")
    .map((part) => /^([\w$]+)(?:\s*:\s*(?:number|float))?$/u.exec(part.trim())?.[1]);
  if (parameters.length !== 2 || !parameters.every(Boolean) || parameters[0] === parameters[1])
    return;
  const statement = body.trim().replace(/^"""[^\r\n]*?"""[ \t]*\r?\n\s*/u, "");
  const expression = /^return[ \t]+([\s\S]+?)\s*;?$/u.exec(statement)?.[1].trim();
  if (!expression) return;
  const product = expression.replace(/^\(([\s\S]*)\)$/u, "$1").trim();
  const operands = /^([\w$]+)\s*\*\s*([\w$]+)$/u.exec(product);
  if (
    !operands ||
    operands[1] === operands[2] ||
    !parameters.every((name) => operands.slice(1).includes(name))
  )
    return;
  const rate = parameters[1];
  const fixed = product.replace(/[\w$]+/gu, (name) =>
    name === rate ? `(1 ${ts ? "-" : "+"} ${name})` : name,
  );
  const start = oldText.lastIndexOf(product);
  return {
    oldText,
    newText: oldText.slice(0, start) + fixed + oldText.slice(start + product.length),
  };
}

function codingSteps(profile) {
  if (profile === "typescript") {
    return [
      { name: "bash", args: { command: "node --test tests/discount.test.ts", timeout: 30 } },
      { name: "read", args: { path: "src/discount.ts" } },
      { name: "edit", args: { path: "src/discount.ts" } },
      { name: "bash", args: { command: "node --test tests/discount.test.ts", timeout: 30 } },
      { name: "bash", args: { command: "node --test", timeout: 30 } },
      { name: "git_status", args: {} },
      { name: "git_diff", args: { path: "src/discount.ts" } },
    ];
  }
  if (profile === "python") {
    return [
      { name: "bash", args: { command: "python -m unittest tests.test_tax", timeout: 30 } },
      { name: "read", args: { path: "src/pricing.py" } },
      { name: "edit", args: { path: "src/pricing.py" } },
      { name: "bash", args: { command: "python -m unittest tests.test_tax", timeout: 30 } },
      {
        name: "bash",
        args: { command: "python -m unittest discover -s tests", timeout: 30 },
      },
      { name: "git_status", args: {} },
      { name: "git_diff", args: { path: "src/pricing.py" } },
    ];
  }
  throw new Error(`未知 Coding Eval profile：${profile}`);
}

function sendText(response, text) {
  begin(response);
  response.write(
    `data: ${JSON.stringify({
      id: "coding-eval-text",
      choices: [{ index: 0, delta: { role: "assistant", content: text }, finish_reason: null }],
    })}\n\n`,
  );
  response.write(
    `data: ${JSON.stringify({
      id: "coding-eval-text",
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    })}\n\n`,
  );
  response.end("data: [DONE]\n\n");
}

function sendTool(response, name, args, callId) {
  begin(response);
  response.write(
    `data: ${JSON.stringify({
      id: "coding-eval-tool",
      choices: [
        {
          index: 0,
          delta: {
            role: "assistant",
            tool_calls: [
              {
                index: 0,
                id: callId,
                type: "function",
                function: { name, arguments: JSON.stringify(args) },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    })}\n\n`,
  );
  response.write(
    `data: ${JSON.stringify({
      id: "coding-eval-tool",
      choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
    })}\n\n`,
  );
  response.end("data: [DONE]\n\n");
}

function begin(response) {
  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
}
