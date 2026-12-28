// A page tells its window what is open inside it, so the path in the window's top line can say it. Said only when it changes.
export function waySayer(send: (a: { type: "crumbs"; steps: Array<{ id: string; name: string }> }) => void): (steps: ReadonlyArray<{ id: string; name: string }>) => void {
  // the first word is always said, so a page drawn afresh takes away what its window still showed
  let last = "";
  return (steps) => {
    const next = steps.map((s) => ({ id: s.id, name: s.name }));
    if (JSON.stringify(next) === last) return;
    last = JSON.stringify(next);
    send({ type: "crumbs", steps: next });
  };
}
