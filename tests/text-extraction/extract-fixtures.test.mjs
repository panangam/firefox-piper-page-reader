import { readFile } from "node:fs/promises";
import { expect, it } from "@jest/globals";
import { Window } from "happy-dom";

const fixturePaths = [
  "tests/fixtures/text-extraction/css-custom-highlight-api-mdn.html",
  "tests/fixtures/text-extraction/screen-reader-basic-website-testing.html",
];

const textExtractionSource = await readFile(
  new URL("../../build/content/textExtraction.js", import.meta.url),
  "utf8",
);
const textSegmentationSource = await readFile(
  new URL("../../build/content/textSegmentation.js", import.meta.url),
  "utf8",
);

for (const fixturePath of fixturePaths) {
  it(`extracts non-empty text from ${fixturePath}`, async () => {
    const html = await readFile(new URL(`../../${fixturePath}`, import.meta.url), "utf8");
    const window = createExtractionWindow(html);

    const extracted = window.__TextExtraction.extractDocumentText(window.document.body);

    expect(extracted.text.trim()).not.toBe("");
    expect(
      extracted.spans.some((span) => span.parentElement?.closest("header")),
    ).toBe(false);
  });
}

it("does not merge extracted spans into the same audio sentence", () => {
  const window = createExtractionWindow("<p>Hello <em>beautiful</em> world.</p>");
  const extracted = window.__TextExtraction.extractDocumentText(window.document.body);
  const plan = window.__TextSegmentation.buildReadingPlan(extracted, "en-US");

  expect(plan.sentences.map((sentence) => sentence.text)).toEqual([
    "Hello",
    "beautiful",
    "world.",
  ]);
  expect(plan.sentences.every((sentence) => sentence.domParts.length === 1)).toBe(true);
});

function createExtractionWindow(html) {
  const window = new Window({ url: "https://example.test/" });

  window.Range.prototype.getClientRects = () => [
    {
      left: 0,
      top: 0,
      right: 1,
      bottom: 1,
      width: 1,
      height: 1,
    },
  ];

  window.document.write(html);
  window.eval(`
    ${textExtractionSource}
    ${textSegmentationSource}
    window.__TextExtraction = TextExtraction;
    window.__TextSegmentation = TextSegmentation;
  `);

  return window;
}
