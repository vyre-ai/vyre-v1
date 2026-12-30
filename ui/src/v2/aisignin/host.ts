// What a page hands the one sign-in (signin.ts): where to draw, how to call the server, and what it is for.
type Call = (cap: string, input: unknown) => Promise<unknown>;

export interface SignInHost {
  /** Where the providers stand, and where the steps are drawn. */
  row: HTMLElement;
  body: HTMLElement;
  call: Call;
  signal: AbortSignal;
  /** Run `fn` after `ms`; not run once the host is gone. */
  after(ms: number, fn: () => void): void;
  /** Where Vyre runs: "your server", "this Mac". */
  home: string;
  /** The account is for everyone in the company: a Claude plan is for one person, so it takes a key, and a key goes to the company. */
  company(): boolean;
  /** Said under a key that will be for everyone, where the host does not ask who it is for. */
  shared?: string;
  /** The line shown before a provider is picked. */
  line(found: boolean): string;
  /** The host's own buttons, as fixed or escaped HTML, under the line and under the steps. */
  foot(picked: boolean): string;
  /** An account is saved. */
  done(): void;
}
