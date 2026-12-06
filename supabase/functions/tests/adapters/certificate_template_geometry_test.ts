import { assertEquals } from "../dev_deps.ts";
import {
  buildLayout,
  recipientPlacement,
} from "../../_shared/adapters/pdf/layout.ts";

Deno.test("recipient and underline anchors reserve the stamped-name band for either title line count", () => {
  const layout = buildLayout();
  const oneLine = recipientPlacement(layout, false);
  const twoLines = recipientPlacement(layout, true);
  assertEquals(oneLine, twoLines);
  assertEquals(oneLine.nameY, layout.pageHeight - layout.mainTop - 163);
  assertEquals(oneLine.underlineY < oneLine.nameY, true);
});

Deno.test("recipient placement retains the two-line stamped-template baseline", () => {
  const layout = buildLayout();
  const placement = recipientPlacement(layout, true);
  assertEquals(placement.nameY, 283.43307086614175);
  assertEquals(placement.underlineY, 271.43307086614175);
});
