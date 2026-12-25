// The marks a project can carry. A name, never a picture: each app draws them in its own hand, and one it does not know yet is drawn as the folder.
export const PROJECT_MARKS = [
  "folder", "globe", "phone", "mail", "chat", "calendar", "chart", "money", "cart", "people", "building", "scales", "book", "pen", "camera", "code", "wrench", "truck", "heart", "rocket", "star", "flag",
] as const;
export type ProjectMark = (typeof PROJECT_MARKS)[number];
