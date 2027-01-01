// Whether anyone but this person is in the Space. Where someone is, words they wrote can reach this person's agent by more ways than a list keeps up with (a project's instructions, a shared skill, a notes file in
// a folder), so a command on the person's computer waits for their click. Anything unread counts as somebody being there.
let read: ((person: string) => boolean) | null = null;
export const bindOthers = (f: ((person: string) => boolean) | null): void => void (read = f);
export function othersHere(person: string): boolean {
  try {
    return read ? read(person) : true;
  } catch {
    return true;
  }
}
