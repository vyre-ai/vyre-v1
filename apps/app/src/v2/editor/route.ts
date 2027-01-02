// Where an editor is: which group of things, which one, and whether it is a new one.
export interface AppsRoute {
  group: "sites" | "forms" | "templates" | "domains";
  id?: string;
  create?: boolean;
}
