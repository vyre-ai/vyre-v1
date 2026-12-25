// The steps the page has, in no order: path.ts decides the order. One line per step.
import { aiStep } from "./ai.ts";
import { chatsStep, newestBrought } from "./chats.ts";
import { doorStep } from "./door.ts";
import { face } from "./face.ts";
import { keyStep } from "./key.ts";
import { knowsStep } from "./knows.ts";
import { licenseStep } from "./license.ts";
import type { Step } from "./types.ts";
import { youStep } from "./you.ts";

export const steps: readonly Step[] = [doorStep, youStep, keyStep, licenseStep, face, aiStep, chatsStep, knowsStep(newestBrought)];
