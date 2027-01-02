// The screens shown when 2.0 itself cannot be (the company does not answer, the app crashed) are shared pieces with the old colour names: this gives them 2.0's look (ui/src/v2/tokens.css, data-v2old).
import { useEffect } from "react";
import type { ReactElement, ReactNode } from "react";
import { View } from "react-native";

export function V2Look({ testID, children }: { testID?: string; children: ReactNode }): ReactElement {
  useEffect(() => void import("../../../../ui/src/v2/tokens.css").catch((e: unknown) => globalThis.reportError?.(e)), []);
  return (
    <View {...(testID ? { testID } : {})} {...({ dataSet: { v2old: "1" } } as object)} style={{ flex: 1, justifyContent: "center", backgroundColor: "var(--win)" as string }}>
      {children}
    </View>
  );
}
