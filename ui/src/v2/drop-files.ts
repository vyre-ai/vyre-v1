// Files pasted or dropped onto a chat, handed to the same place the plus button fills. Pasted words stay words.

/** `add` answers false when this place takes no files; it says so itself. */
export function filesIn(root: HTMLElement, add: (files: File[]) => boolean): () => void {
  const hasFiles = (e: DragEvent): boolean => !!e.dataTransfer && Array.from(e.dataTransfer.types).includes("Files");
  const paste = (e: Event): void => {
    const c = (e as ClipboardEvent).clipboardData;
    const files = Array.from(c?.files ?? []);
    if (!c || !files.length || e.defaultPrevented) return;
    // a copied file brings its own name as text; any other text means the person is pasting words
    const names = new Set(files.map((f) => f.name));
    if (c.getData("text/plain").split(/\r?\n/).some((line) => line.trim() && !names.has(line.trim()))) return;
    e.preventDefault();
    add(files);
  };
  const over = (e: Event): void => {
    if (hasFiles(e as DragEvent)) e.preventDefault();
  };
  const drop = (e: Event): void => {
    if (e.defaultPrevented || !hasFiles(e as DragEvent)) return;
    e.preventDefault();
    const files = Array.from((e as DragEvent).dataTransfer?.files ?? []);
    if (files.length) add(files);
  };
  root.addEventListener("paste", paste);
  root.addEventListener("dragover", over);
  root.addEventListener("drop", drop);
  return () => {
    root.removeEventListener("paste", paste);
    root.removeEventListener("dragover", over);
    root.removeEventListener("drop", drop);
  };
}
