// 731: what the host gives the "Internet address" setting. The capabilities (handlers/internet.ts) keep the row and the Vault item; the host runs the door (lib/internet-door.ts),
// puts the boxes behind it and reads the row. Without a bound host the setting can be read but not changed.
import { INTERNET_ROW_SQL, type InternetPort } from "../../lib/internet-door.ts";
export type { InternetPort };
let bound: InternetPort | undefined;
export function bindInternetPort(p: InternetPort | undefined): void {
  bound = p;
}
export const internetPort = (): InternetPort | undefined => bound;

export interface InternetRow {
  scheme: "http" | "socks5";
  host: string;
  port: number;
  has_login: number;
  item_id: string;
  handle: string;
  value_sha: string;
}
export const internetRow = (db: { all(sql: string, ...a: unknown[]): unknown[] }): InternetRow | undefined =>
  db.all(INTERNET_ROW_SQL)[0] as InternetRow | undefined;
