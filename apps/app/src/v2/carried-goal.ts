// The goal typed during setup, carried across the page load to Home, where it lands in the message box, ready to send. Kept for this window only and used once.
// It lives in the app, not in a screen: a screen never touches the browser's storage.
interface Tab { getItem(k: string): string | null; setItem(k: string, v: string): void; removeItem(k: string): void }
const KEY = "vyre.v2.goal";
const tab = (): Tab | undefined => (globalThis as { sessionStorage?: Tab }).sessionStorage;

export const keepGoal = (goal: string): void => void (goal.trim() && tab()?.setItem(KEY, goal.trim()));
export const carriedGoal = (): string => tab()?.getItem(KEY) ?? "";
export const forgetGoal = (): void => void tab()?.removeItem(KEY);
