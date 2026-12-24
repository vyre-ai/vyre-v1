// The database drive's capabilities by name.
import type { Ctx } from "../../../packages/contracts/src/ctx.ts";
import { databaseAdd, databaseChange, databaseList, databaseRemove, databaseRows, databaseTables } from "./database.ts";

export const databaseHandlers = {
  "mounts.database_add": (ctx: Ctx, input: unknown) => databaseAdd(ctx, input),
  "mounts.database_list": (ctx: Ctx) => databaseList(ctx),
  "mounts.database_tables": (ctx: Ctx, input: unknown) => databaseTables(ctx, input),
  "mounts.database_rows": (ctx: Ctx, input: unknown) => databaseRows(ctx, input),
  "mounts.database_change": (ctx: Ctx, input: unknown) => databaseChange(ctx, input),
  "mounts.database_remove": (ctx: Ctx, input: unknown) => databaseRemove(ctx, input),
};
