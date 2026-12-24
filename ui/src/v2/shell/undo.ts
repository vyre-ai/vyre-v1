// A catch-up item is "<digest id>:<index>"; home.undo_item takes the two apart.
export function undoOf(id: string): { digestId: string; index: number } {
  const at = id.lastIndexOf(":");
  return { digestId: id.slice(0, at), index: Number(id.slice(at + 1)) };
}
