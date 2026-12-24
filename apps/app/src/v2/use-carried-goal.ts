import { useEffect, useState } from "react";
import { carriedGoal, forgetGoal } from "./carried-goal.ts";

/** The goal waiting for Home: read while drawing, forgotten once drawn, so a second draw still has it and a later load does not. */
export function useCarriedGoal(): string {
  const [goal] = useState(carriedGoal);
  useEffect(forgetGoal, []);
  return goal;
}
