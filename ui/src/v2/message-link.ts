// The address of one message. Only the app knows the Space's own address (apps/app share/rows.ts), so it hands the maker in here: a link built from the page's
// origin is dead in the desktop app. "" where there is none to give.
type Make = (thread: string, message: string) => string;

let make: Make = () => "";
export const linkMessagesWith = (f: Make): void => void (make = f);
export const messageAddress: Make = (thread, message) => make(thread, message);

/** The same maker with no message gives the address of the whole chat. */
export const chatAddress = (thread: string): string => make(thread, "");
