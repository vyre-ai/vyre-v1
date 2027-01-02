// What settings.whoami lets a person press: the server names the permissions; where it names none, an owner or admin may.
import { holdsRole } from "./holds-role.ts";

export interface Me { principal?: { id: string }; roles?: string[]; permissions?: string[] }

export const may = (me: Me | null | undefined, key: string): boolean =>
  me?.permissions ? me.permissions.includes(key) : holdsRole(me?.roles, "owner", "admin");
