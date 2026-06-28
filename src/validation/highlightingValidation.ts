import * as ScreenReaderHighlighting from "../content/highlighting";
import * as ScreenReaderReadingController from "../content/readingController";
import * as TextExtraction from "../content/textExtraction";
import * as TextSegmentation from "../content/textSegmentation";

type TestResult = {
    name: string;
    passed: boolean;
    details: string;
  };

type Fixture = {
    root: HTMLDivElement;
    extracted: TextExtraction.ExtractedDocument;
    readingPlan: TextSegmentation.ReadingPlan;
    cleanup: () => void;
  };

const resultsEl = queryRequired("#results", HTMLOListElement);
  const summaryEl = queryRequired("#summary", HTMLParagraphElement);

  const tests: Array<() => TestResult> = [
    testSentenceSegmentation,
    testWordSegmentation,
    testCrossNodeSentenceParts,
    testCurrentSentenceHighlight,
    testCurrentWordHighlight,
    testBufferedSentenceHighlight,
    testClickedSpanHighlight,
    testDuplicateSentences,
    testApproximateWordTimings,
    testStopCleanup,
  ];

  const results = tests.map((test) => runTest(test));
  renderResults(results);

  function testSentenceSegmentation(): TestResult {
    const fixture = createFixture("<p>Hello world. This is a test.</p>");

    try {
      const texts = fixture.readingPlan.sentences.map((sentence) => sentence.text);
      assertEquals(texts.join("|"), "Hello world.|This is a test.", "sentences should split up front");

      return pass("Sentence segmentation", texts.join(" / "));
    } finally {
      fixture.cleanup();
    }
  }

  function testWordSegmentation(): TestResult {
    const fixture = createFixture("<p>Hello, beautiful world.</p>");

    try {
      const words = fixture.readingPlan.sentences[0]?.words.map((word) => word.text) ?? [];
      assertEquals(words.join("|"), "Hello|beautiful|world", "punctuation should not become word units");

      return pass("Word segmentation", words.join(", "));
    } finally {
      fixture.cleanup();
    }
  }

  function testCrossNodeSentenceParts(): TestResult {
    const fixture = createFixture("<p>Hello <em>beautiful</em> world.</p>");

    try {
      const sentence = fixture.readingPlan.sentences[0];
      assert(sentence, "expected first sentence");
      assert(sentence.domParts.length >= 3, "sentence should map across text nodes");

      return pass("Cross-node sentence parts", `${sentence.domParts.length} DOM part(s)`);
    } finally {
      fixture.cleanup();
    }
  }

  function testCurrentSentenceHighlight(): TestResult {
    requireHighlights();
    const fixture = createFixture("<p>Hello <em>beautiful</em> world.</p>");
    const manager = ScreenReaderHighlighting.createHighlightManager();

    try {
      const sentence = fixture.readingPlan.sentences[0];
      assert(sentence, "expected first sentence");

      manager.setCurrentSentence(sentence);
      assert(
        CSS.highlights.has(ScreenReaderHighlighting.CURRENT_SENTENCE_HIGHLIGHT),
        "current sentence highlight should be registered",
      );

      return pass("Current sentence highlight", "registered");
    } finally {
      manager.clearAll();
      fixture.cleanup();
    }
  }

  function testCurrentWordHighlight(): TestResult {
    requireHighlights();
    const fixture = createFixture("<p>Hello, beautiful world.</p>");
    const manager = ScreenReaderHighlighting.createHighlightManager();

    try {
      const word = fixture.readingPlan.sentences[0]?.words[1] ?? null;
      assert(word, "expected second word");

      manager.setCurrentWord(word);
      assert(
        CSS.highlights.has(ScreenReaderHighlighting.CURRENT_WORD_HIGHLIGHT),
        "current word highlight should be registered",
      );

      return pass("Current word highlight", word.text);
    } finally {
      manager.clearAll();
      fixture.cleanup();
    }
  }

  function testBufferedSentenceHighlight(): TestResult {
    requireHighlights();
    const fixture = createFixture("<p>One. Two. Three.</p>");
    const manager = ScreenReaderHighlighting.createHighlightManager();

    try {
      manager.setBufferedSentences(fixture.readingPlan.sentences.slice(1, 3));
      assert(
        CSS.highlights.has(ScreenReaderHighlighting.BUFFERED_SENTENCE_HIGHLIGHT),
        "buffered sentence highlight should be registered",
      );

      return pass("Buffered sentence highlight", "sentences 1 and 2");
    } finally {
      manager.clearAll();
      fixture.cleanup();
    }
  }

  function testClickedSpanHighlight(): TestResult {
    requireHighlights();
    const fixture = createFixture("<p>Hello <em>beautiful</em> world.</p>");
    const manager = ScreenReaderHighlighting.createHighlightManager();

    try {
      const span = fixture.extracted.spans[1] ?? null;
      assert(span, "expected second extracted span");

      manager.setClickedSpan(fixture.extracted, span);
      assert(
        CSS.highlights.has(ScreenReaderHighlighting.CLICKED_TEXT_SPAN_HIGHLIGHT),
        "clicked span highlight should be registered",
      );

      return pass("Clicked span highlight", span.text);
    } finally {
      manager.clearAll();
      fixture.cleanup();
    }
  }

  function testDuplicateSentences(): TestResult {
    const fixture = createFixture("<p>Yes. Yes. Yes.</p>");

    try {
      const ids = fixture.readingPlan.sentences.map((sentence) => sentence.id);
      const texts = fixture.readingPlan.sentences.map((sentence) => sentence.text);

      assertEquals(texts.join("|"), "Yes.|Yes.|Yes.", "duplicate text should remain intact");
      assertEquals(ids.join("|"), "0|1|2", "duplicate sentences should get distinct ids");

      return pass("Duplicate sentences", ids.join(", "));
    } finally {
      fixture.cleanup();
    }
  }

  function testApproximateWordTimings(): TestResult {
    const fixture = createFixture("<p>Hello beautiful world.</p>");

    try {
      const sentence = fixture.readingPlan.sentences[0];
      assert(sentence, "expected first sentence");

      const timings = ScreenReaderReadingController.buildApproximateWordTimings(
        sentence,
        3000,
      );
      const active = ScreenReaderReadingController.findActiveWord(timings, 1500);

      assertEquals(timings.length, 3, "each word should get timing");
      assert(active !== null, "mid-sentence elapsed time should find a word");
      assert(timings[0].startMs === 0, "first word should start at zero");
      assert(timings[2].endMs === 3000, "last word should end at sentence duration");

      return pass("Approximate word timings", active.text);
    } finally {
      fixture.cleanup();
    }
  }

  function testStopCleanup(): TestResult {
    requireHighlights();
    const fixture = createFixture("<p>One. Two.</p>");
    const manager = ScreenReaderHighlighting.createHighlightManager();

    try {
      const first = fixture.readingPlan.sentences[0];
      const second = fixture.readingPlan.sentences[1];
      assert(first && second, "expected two sentences");

      manager.setCurrentSentence(first);
      manager.setCurrentWord(first.words[0] ?? null);
      manager.setBufferedSentences([second]);
      manager.clearAll();

      assert(
        !CSS.highlights.has(ScreenReaderHighlighting.CURRENT_SENTENCE_HIGHLIGHT),
        "current sentence highlight should be cleared",
      );
      assert(
        !CSS.highlights.has(ScreenReaderHighlighting.CURRENT_WORD_HIGHLIGHT),
        "current word highlight should be cleared",
      );
      assert(
        !CSS.highlights.has(ScreenReaderHighlighting.BUFFERED_SENTENCE_HIGHLIGHT),
        "buffered sentence highlight should be cleared",
      );
      assert(
        !CSS.highlights.has(ScreenReaderHighlighting.CLICKED_TEXT_SPAN_HIGHLIGHT),
        "clicked span highlight should be cleared",
      );

      return pass("Stop cleanup", "all highlight sets removed");
    } finally {
      manager.clearAll();
      fixture.cleanup();
    }
  }

  function createFixture(html: string): Fixture {
    const root = document.createElement("div");
    root.className = "fixture";
    root.innerHTML = html;
    document.body.append(root);

    const extracted = TextExtraction.extractDocumentText(root);
    const readingPlan = TextSegmentation.buildReadingPlan(extracted, "en-US");

    return {
      root,
      extracted,
      readingPlan,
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

  function requireHighlights(): void {
    if (!ScreenReaderHighlighting.supportsCustomHighlights()) {
      throw new Error("CSS Custom Highlight API is not available in this browser");
    }
  }

  function pass(name: string, details: string): TestResult {
    return { name, passed: true, details };
  }

  function assert(condition: unknown, message: string): asserts condition {
    if (!condition) throw new Error(message);
  }

  function assertEquals<T>(actual: T, expected: T, message: string): void {
    if (actual !== expected) {
      throw new Error(`${message}; expected ${String(expected)}, got ${String(actual)}`);
    }
  }

  function queryRequired<T extends Element>(
    selector: string,
    constructor: { new (...args: never[]): T },
  ): T {
    const element = document.querySelector(selector);

    if (!(element instanceof constructor)) {
      throw new Error(`Expected ${selector} to exist`);
    }

    return element;
  }
