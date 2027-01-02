// A table in an answer is the card of the drawing: rounded, ringed, a line above each row, text at full strength with the bold ones heavier.
// @reads /ui/src/v2/room/room.css
// @reads /ui/src/v2/md.css
import test from "node:test";
import assert from "node:assert/strict";
import { closeBrowser, openSurface } from "../harness/browser.ts";

test.after(closeBrowser);

for (const theme of ["light", "dark"] as const)
  test(`a table in an answer is drawn as a card, in ${theme}`, async () => {
    const s = await openSurface("room", { theme });
    await s.waitFor(".msg .md");
    const got = await s.page.evaluate(() => {
      const md = document.querySelector<HTMLElement>(".msg:not(.mine) .md")!;
      md.innerHTML = "<p>Take Northline.</p><div class=\"tw\"><table><thead><tr><th>Offer</th><th>Two years</th></tr></thead><tbody><tr><td><strong>Northline</strong></td><td>$2,136</td></tr><tr><td>Fibro</td><td>$1,680</td></tr></tbody></table></div><p>Say which.</p>";
      const css = (q: string) => getComputedStyle(md.querySelector(q)!);
      const card = css(".tw"), cell = css("td:last-child");
      return { round: parseFloat(card.borderTopLeftRadius) / Number(getComputedStyle(document.documentElement).getPropertyValue("--corner-size") || 1), ring: card.boxShadow, pad: cell.paddingLeft, line: cell.borderTopWidth, under: cell.borderBottomWidth, head: css("th").borderTopWidth, quiet: cell.color, bold: css("strong").color, weight: Number(css("strong").fontWeight) - Number(cell.fontWeight), wide: md.querySelector("table")!.getBoundingClientRect().width / md.querySelector(".tw")!.getBoundingClientRect().width };
    });
    assert.equal(got.round, 16, "the radius of the design, before the soft corner makes it larger");
    assert.notEqual(got.ring, "none");
    assert.equal(got.pad, "16px");
    assert.deepEqual([got.line, got.under, got.head], ["1px", "0px", "0px"]);
    assert.equal(got.quiet, got.bold, "cells are not greyed");
    assert.ok(got.weight > 0, "bold still stands out");
    assert.ok(got.wide > 0.99, String(got.wide));
    assert.deepEqual(s.errors(), []);
    await s.close();
  });
