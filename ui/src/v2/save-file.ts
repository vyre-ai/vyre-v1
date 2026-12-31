// Hand a person a file to keep. It is always saved, never opened as a page.
export type Save = (name: string, blob: Blob) => void;

export function saveFile(parent: Element, name: string, blob: Blob, later: (ms: number, fn: () => void) => unknown): void {
  const url = URL.createObjectURL(blob);
  const a = parent.ownerDocument.createElement("a");
  a.href = url;
  a.download = name;
  parent.appendChild(a);
  a.click();
  a.remove();
  later(1000, () => URL.revokeObjectURL(url));
}
