// The Space's rules for connectors: who may add one for everybody, and whether only listed ones may be added.
import { act, acts, area, button, get, heading, note, type Host, type Panel } from "./host.ts";

interface Policy { spaceAdders: "admins" | "managers"; allowListOn: boolean; allowList: string[] }

export function rulesPanel(h: Host): Panel {
  let admin = false, adders: Policy["spaceAdders"] = "admins", only = false, list = "";

  const panel: Panel = {
    msg: "",
    async load() {
      const home = await get<{ admin?: boolean; policy?: Policy }>(h, "learn.home");
      admin = !!home?.admin && !!home.policy;
      if (home?.policy) { adders = home.policy.spaceAdders; only = home.policy.allowListOn; list = home.policy.allowList.join("\n"); }
    },
    html() {
      const top = heading("Rules for the Space");
      if (!admin) return `${top}<p class="wh dim">Only an admin can change these.</p>${note(panel.msg)}`;
      return `${top}<p class="wh">Who can add a connector for everyone</p>${acts(button("x.adders", "Admins", { id: "admins", on: adders === "admins" }), button("x.adders", "Admins and managers", { id: "managers", on: adders === "managers" }))}${acts(
        button("x.listonly", "Others can add only what is listed", { on: only }))}${area("list", "Allowed, one address or package on each line", list)}${acts(button("x.saverules", "Save", { cls: "pri" }))}${note(panel.msg)}`;
    },
    input(name, value) {
      if (name === "list") list = value;
    },
    async press(a, id) {
      panel.msg = "";
      if (a === "x.adders") adders = id === "managers" ? "managers" : "admins";
      else if (a === "x.listonly") only = !only;
      else if (a === "x.saverules" && admin) {
        const allowList = list.split("\n").map((x) => x.trim()).filter(Boolean);
        await act(h, "learn.policy.set", { spaceAdders: adders, allowListOn: only, allowList });
        panel.msg = "Saved.";
      }
    },
  };
  return panel;
}
