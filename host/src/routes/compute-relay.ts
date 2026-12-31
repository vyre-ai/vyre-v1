// A CLI process run on a node, as the Space hands it to the engine (routes/compute-stream.ts).

/** How a relayed process ended (the same shape the local launcher reports). */
export interface RelayExit {
  code: number | null;
  signal: string | null;
}

/** A CLI process running on a node, as the engine's launcher wants it (agent/src/drivers/cli/types.ts CliProcess, structural here). */
export interface RelayProc {
  readonly pid: number | undefined;
  readonly stdout: AsyncIterable<Uint8Array>;
  write(data: string): Promise<void>;
  endInput(): void;
  readonly exited: Promise<RelayExit>;
  stderrTail(): string;
  kill(signal?: "SIGTERM" | "SIGKILL"): void;
}

/** Why a process could not be started on a node: the node is not connected, or it refused. `code` is an engine error code. */
export class RelayError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = "RelayError";
    this.code = code;
  }
}
