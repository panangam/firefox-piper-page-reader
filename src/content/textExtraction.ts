export interface ExtractedDocument {
    root: Element;
    text: string;
    spans: TextSpan[];
    bufferRuns: BufferRun[];
    nodeToSpanIds: WeakMap<Text, number[]>;
  }

export interface TextSpan {
    id: number;
    node: Text;
    parentElement: Element | null;
    sourceText: string;
    text: string;
    nodeStartOffset: number;
    nodeEndOffset: number;
    bufferStartOffset: number;
    bufferEndOffset: number;
  }

export type BufferRun = TextBufferRun | SeparatorBufferRun;

export interface TextBufferRun {
    kind: "text";
    spanId: number;
    node: Text;
    nodeStartOffset: number;
    nodeEndOffset: number;
    bufferStartOffset: number;
    bufferEndOffset: number;
  }

export interface SeparatorBufferRun {
    kind: "separator";
    text: string;
    bufferStartOffset: number;
    bufferEndOffset: number;
  }

export interface DomRangePart {
    node: Text;
    nodeStartOffset: number;
    nodeEndOffset: number;
  }

export interface DomPoint {
    node: Node;
    offset: number;
  }

  type TrimmedText = {
    trimmedText: string;
    startOffset: number;
    endOffset: number;
  };

  const REJECT_SELECTOR = [
    "script",
    "style",
    "noscript",
    "template",
    "svg",
    "canvas",
    "audio",
    "video",
    "header",
    "[hidden]",
    "[aria-hidden='true']",
    "[inert]",
  ].join(",");

export function extractDocumentText(root: Element = document.body): ExtractedDocument {
    const textParts: string[] = [];
    const spans: TextSpan[] = [];
    const bufferRuns: BufferRun[] = [];
    const nodeToSpanIds = new WeakMap<Text, number[]>();
    const sentenceSegmenter = new Intl.Segmenter(getDefaultLocale(root), {
      granularity: "sentence",
    });

    const ownerDocument = root.ownerDocument;
    const walker = ownerDocument.createTreeWalker(
      root,
      NodeFilter.SHOW_TEXT,
      {
        acceptNode(node) {
          return shouldAcceptTextNode(node as Text)
            ? NodeFilter.FILTER_ACCEPT
            : NodeFilter.FILTER_REJECT;
        },
      },
    );

    let previousSpan: TextSpan | null = null;
    let currentNode = walker.nextNode();

    while (currentNode) {
      const textNode = currentNode as Text;
      const trimmed = getTrimmedOffsets(textNode.data);

      if (trimmed) {
        for (const segment of sentenceSegmenter.segment(trimmed.trimmedText)) {
          const sentence = getTrimmedOffsets(segment.segment);
          if (!sentence) continue;

          const sentenceStartOffset =
            trimmed.startOffset + segment.index + sentence.startOffset;
          const sentenceEndOffset =
            trimmed.startOffset + segment.index + sentence.endOffset;

          previousSpan = appendSpan({
            node: textNode,
            sourceText: textNode.data,
            text: sentence.trimmedText,
            nodeStartOffset: sentenceStartOffset,
            nodeEndOffset: sentenceEndOffset,
            previousSpan,
            textParts,
            spans,
            bufferRuns,
            nodeToSpanIds,
          });
        }
      }

      currentNode = walker.nextNode();
    }

    return {
      root,
      text: textParts.join(""),
      spans,
      bufferRuns,
      nodeToSpanIds,
    };
  }

  function appendSpan(args: {
    node: Text;
    sourceText: string;
    text: string;
    nodeStartOffset: number;
    nodeEndOffset: number;
    previousSpan: TextSpan | null;
    textParts: string[];
    spans: TextSpan[];
    bufferRuns: BufferRun[];
    nodeToSpanIds: WeakMap<Text, number[]>;
  }): TextSpan {
    const {
      node,
      sourceText,
      text,
      nodeStartOffset,
      nodeEndOffset,
      previousSpan,
      textParts,
      spans,
      bufferRuns,
      nodeToSpanIds,
    } = args;
    const spanId = spans.length;
    const separator = chooseSeparator(previousSpan, { text });

    if (separator) {
      const separatorStartOffset = bufferLength(textParts);
      textParts.push(separator);
      bufferRuns.push({
        kind: "separator",
        text: separator,
        bufferStartOffset: separatorStartOffset,
        bufferEndOffset: separatorStartOffset + separator.length,
      });
    }

    const bufferStartOffset = bufferLength(textParts);
    const span: TextSpan = {
      id: spanId,
      node,
      parentElement: node.parentElement,
      sourceText,
      text,
      nodeStartOffset,
      nodeEndOffset,
      bufferStartOffset,
      bufferEndOffset: bufferStartOffset + text.length,
    };

    spans.push(span);
    textParts.push(span.text);
    bufferRuns.push({
      kind: "text",
      spanId,
      node,
      nodeStartOffset: span.nodeStartOffset,
      nodeEndOffset: span.nodeEndOffset,
      bufferStartOffset: span.bufferStartOffset,
      bufferEndOffset: span.bufferEndOffset,
    });

    const spanIds = nodeToSpanIds.get(node) ?? [];
    spanIds.push(spanId);
    nodeToSpanIds.set(node, spanIds);
    return span;
  }

