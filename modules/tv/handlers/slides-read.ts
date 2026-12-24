// The slides as stored, in order.
import type { Db, Slide } from "../projections.ts";

export const slidesOf = (db: Db): Array<{ id: string; slide: Slide }> =>
  (db.all("SELECT id, slide FROM tv_slide ORDER BY spot") as Array<{ id: string; slide: string }>).map((r) => ({
    id: r.id,
    slide: JSON.parse(r.slide) as Slide,
  }));
