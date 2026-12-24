// The service's own log: one line to the standard output or error. The service is a separate small program, so it has no host log module;
// this is its one place that writes, and nothing but a line a person may read goes through it (never a body, a code or a key).
export const out = (line: string): void => void process.stdout.write(`${line}\n`);
export const err = (line: string): void => void process.stderr.write(`${line}\n`);