export function bufferRangeToDomParts(
    extracted: ExtractedDocument,
    startOffset: number,
    endOffset: number,
  ): DomRangePart[] {
    const parts: DomRangePart[] = [];
    const normalizedStart = Math.max(0, Math.min(startOffset, endOffset));
    const normalizedEnd = Math.max(normalizedStart, Math.max(startOffset, endOffset));

    for (const run of extracted.bufferRuns) {
      if (run.kind !== "text") continue;

      const overlaps =
        run.bufferEndOffset > normalizedStart &&
        run.bufferStartOffset < normalizedEnd;

      if (!overlaps) continue;

      const overlapStart = Math.max(normalizedStart, run.bufferStartOffset);
      const overlapEnd = Math.min(normalizedEnd, run.bufferEndOffset);
      const nodeStartOffset =
        run.nodeStartOffset + (overlapStart - run.bufferStartOffset);
      const nodeEndOffset =
        run.nodeStartOffset + (overlapEnd - run.bufferStartOffset);

      if (nodeStartOffset < nodeEndOffset) {
        parts.push({
          node: run.node,
          nodeStartOffset,
          nodeEndOffset,
        });
      }
    }

    return parts;
  }

export function domPartsToRanges(parts: DomRangePart[]): Range[] {
    return parts.map((part) => {
      const range = part.node.ownerDocument.createRange();
      range.setStart(part.node, part.nodeStartOffset);
      range.setEnd(part.node, part.nodeEndOffset);
      return range;
    });
  }

export function findSpanAtDomPosition(
    extracted: ExtractedDocument,
    node: Node,
    offset: number,
  ): TextSpan | null {
    if (node.nodeType !== Node.TEXT_NODE) return null;

    const textNode = node as Text;
    const spanIds = extracted.nodeToSpanIds.get(textNode);
    if (!spanIds) return null;

    for (const spanId of spanIds) {
      const span = extracted.spans[spanId];
      if (!span) continue;

      if (offset >= span.nodeStartOffset && offset <= span.nodeEndOffset) {
        return span;
      }
    }

    return null;
  }

export function findSpanAtPoint(
    extracted: ExtractedDocument,
    clientX: number,
    clientY: number,
  ): TextSpan | null {
    const point = findDomPointAtClientPosition(
      extracted.root.ownerDocument,
      clientX,
      clientY,
    );

    return point
      ? findSpanAtDomPosition(extracted, point.node, point.offset)
      : null;
  }

export function findFirstSpanInRange(
    extracted: ExtractedDocument,
    range: Range,
  ): TextSpan | null {
    if (range.collapsed) return null;

    for (const span of extracted.spans) {
      if (!range.intersectsNode(span.node)) continue;
      if (!rangeOverlapsSpanOffsets(range, span)) continue;

      return span;
    }

    return null;
  }

export function findDomPointAtClientPosition(
    ownerDocument: Document,
    clientX: number,
    clientY: number,
  ): DomPoint | null {
    const documentWithCaret = ownerDocument as Document & {
      caretPositionFromPoint?(
        clientX: number,
        clientY: number,
      ): { offsetNode: Node; offset: number } | null;
      caretRangeFromPoint?(clientX: number, clientY: number): Range | null;
    };

    const position = documentWithCaret.caretPositionFromPoint?.(clientX, clientY);
    if (position) {
      return {
        node: position.offsetNode,
        offset: position.offset,
      };
    }

    const range = documentWithCaret.caretRangeFromPoint?.(clientX, clientY);
    if (range) {
      return {
        node: range.startContainer,
        offset: range.startOffset,
      };
    }

    return null;
  }

  function rangeOverlapsSpanOffsets(range: Range, span: TextSpan): boolean {
    const startsBeforeSpanEnds =
      range.startContainer !== span.node ||
      range.startOffset < span.nodeEndOffset;
    const endsAfterSpanStarts =
      range.endContainer !== span.node ||
      range.endOffset > span.nodeStartOffset;

    return startsBeforeSpanEnds && endsAfterSpanStarts;
  }

export function shouldAcceptTextNode(node: Text): boolean {
    if (!/\S/.test(node.data)) return false;
    if (!node.isConnected) return false;

    const parent = node.parentElement;
    if (!parent) return false;
    if (parent.closest(REJECT_SELECTOR)) return false;
    if (!isVisibleElement(parent)) return false;

    return textNodeHasClientRects(node);
  }

export function isVisibleElement(el: Element): boolean {
    const view = el.ownerDocument.defaultView;
    if (!view) return false;

    const style = view.getComputedStyle(el);
    if (style.display === "none") return false;
    if (style.visibility === "hidden") return false;
    if (style.visibility === "collapse") return false;
    if (style.opacity === "0") return false;

    return true;
  }

export function textNodeHasClientRects(node: Text): boolean {
    const range = node.ownerDocument.createRange();

    try {
      range.selectNodeContents(node);
      return range.getClientRects().length > 0;
    } finally {
      range.detach?.();
    }
  }

export function getTrimmedOffsets(text: string): TrimmedText | null {
    const match = /\S(?:[\s\S]*\S)?/.exec(text);
    if (!match) return null;

    const startOffset = match.index;
    const trimmedText = match[0];
    const endOffset = startOffset + trimmedText.length;

    return { trimmedText, startOffset, endOffset };
  }

  function chooseSeparator(previous: Pick<TextSpan, "text"> | null, next: Pick<TextSpan, "text">): string {
    if (!previous) return "";
    if (!previous.text) return "";
    if (!next.text) return "";
    if (/\s$/.test(previous.text)) return "";
    if (/^[,.;:!?)]/.test(next.text)) return "";

    return " ";
  }

  function getDefaultLocale(root: Element): string {
    return root.ownerDocument.defaultView?.navigator.language ?? "en-US";
  }

  function bufferLength(parts: string[]): number {
    let length = 0;
    for (const part of parts) length += part.length;
    return length;
  }
