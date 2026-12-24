// The lines of a pasted .env. The box it is pasted into holds one line, so the browser turns line breaks into spaces: a new NAME= after a space starts a new line too.
export const envLines = (text: string): string[] => text.split(/\n|\s+(?=(?:export\s+)?[A-Z][A-Z0-9_]{2,}=)/).map((l) => l.trim()).filter((l) => l !== "" && l !== "export" && !l.startsWith("#"));
