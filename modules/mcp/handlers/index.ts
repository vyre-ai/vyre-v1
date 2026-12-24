// Handler table of the mcp module: all the capabilities of manifests/mcp.ts.
import {
  activityList,
  connectedLink,
  connectedList,
  connectedRemove,
  oauthAllow,
  oauthDecline,
  oauthReplayed,
  oauthRequest,
  oauthWaiting,
  setupNote,
  setupSet,
} from "./oauth.ts";
import {
  health,
  scriptRun,
  sessionClose,
  sessionMint,
  sessionsList,
  toolDescribe,
  toolSearch,
  toolsList,
  toolsetsList,
} from "./server.ts";

export const handlers = {
  "mcp.oauth.request": oauthRequest,
  "mcp.oauth.waiting": oauthWaiting,
  "mcp.oauth.allow": oauthAllow,
  "mcp.oauth.decline": oauthDecline,
  "mcp.oauth.replayed": oauthReplayed,
  "mcp.connected.list": connectedList,
  "mcp.connected.link": connectedLink,
  "mcp.connected.remove": connectedRemove,
  "mcp.setup.set": setupSet,
  "mcp.setup.note": setupNote,
  "mcp.activity.list": activityList,
  "mcp.session.mint": sessionMint,
  "mcp.session.close": sessionClose,
  "mcp.sessions.list": sessionsList,
  "mcp.tools.list": toolsList,
  "mcp.tool.search": toolSearch,
  "mcp.tool.describe": toolDescribe,
  "mcp.script.run": scriptRun,
  "mcp.toolsets.list": toolsetsList,
  "mcp.health": health,
};

export { isLive } from "./server.ts";
