// Whether a chat is scrolled to its end, so whatever grows it after that keeps the end in view.
export const atEnd = (s: Pick<Element, "scrollHeight" | "scrollTop" | "clientHeight">): boolean => s.scrollHeight - s.scrollTop - s.clientHeight < 48;
