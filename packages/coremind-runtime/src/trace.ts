import { randomUUID } from "node:crypto";
import { fingerprintEffectReceiptValue } from "./effect-receipt-binding.js";
import type { CoreMindEvent } from "./events.js";
import { isSecretKey, redactSensitiveText, redactUrl } from "./redaction.js";

export { redactSensitiveText } from "./redaction.js";

/** 可持久化、可跨 SDK 对齐的一条运行轨迹。 */
export interface CoreMindTraceEvent {
  eventId: string;
  runId: string;
  sequence: number;
  timestamp: string;
  event: CoreMindEvent;
}

const STREAM_CHUNK_CHARS = 16_384;
const MAX_PENDING_CHARS = 65_536;

export class TraceRecorder {
  private sequence: number;
  // null 表示本轮尚未闭合的超长片段已遮蔽，之后只等待轮次结束。
  private readonly pendingText = new Map<
    string,
    Extract<CoreMindEvent, { type: "text_delta" }> | null
  >();
  readonly entries: CoreMindTraceEvent[];

  constructor(
    readonly runId: string,
    private readonly forward?: (entry: CoreMindTraceEvent) => void,
    initialEntries: CoreMindTraceEvent[] = [],
  ) {
    this.entries = [...initialEntries];
    this.sequence = initialEntries.reduce((highest, entry) => Math.max(highest, entry.sequence), 0);
  }

  record(event: CoreMindEvent, eventId?: string): CoreMindTraceEvent {
    const scope = `${"agent" in event ? (event.agent ?? "") : ""}\0${"stepId" in event ? (event.stepId ?? "") : ""}`;
    if (event.type === "text_delta") {
      const previous = this.pendingText.get(scope);
      if (previous === null) return this.append({ ...event, delta: "" });
      let pending = previous?.delta ?? "";
      const safe: string[] = [];
      for (let offset = 0; offset < event.delta.length; offset += STREAM_CHUNK_CHARS) {
        const text = pending + event.delta.slice(offset, offset + STREAM_CHUNK_CHARS);
        const split = splitTraceText(text);
        safe.push(split.safe);
        pending = split.pending;
        if (pending.length > MAX_PENDING_CHARS) {
          this.pendingText.set(scope, null);
          safe.push("<超长未闭合文本已隐藏>");
          return this.append({ ...event, delta: safe.join("") });
        }
      }
      this.pendingText.set(scope, { ...event, delta: pending });
      return this.append({ ...event, delta: safe.join("") });
    }
    if (event.type === "turn_end" || event.type === "agent_end" || event.type === "step_output") {
      const pending = this.pendingText.get(scope);
      this.pendingText.delete(scope);
      if (pending?.delta) this.append({ ...pending, delta: redactSensitiveText(pending.delta) });
    }
    return this.append(event, eventId);
  }

  private append(event: CoreMindEvent, eventId: string = randomUUID()): CoreMindTraceEvent {
    const entry: CoreMindTraceEvent = {
      eventId,
      runId: this.runId,
      sequence: ++this.sequence,
      timestamp: new Date().toISOString(),
      event: sanitizeTraceEvent(event),
    };
    this.entries.push(entry);
    this.forward?.(entry);
    return entry;
  }
}

/** 参数正文仅保留摘要；恢复所需事件正文保留结构并移除凭据。 */
export function sanitizeTraceEvent(event: CoreMindEvent): CoreMindEvent {
  if (event.type === "tool_call") {
    return {
      ...event,
      args: redactSensitiveValue(event.args),
      argumentsFingerprint: fingerprintEffectReceiptValue(event.args),
    };
  }
  if (event.type === "approval_required") {
    return {
      ...event,
      args: redactSensitiveValue(event.args),
      argumentsFingerprint: fingerprintEffectReceiptValue(event.args),
      effect: {
        ...event.effect,
        urls: event.effect.urls.map(redactUrl),
      },
    };
  }
  return redactSensitiveValue(event, { redactBodies: false }) as CoreMindEvent;
}

/** 为 Trace 或无凭据能力的扩展创建递归脱敏副本。 */
export function redactSensitiveValue(
  value: unknown,
  options: { redactBodies?: boolean } = {},
  key = "",
  seen = new WeakSet<object>(),
): unknown {
  if (
    isSecretKey(key) &&
    key !== "authorizationState" &&
    key !== "credentialIsolation" &&
    (options.redactBodies !== false || typeof value === "string")
  )
    return "<已隐藏>";
  if (typeof value === "string") {
    if (options.redactBodies !== false && isBodyKey(key)) {
      return `<${key || "正文"} 已隐藏：${value.length} 字符>`;
    }
    if (isCommandKey(key)) return redactSensitiveText(value);
    if (/^(?:urls?|url|uri|endpoint|base[_-]?url)$/iu.test(key)) {
      return redactUrl(value);
    }
    return redactSensitiveText(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactSensitiveValue(item, options, key, seen));
  }
  if (value !== null && typeof value === "object") {
    if (seen.has(value)) return "<循环引用已省略>";
    seen.add(value);
    const redacted = Object.fromEntries(
      Object.entries(value).map(([childKey, item]) => [
        childKey,
        redactSensitiveValue(item, options, childKey, seen),
      ]),
    );
    seen.delete(value);
    return redacted;
  }
  return value;
}

function isBodyKey(key: string): boolean {
  return /^(?:body|content|patch|text)$/iu.test(key);
}

function isCommandKey(key: string): boolean {
  return /^(?:command|script|sql)$/iu.test(key);
}

function splitTraceText(text: string): { safe: string; pending: string } {
  // 整个待判片段都是汉字和中文标点时，不含凭据、引号、URL 或认证头起始符。
  if (/^[\p{Script=Han}，。！？、；：]+$/u.test(text)) return { safe: text, pending: "" };
  const boundaries = textBoundaries(text);
  if (
    boundaries.length === 0 ||
    /-----BEGIN [\s\S]*$/u.test(text) ||
    /\b(?:Cookie|Set-Cookie|Authorization|Proxy-Authorization)\s*:[^\r\n]*$/iu.test(text)
  )
    return { safe: "", pending: text };
  const end = boundaries.at(-1)!;
  const complete = redactSensitiveText(text.slice(0, end));
  const safeBoundaries = textBoundaries(complete);
  // 仅在引号外截断，并保留凭据标签上下文及未完成值。
  const split = safeBoundaries.length > 3 ? safeBoundaries[safeBoundaries.length - 4]! : 0;
  return { safe: complete.slice(0, split), pending: complete.slice(split) + text.slice(end) };
}

/** 反斜杠转义与引号内空白不能成为可外传的切分点。 */
function textBoundaries(value: string): number[] {
  const boundaries: number[] = [];
  let quote: string | undefined;
  let escaped = false;
  for (let index = 0; index < value.length; index++) {
    const char = value[index]!;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (quote) {
      if (char === "\\") escaped = true;
      else if (char === quote) quote = undefined;
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (/\s/u.test(char) && (index === value.length - 1 || !/\s/u.test(value[index + 1]!))) {
      boundaries.push(index + 1);
    }
  }
  return boundaries;
}
