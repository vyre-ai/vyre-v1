// The harness page's entry: mounts the goal surface on the sample provider. The hash is "<view>,<start tokens>,<light|dark>", as in the prototype's test page.
import { createTestClock } from "../../clock.ts";
import { createSampleProvider } from "../../provider/sample.ts";
import { mount } from "../index.ts";
import { makeSample } from "../sample.ts";

const t = decodeURIComponent(location.hash.slice(1)).split(",").filter(Boolean);
const view = t.includes("tile") ? "tile" : t.includes("plan") ? "plan" : "goal";
const theme = t.includes("dark") ? "dark" : "light";
document.body.className = view + (t.includes("narrow") ? " narrow" : "");
const host = document.getElementById("host")!;
const data = createSampleProvider(makeSample());
const clock = createTestClock();
mount(host, { now: clock.now, later: clock.later, view, id: "calls", theme, start: t, data, onAction: (a) => console.log("action", JSON.stringify(a)), onOpen: (o) => console.log("open", JSON.stringify(o)) });
