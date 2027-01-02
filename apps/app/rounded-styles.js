// Stands where react-native-web reads a style object (metro.config.cjs), so every older screen gets the 2.0 corners without a change of its own: ui/src/tokens/corners.ts.
import { preprocess as read } from "react-native-web/dist/exports/StyleSheet/preprocess";
import { CORNER_CSS, rounded } from "../../ui/src/tokens/corners.ts";

export * from "react-native-web/dist/exports/StyleSheet/preprocess";

if (typeof document !== "undefined") {
  const sheet = document.createElement("style");
  sheet.id = "vyre-corners";
  sheet.textContent = CORNER_CSS;
  document.head.appendChild(sheet);
}

export const preprocess = (style, options) => read(style ? rounded(style) : style, options);
