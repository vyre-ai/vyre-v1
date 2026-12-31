// How one command line is run in a shell on one computer. Both the terminal module and the host's link to a person's computer take it.

/** Run one command line in a shell on this machine. `onData` gets what it prints (both streams) as it prints it; aborting `signal` stops it (Ctrl-C). */
export type ShellRun = (a: {
  command: string;
  cwd: string;
  env: Readonly<Record<string, string>>;
  /** Read no start-up file of the shell. */
  clean?: boolean;
  onData(text: string): void;
  signal: AbortSignal;
}) => Promise<{ exitCode: number | null }>;
