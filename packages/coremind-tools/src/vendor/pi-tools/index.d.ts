import type {
  AgentTool,
  AgentToolResult,
  AgentToolUpdateCallback,
} from "@earendil-works/pi-agent-core";
import type { Static, Type } from "pi-typebox";

/** 工具层使用的工厂接口。实现、参数 Schema 和返回内容由锁定版本的 Pi 提供。 */
type FileToolFactory = (cwd: string) => AgentTool<any>;
export declare const createEditTool: FileToolFactory;
export declare const createFindTool: FileToolFactory;
export declare const createGrepTool: FileToolFactory;
export declare const createLsTool: FileToolFactory;
export declare const createReadTool: FileToolFactory;
export declare const createWriteTool: FileToolFactory;

export interface BashOperations {
  exec(
    command: string,
    cwd: string,
    options: {
      onData: (data: Buffer) => void;
      signal?: AbortSignal;
      timeout?: number;
      env?: NodeJS.ProcessEnv;
    },
  ): Promise<{ exitCode: number | null }>;
}

/** 对应上游 TypeBoxAgentTool<typeof bashSchema>，保留公开的参数与 prepareArguments 形状。 */
type BashSchema = Type.TObject<{ command: Type.TString; timeout: Type.TOptional<Type.TNumber> }>;
export type BashTool = Omit<AgentTool<BashSchema>, "prepareArguments" | "execute"> & {
  prepareArguments?: (args: unknown) => Static<BashSchema>;
  execute: (
    toolCallId: string,
    params: Static<BashSchema>,
    signal?: AbortSignal,
    onUpdate?: AgentToolUpdateCallback,
  ) => Promise<AgentToolResult<any>>;
};

export declare function createBashTool(
  cwd: string,
  options: { operations: BashOperations; exposeSessionEnvironment: false },
): BashTool;
