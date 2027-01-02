// A project chat beside the browser: the whole name fits, and the browser is offered in one place only.
import test from "node:test";
import { closeBrowser } from "../harness/browser.ts";
import { besideTests } from "../harness/topbar-beside.ts";

test.after(closeBrowser);
besideTests("project");
