// What may travel in a report without the person having typed it: ids and codes, never a name, a file name or a sentence (ticket 739).
// The window uses it to build what is shown, and the server uses it again before anything is stored or sent.

const CODE = /^[a-z][a-z_]{0,30}(\.[a-z][a-z0-9_]{0,40}){0,3}$/;
const ID = /^([a-z]{2,8}_[A-Za-z0-9]*\d[A-Za-z0-9]*|[0-9a-f]{32})$/;
const VIEW = /^[a-z][a-z-]{0,20}$/; // the tab of a screen: "table"
const PLACE = /^[a-z][a-z0-9_-]{0,30}/;

export const codeOnly = (v: string, else_: string): string => (CODE.test(v) ? v : else_);

/** Where the person was: the screen, and the item only when it is an id. */
export function contextOnly(c: { place: string; itemId?: string; hash?: string }): { place: string; itemId?: string; hash?: string } {
  return {
    place: PLACE.exec(c.place)?.[0] ?? "app",
    ...(c.itemId !== undefined && ID.test(c.itemId) ? { itemId: c.itemId } : {}),
    ...(c.hash !== undefined && (ID.test(c.hash) || VIEW.test(c.hash)) ? { hash: c.hash } : {}),
  };
}
