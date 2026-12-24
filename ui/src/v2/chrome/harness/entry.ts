// The harness page's entry for Vyre for Chrome: hash "<side|capsule>,<tokens>,<light|dark>".
import { createTestClock } from "../../clock.ts";
import { createSampleProvider } from "../../provider/sample.ts";
import { mount } from "../index.ts";
import { makeSample } from "../sample.ts";

const t = decodeURIComponent(location.hash.slice(1)).split(",").filter(Boolean);
const view = t.includes("capsule") ? "capsule" : "side";
const theme = t.includes("dark") ? "dark" : "light";
const host = document.getElementById("host")!;
const clock = createTestClock();
mount(host, { now: clock.now, later: clock.later, view, id: view === "capsule" ? "tab1" : "calls", theme, start: t, data: createSampleProvider(makeSample()), onAction: (a) => console.log("action", JSON.stringify(a)), onOpen: (o) => console.log("open", JSON.stringify(o)) });
