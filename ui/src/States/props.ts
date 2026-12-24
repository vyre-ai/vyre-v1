// Frozen props for the empty, offline and error states (spec 3.0).
// Empty and offline: one line and one primary action.
// Error: what, why, next, trace id, plus Retry, Copy trace id, and Report a problem.

export const STATE_ICONS = [
  "inbox",
  "search",
  "files",
  "doc",
  "records",
  "chat",
  "offline",
  "error",
  "done",
  "trash",
  "lock",
  "apps",
  "bolt",
] as const;

export type StateIcon = (typeof STATE_ICONS)[number];

export interface StateAction {
  label: string;
  onPress: () => void;
  /** Overrides the default "state-action" id, for a page whose tests already name its one button. */
  testID?: string;
}

export interface EmptyProps {
  kind: "empty";
  title: string;
  icon?: StateIcon;
  action?: StateAction;
}

export interface OfflineProps {
  kind: "offline";
  title: string;
  icon?: StateIcon;
  action?: StateAction;
}

export interface ErrorProps {
  kind: "error";
  message: string;
  code?: string;
  cause?: string;
  next?: string;
  retryable?: boolean;
  /** The words on the retry button, where "Retry" is not what the screen says. */
  retryLabel?: string;
  traceId?: string;
  onRetry?: () => void;
  /** The way out of a state that cannot be retried (a refusal): one button under the words. */
  action?: StateAction;
  /** A second way out beside Retry or the action: where a person goes when trying again is not what they want (for a Space that will not open, Your Spaces). */
  second?: StateAction;
}

export type StateProps = EmptyProps | OfflineProps | ErrorProps;

export function stateLabel(props: StateProps): string {
  return props.kind === "error" ? props.message : props.title;
}
