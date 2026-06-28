import * as TextExtraction from "../content/textExtraction";

type TestResult = {
    name: string;
    passed: boolean;
    details: string;
  };

type Fixture = {
    root: HTMLDivElement;
    extracted: TextExtraction.ExtractedDocument;
    cleanup: () => void;
  };

const resultsEl = queryRequired("#results", HTMLOListElement);
  const summaryEl = queryRequired("#summary", HTMLParagraphElement);

  const tests: Array<() => TestResult> = [
    testPlainParagraph,
    testInlineSplitSentence,
    testHiddenText,
    testAriaHiddenText,
    testRejectedElements,
    testClickMapping,
    testHighlightRangeConstruction,
  ];

  const results = tests.map((test) => runTest(test));
  renderResults(results);

  function testPlainParagraph(): TestResult {
    const fixture = createFixture("<p>Hello world. This is readable.</p>");

    try {
      assert(fixture.extracted.spans.length >= 1, "expected at least one span");
      assertEquals(
        fixture.extracted.text,
        "Hello world. This is readable.",
        "global text should match paragraph text",
      );

      const firstSpan = fixture.extracted.spans[0];
      assert(firstSpan.node.data.includes("Hello world"), "span should retain original text node");

      return pass("Plain paragraph", `${fixture.extracted.spans.length} span(s)`);
    } finally {
      fixture.cleanup();
    }
  }

  function testInlineSplitSentence(): TestResult {
    const fixture = createFixture("<p>Hello <em>beautiful</em> world.</p>");

    try {
      assert(fixture.extracted.spans.length >= 3, "expected split inline text to create multiple spans");
      assertEquals(
        fixture.extracted.text,
        "Hello beautiful world.",
        "global text should read naturally",
      );

      const parts = TextExtraction.bufferRangeToDomParts(
        fixture.extracted,
        0,
        fixture.extracted.text.length,
      );

      assert(parts.length >= 3, "full buffer range should map to multiple DOM parts");

      return pass("Inline split sentence", `${parts.length} DOM part(s)`);
    } finally {
      fixture.cleanup();
    }
  }

  function testHiddenText(): TestResult {
    const fixture = createFixture("<p>Hello <span hidden>secret</span> world.</p>");

    try {
      assertEquals(fixture.extracted.text, "Hello world.", "hidden text should be skipped");
      assert(!fixture.extracted.text.includes("secret"), "hidden content should not appear");

      return pass("Hidden text", fixture.extracted.text);
    } finally {
      fixture.cleanup();
    }
  }

  function testAriaHiddenText(): TestResult {
    const fixture = createFixture("<p>Hello <span aria-hidden=\"true\">secret</span> world.</p>");

    try {
      assertEquals(fixture.extracted.text, "Hello world.", "aria-hidden text should be skipped");
      assert(!fixture.extracted.text.includes("secret"), "aria-hidden content should not appear");

      return pass("ARIA-hidden text", fixture.extracted.text);
    } finally {
      fixture.cleanup();
    }
  }

  function testRejectedElements(): TestResult {
    const fixture = createFixture(`
      <script>not read</script>
      <style>.x { color: red }</style>
      <template>not read</template>
      <p>Read this.</p>
    `);

    try {
      assertEquals(fixture.extracted.text, "Read this.", "only visible paragraph text should be extracted");

      return pass("Rejected elements", fixture.extracted.text);
    } finally {
      fixture.cleanup();
    }
  }

  function testClickMapping(): TestResult {
    const fixture = createFixture("<p>Hello world.</p>");

    try {
      const span = fixture.extracted.spans[0];
      assert(span, "expected a text span");

      const found = TextExtraction.findSpanAtDomPosition(
        fixture.extracted,
        span.node,
        span.nodeStartOffset + 1,
      );

      assert(found !== null, "expected DOM position to map to a span");
      assertEquals(found.id, span.id, "mapped span id should match");
      assertEquals(found.bufferStartOffset, 0, "first span should start at buffer offset 0");

      return pass("Click mapping", `span ${found.id}`);
    } finally {
      fixture.cleanup();
    }
  }

  function testHighlightRangeConstruction(): TestResult {
    const fixture = createFixture("<p>Hello <em>beautiful</em> world.</p>");

    try {
      const parts = TextExtraction.bufferRangeToDomParts(
        fixture.extracted,
        0,
        fixture.extracted.text.length,
      );
      const ranges = TextExtraction.domPartsToRanges(parts);

      assert(ranges.length >= 3, "expected multiple ranges");
      for (const range of ranges) {
        assert(!range.collapsed, "highlight range should not be collapsed");
      }

      tryApplyHighlight(ranges);

      return pass("Highlight range construction", `${ranges.length} range(s)`);
    } finally {
      fixture.cleanup();
    }
  }

  function createFixture(html: string): Fixture {
    const root = document.createElement("div");
    root.className = "fixture";
    root.innerHTML = html;
    document.body.append(root);

    const extracted = TextExtraction.extractDocumentText(root);

    return {
      root,
      extracted,
      cleanup() {
        root.remove();
      },
    };
  }

  function runTest(test: () => TestResult): TestResult {
    try {
      return test();
    } catch (error) {
      return {
        name: test.name.replace(/^test/, ""),
        passed: false,
        details: error instanceof Error ? error.message : String(error),
      };
    }
  }

  function renderResults(results: TestResult[]): void {
    const passed = results.filter((result) => result.passed).length;
    summaryEl.textContent = `${passed} of ${results.length} checks passed`;
    summaryEl.className = passed === results.length ? "passed" : "failed";

    for (const result of results) {
      const item = document.createElement("li");
      item.className = result.passed ? "passed" : "failed";
      item.textContent = `${result.passed ? "PASS" : "FAIL"}: ${result.name} - ${result.details}`;
      resultsEl.append(item);
    }
  }

  function tryApplyHighlight(ranges: Range[]): void {
    if (!("CSS" in window) || !("highlights" in CSS) || !("Highlight" in window)) return;

    const highlight = new Highlight(...ranges);
    CSS.highlights.set("screen-reader-validation", highlight);
    CSS.highlights.delete("screen-reader-validation");
  }

  function pass(name: string, details: string): TestResult {
    return { name, passed: true, details };
  }

  function assert(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(message);
  }

  function assertEquals<T>(actual: T, expected: T, message: string): void {
    if (actual !== expected) {
      throw new Error(`${message}: expected ${String(expected)}, got ${String(actual)}`);
    }
  }

  function queryRequired<T extends Element>(
    selector: string,
    expectedConstructor: { new (...args: never[]): T },
  ): T {
    const element = document.querySelector(selector);
    if (!(element instanceof expectedConstructor)) {
      throw new Error(`Missing required element: ${selector}`);
    }

    return element;
  }
