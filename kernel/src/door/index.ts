// The door (DESIGN-kernel 0.2): the one path for every effect on the store or the world. The pipeline itself is still host/src/invoke.ts; the pieces that need nothing from another ring
// live here, and the host imports them. What is left to move is listed at the head of host/src/invoke.ts.
export { clearKey, gateMissing } from "./gate.ts";
export type { GateDeclared } from "./gate.ts";
export { createRateLimiter } from "./rate.ts";
export type { RateLimiter } from "./rate.ts";
export { notARead, readOnlyHttp } from "./http.ts";
export type { HttpClient } from "./http.ts";
export { budgetLine, createBudget, projectScope, SPACE_SCOPE } from "./budget.ts";
export type { Budget, BudgetHit, BudgetSource, Reservation, Refused } from "./budget.ts";
