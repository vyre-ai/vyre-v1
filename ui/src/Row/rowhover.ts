// The buttons a row shows on hover. react-native-web ends a Pressable's hover when the pointer moves onto a button inside it, so a row's own buttons must never hang on onHoverIn/onHoverOut:
// mouseenter and mouseleave stay true over the whole row. A device that cannot hover shows them always.
import { useEffect, useState } from "react";

/** A real touch screen: the device cannot hover. A narrow window is not one. */
export function useCannotHover(): boolean {
  const [none, setNone] = useState(false);
  useEffect(() => {
    const mm = (
      globalThis as unknown as {
        matchMedia?: (q: string) => {
          matches: boolean;
          addEventListener?: (t: "change", f: () => void) => void;
          removeEventListener?: (t: "change", f: () => void) => void;
        };
      }
    ).matchMedia;
    if (typeof mm !== "function") return undefined;
    const q = mm("(hover: none)");
    const read = (): void => setNone(q.matches);
    read();
    q.addEventListener?.("change", read);
    return () => q.removeEventListener?.("change", read);
  }, []);
  return none;
}

/** Spread `rowHover` on the row. `over` is the pointer on it; `shown` is when its buttons show. */
export function useRowHover(): { over: boolean; shown: boolean; rowHover: { onMouseEnter: () => void; onMouseLeave: () => void } } {
  const [over, setOver] = useState(false);
  const never = useCannotHover();
  return { over, shown: over || never, rowHover: { onMouseEnter: () => setOver(true), onMouseLeave: () => setOver(false) } };
}
