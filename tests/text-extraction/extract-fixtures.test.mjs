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

for (const fixturePath of fixturePaths) {
  it(`extracts non-empty text from ${fixturePath}`, async () => {
    const html = await readFile(new URL(`../../${fixturePath}`, import.meta.url), "utf8");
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
    window.eval(`${textExtractionSource}\nwindow.__TextExtraction = TextExtraction;`);

    const extracted = window.__TextExtraction.extractDocumentText(window.document.body);

    expect(extracted.text.trim()).not.toBe("");
    expect(
      extracted.spans.some((span) => span.parentElement?.closest("header")),
    ).toBe(false);
  });
}
