import type { createBashTool as upstream } from "@earendil-works/pi-coding-agent";
import type { createHostBashTool, createLinuxSandboxedBashTool } from "../src/index.js";

type Same<Left, Right> = [Left] extends [Right] ? ([Right] extends [Left] ? true : false) : false;
type Exact<Match extends true> = Match;
type Original = ReturnType<typeof upstream>;
export type HostBashContract = Exact<Same<ReturnType<typeof createHostBashTool>, Original>>;
export type LinuxBashContract = Exact<
  Same<ReturnType<typeof createLinuxSandboxedBashTool>, Original>
>;
type Arguments = Parameters<ReturnType<typeof createHostBashTool>["execute"]>[1];
export type BashArguments = Exact<Same<Arguments, { command: string; timeout?: number }>>;
export type MissingCommandRejected = Exact<{ timeout: number } extends Arguments ? false : true>;
export type WrongTimeoutRejected = Exact<
  { command: string; timeout: string } extends Arguments ? false : true
>;
