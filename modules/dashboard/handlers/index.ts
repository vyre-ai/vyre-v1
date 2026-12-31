// One handler per dashboard capability (lane L3).
import { answer, discard, get, publish, save } from "./pages.ts";

export const handlers = {
  "dashboard.get": get,
  "dashboard.save": save,
  "dashboard.discard": discard,
  "dashboard.publish": publish,
  "dashboard.answer": answer,
};
