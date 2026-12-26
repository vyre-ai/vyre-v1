// The page shown when the whole app crashed: start over, or tell the Space what happened. Nothing else of the app is left by then, so it brings its own report sheet.
import { useState } from "react";
import type { ReactElement } from "react";
import { View } from "react-native";
import { States } from "../../../../ui/src/States/index.tsx";
import { openReportProblem } from "../../../../ui/src/States/report-event.ts";
import { ReportHost } from "../shell/report/ReportHost.tsx";
import { createCapCaller } from "../shell/session/caps.ts";
import { readStored } from "../shell/session/stored.ts";

export function CrashPage(): ReactElement {
  // the sign-in this browser holds, if any: without one there is nobody to send a report to, so the button is not offered
  const [call] = useState(() => {
    try {
      const s = readStored();
      return s ? createCapCaller({ baseUrl: s.baseUrl, token: () => s.token }) : null;
    } catch {
      return null;
    }
  });
  return (
    <View style={{ flex: 1 }}>
      <States
        kind="error"
        message="Vyre stopped working"
        cause="Something went wrong and this window could not carry on. Retry starts it again."
        retryable
        onRetry={() => (globalThis as { location?: { assign(url: string): void } }).location?.assign("/")}
        {...(call ? { second: { label: "Report a problem", onPress: openReportProblem } } : {})}
      />
      {call ? <ReportHost call={call} place="The error page" mayReadPolicy={false} /> : null}
    </View>
  );
}
