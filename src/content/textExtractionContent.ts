{
  type ExtractionSummary = {
    kind: "textExtractionSummary";
    text: string;
    textLength: number;
    spanCount: number;
    bufferRunCount: number;
  };

  type ExtractionMessage =
    | { kind: "extractDocumentText"; force?: boolean }
    | { kind: "getTextExtractionSummary"; force?: boolean };

  let extractedDocument: TextExtraction.ExtractedDocument | null = null;

  browser.runtime.onMessage.addListener((message: unknown) => {
    const extractionMessage = message as ExtractionMessage;

    if (extractionMessage.kind === "extractDocumentText") {
      extractedDocument = extractCurrentDocument();
      return Promise.resolve(summarize(extractedDocument));
    }

    if (extractionMessage.kind === "getTextExtractionSummary") {
      if (!extractedDocument || extractionMessage.force) {
        extractedDocument = extractCurrentDocument();
      }

      return Promise.resolve(summarize(extractedDocument));
    }

    return undefined;
  });

  function extractCurrentDocument(): TextExtraction.ExtractedDocument {
    if (!document.body) {
      throw new Error("Cannot extract text before document.body exists");
    }

    return TextExtraction.extractDocumentText(document.body);
  }

  function summarize(extracted: TextExtraction.ExtractedDocument): ExtractionSummary {
    return {
      kind: "textExtractionSummary",
      text: extracted.text,
      textLength: extracted.text.length,
      spanCount: extracted.spans.length,
      bufferRunCount: extracted.bufferRuns.length,
    };
  }
}
