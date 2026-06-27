# Firefox Screen Reader TTS Engine Persistence Options

This document compares ways to make speech generation efficient in a Firefox WebExtension screen reader when the TTS model takes a long time to load.

The central constraint is:

- Firefox Manifest V3 does **not** provide a reliable persistent background worker/page.
- A loaded TTS model should therefore live in a context whose lifetime is not controlled by MV3 background-script idling.
- The background script should usually coordinate, route messages, and activate UI, rather than own the model.

References:

- Firefox background scripts: <https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Background_scripts>
- Firefox sidebars: <https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/user_interface/Sidebars>
- Native messaging: <https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Native_messaging>
- Extension permissions and storage: <https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/manifest.json/permissions>
- Mozilla MV3/MV2 update: <https://blog.mozilla.org/addons/2024/03/13/manifest-v3-manifest-v2-march-2024-update/>

---

## Project Context

The extension should eventually:

- Extract readable text from the current web page.
- Order text into sentences and words.
- Let the user start reading from a clicked location.
- Generate speech using Piper-quality TTS.
- Highlight the currently spoken sentence and, later, the current word.
- Support navigation: play, pause, next sentence, previous sentence, stop.
- Avoid reloading the TTS model for every sentence.

---

## Common Component Split

Most approaches should share this structure.

```text
content script
  - extracts DOM text
  - builds sentence/word span map
  - applies/removes highlight CSS
  - handles click-to-start selection

background script / event page
  - receives extension commands
  - opens or activates the long-lived engine/UI context
  - routes messages between content scripts and the engine
  - stores small coordination state only

TTS engine context
  - owns loaded Piper/WASM/native model
  - manages synthesis queue
  - generates audio
  - reports playback/highlight timing
```

The key design rule:

```text
Do not make the MV3 background script the owner of the loaded TTS model.
```

---

## Shared Message Types

Codex can use a backend-independent message protocol so different persistence approaches can be swapped later.

Example TypeScript-style shapes:

```ts
export type EngineStatus =
  | { type: "engine/status"; state: "idle" | "loading" | "ready" | "synthesizing" | "error"; message?: string };

export type ReadRequest = {
  type: "read/request";
  tabId: number;
  documentId: string;
  startSentenceIndex: number;
  sentences: Array<{
    index: number;
    text: string;
    wordOffsets?: Array<{ start: number; end: number }>;
  }>;
};

export type SynthesisRequest = {
  type: "tts/synthesize";
  requestId: string;
  sentenceIndex: number;
  text: string;
  voiceId: string;
  rate?: number;
};

export type PlaybackEvent =
  | { type: "playback/sentence-start"; tabId: number; sentenceIndex: number }
  | { type: "playback/word-start"; tabId: number; sentenceIndex: number; wordIndex: number }
  | { type: "playback/sentence-end"; tabId: number; sentenceIndex: number }
  | { type: "playback/done"; tabId: number }
  | { type: "playback/error"; tabId: number; message: string };

export type ControlMessage =
  | { type: "control/play" }
  | { type: "control/pause" }
  | { type: "control/resume" }
  | { type: "control/stop" }
  | { type: "control/next-sentence" }
  | { type: "control/previous-sentence" };
```

---

## Cross-Cutting Efficiency Techniques

These apply to all approaches.

### 1. Rolling synthesis queue

Do not wait until each sentence begins playback before synthesizing it.

Use a small queue:

```text
currently playing sentence
next 2-4 sentences: already synthesized or currently synthesizing
later sentences: only extracted/chunked, not synthesized yet
```

Benefits:

- Reduces pauses between sentences.
- Avoids synthesizing an entire page unnecessarily.
- Keeps memory use bounded.

### 2. Start model loading as early as possible

When the user activates the reader:

```text
1. Open/activate the engine context.
2. Begin loading the model immediately.
3. In parallel, inject/run content script extraction.
4. Send first sentence batch when both model and text are ready.
```

This hides part of the model-loading delay behind page analysis.

### 3. Keep page text and model state separate

The TTS engine should not need direct DOM access.

```text
content script: DOM ranges, CSS highlights, click mapping
TTS engine: text in, audio/highlight events out
```

This keeps the engine portable across sidebar, tab, native host, or MV2 background implementations.

### 4. Cache model assets

Possible asset locations:

```text
packaged extension assets
  - WASM runtime
  - voice config files
  - small metadata

IndexedDB / storage.local
  - downloaded voice model files
  - selected voice
  - model metadata
  - optional prepared artifacts, if supported by runtime
```

If storing large voice files inside extension storage, consider `unlimitedStorage`.

### 5. Treat word highlighting as a separate layer

Piper may not provide exact word timing by default. The first implementation can do:

```text
sentence-level highlight: real playback boundaries
word-level highlight: approximate schedule based on text length, word length, or phoneme estimate
```

Later, if the synthesis backend exposes better timing data, replace only the timing source.

### 6. Handle engine loss

Any approach can lose the engine if:

- The user closes the sidebar/tab/window.
- Firefox discards a context.
- The native host crashes.
- The extension reloads during development.

Keep enough state to recover:

```text
current tab id
document id
current sentence index
selected voice
playback state
```

The recovery path can be:

```text
engine unavailable
→ reopen/reconnect engine
→ reload model
→ resume from current sentence or nearest sentence boundary
```

---

# Approach 1: MV3 Sidebar as TTS Engine

## Summary

Use a Firefox extension sidebar as the long-lived reader UI and TTS engine owner.

```text
sidebar.html
  - loads Piper WASM
  - loads voice model
  - owns synthesis queue
  - plays audio
  - shows reader controls

content script
  - extracts text
  - highlights DOM ranges

background
  - opens sidebar
  - routes messages
```

## Possible Files

```text
manifest.json
src/background.ts
src/sidebar/sidebar.html
src/sidebar/sidebar.ts
src/sidebar/ttsWorker.ts
src/content/contentScript.ts
src/content/highlight.ts
src/content/extractText.ts
src/shared/messages.ts
src/shared/engineState.ts
```

## Manifest Sketch

```json
{
  "manifest_version": 3,
  "name": "Screen Reader Prototype",
  "version": "0.1.0",
  "background": {
    "scripts": ["background.js"],
    "type": "module"
  },
  "sidebar_action": {
    "default_title": "Reader",
    "default_panel": "sidebar.html"
  },
  "permissions": ["activeTab", "scripting", "storage"]
}
```

## Message Flow

```text
User clicks extension button or keyboard shortcut
→ background opens sidebar
→ sidebar starts loading model
→ background injects or wakes content script
→ content script extracts sentence list
→ sidebar receives text
→ sidebar synthesizes and plays sentence queue
→ sidebar sends highlight events
→ content script updates page highlights
```

## Pros

- Works within MV3 architecture.
- Gives the extension a natural place for controls.
- Sidebar can stay open across page navigation.
- The model can remain loaded while the sidebar is open.
- Keeps the background script small and stateless.
- Easy to show loading/progress/error state to the user.
- Good fit for play/pause/next/previous navigation UI.

## Cons

- The model unloads if the user closes the sidebar.
- There may be one sidebar document per Firefox window.
- Multi-window behavior needs explicit coordination.
- Sidebar UI consumes screen space.
- Audio autoplay may still need user activation handling.
- The sidebar has no direct page DOM access, so highlighting must still happen through content scripts.

## Implementation Notes

- Put heavy TTS work in a Web Worker owned by the sidebar.
- Keep the sidebar UI responsive while the model loads.
- Store `engineReady`, `selectedVoice`, and current reading state in the sidebar and/or `storage.session`-style state if available.
- Add a visible “model loading” state.
- Build the message protocol so the sidebar can later be replaced by another engine backend.

---

# Approach 2: MV3 Dedicated Extension Tab as TTS Engine

## Summary

Open a normal extension page, such as `engine.html`, in a browser tab. This tab owns the TTS model.

```text
engine.html tab
  - loads Piper WASM/model once
  - owns queue
  - optionally shows minimal UI

content script
  - DOM extraction/highlighting

background
  - finds or opens engine tab
  - routes messages
```

The engine tab can be pinned, hidden among tabs, or presented as a small control page.

## Possible Files

```text
src/engine/engine.html
src/engine/engine.ts
src/engine/ttsWorker.ts
src/background.ts
src/content/contentScript.ts
src/shared/messages.ts
```

## Message Flow

```text
User starts reader
→ background searches for existing engine tab
→ if missing, background opens engine.html
→ engine tab loads model
→ content script sends sentence batch
→ engine tab synthesizes and plays audio
→ content script receives highlight events
```

## Pros

- Works within MV3.
- Extension tab lifetime is more explicit than background lifetime.
- Can keep one model loaded across many pages/tabs.
- Easier to debug than sidebar because it is a full page with DevTools.
- Can host richer diagnostics: queue state, model load time, memory estimate, synthesis timings.
- Does not consume sidebar space.

## Cons

- User may close the engine tab accidentally.
- A visible extra tab may feel awkward.
- Background must manage “find existing engine tab or create a new one.”
- The tab may be suspended/discarded under memory pressure depending on browser behavior.
- Requires explicit UI decisions: pinned tab, normal tab, or separate window.
- Still needs content scripts for DOM highlighting.

## Implementation Notes

- Give the page a clear title such as `Reader Engine`.
- Background can keep the engine tab id, but should re-discover it if stale.
- The engine page should publish status messages after load/reload.
- Consider a heartbeat between background and engine tab.
- If the tab disappears, stop playback state cleanly and allow reactivation.

---

# Approach 3: MV3 Detached Extension Window as TTS Engine

## Summary

Open an extension page in a small popup-style browser window. The window owns the TTS model and can also hold reader controls.

This is similar to the dedicated tab approach, but uses a separate window instead of a browser tab.

```text
reader-window.html
  - model owner
  - audio playback
  - queue manager
  - controls

background
  - opens/focuses window
  - routes messages

content script
  - text extraction/highlighting
```

## Pros

- Works within MV3.
- Avoids occupying the user’s normal tab strip.
- Can act like a small floating controller.
- Lifetime is explicit: model stays loaded while the window exists.
- Easier to debug than an invisible or background-only system.

## Cons

- Extra window management complexity.
- User may close the window.
- Different desktop environments may handle small extension windows differently.
- Can be visually intrusive.
- Requires focus/activation handling for audio playback.
- Still needs content-script DOM highlighting.

## Implementation Notes

- Use this as a variant of the `engine.html` backend.
- Keep the same `EngineClient` interface as the sidebar/tab approaches.
- Background should be able to focus an existing reader window rather than always opening a new one.
- Track the window id and page readiness state.

---

# Approach 4: Native Messaging Host with Persistent Piper Process

## Summary

Use Firefox native messaging to connect the extension to a local native process. The native process loads Piper once and stays running while connected.

```text
Firefox extension
  ↕ native messaging
native host process
  - loads Piper model
  - receives text requests
  - synthesizes speech
  - returns audio data, file paths, or stream metadata
```

Use `runtime.connectNative()` rather than one-shot `runtime.sendNativeMessage()` if the goal is to keep the host process warm.

## Possible Files

```text
extension/
  src/background.ts
  src/sidebar/sidebar.ts
  src/content/contentScript.ts
  src/shared/messages.ts
  src/backends/nativeHostClient.ts

native-host/
  reader_native_host.py
  native-host-manifest.json
  install_native_host.sh
```

## Message Flow

```text
User starts reader
→ extension opens sidebar/tab UI
→ UI or background connects to native host
→ native host loads Piper model
→ extension sends sentence text
→ native host synthesizes audio
→ extension plays audio or receives playback events
→ content script highlights text
```

## Pros

- Model can live outside Firefox.
- Can use normal native Piper installation.
- Avoids browser/WASM limitations.
- Easier to use CPU/GPU/native libraries if needed.
- Can support very large models more comfortably than in-browser WASM.
- Good for a personal/local-first tool.
- Model can remain loaded across extension page changes if the connection owner is stable.

## Cons

- Requires installing a native host manifest.
- Less portable than a pure WebExtension.
- Harder to distribute.
- Native messaging uses JSON-framed messages, not arbitrary large binary streams.
- Large audio payloads may need chunking or a side channel.
- Security boundary is more complex.
- Requires platform-specific install paths and scripts.

## Implementation Notes

- Prefer `connectNative()` for a long-lived port.
- Keep messages small.
- Avoid sending whole long WAV files in a single native message.
- Options for audio return:
  - send small base64 chunks over native messaging;
  - write temporary audio files and send paths/metadata;
  - expose a localhost WebSocket/HTTP stream and use native messaging only for startup/control.
- The native host can expose a simple protocol:
  - `loadVoice`
  - `synthesize`
  - `cancel`
  - `status`
  - `shutdown`
- The extension should detect native-host absence and show setup instructions.

---

# Approach 5: Local Companion Daemon over WebSocket or HTTP

## Summary

Run a local daemon that owns the Piper model. The extension talks to it over `localhost`, usually with WebSocket for streaming.

```text
Firefox extension
  ↕ localhost WebSocket / HTTP
reader daemon
  - model owner
  - synthesis queue
  - streaming audio endpoint
```

This overlaps with native messaging, but the transport is different. Native messaging can optionally be used only to launch or authenticate the daemon.

## Possible Files

```text
extension/
  src/backends/localDaemonClient.ts

daemon/
  server.py
  piper_engine.py
  protocol.md
  systemd-user-service.example
```

## Message Flow

```text
Daemon starts manually, via script, or via native host
→ daemon loads model
→ extension connects to ws://127.0.0.1:<port>
→ extension sends text requests
→ daemon streams audio chunks/timing events
→ content script highlights page
```

## Pros

- Best fit for streaming audio chunks.
- Avoids native messaging payload-size friction.
- Can expose diagnostics and performance metrics.
- Can be developed/tested independently from the extension.
- Can keep the model loaded even when extension UI is closed, if desired.
- Easy to prototype on Arch Linux with Python.

## Cons

- Requires a separate local service.
- More security-sensitive than pure native messaging.
- Needs authentication or random local token to prevent arbitrary local web pages from controlling it.
- Requires lifecycle management: start, stop, reconnect, crash recovery.
- Less portable for users who expect a normal browser extension.
- May need CORS and localhost permission handling.

## Implementation Notes

- Bind only to `127.0.0.1`, not `0.0.0.0`.
- Use a random auth token written to a file or passed through native messaging.
- Use WebSocket for streaming:
  - text request in;
  - audio chunks out;
  - timing/highlight events out;
  - cancel/pause/resume controls in.
- For early prototype, the daemon can generate WAV files and return object URLs or file URLs only if safe and accessible.
- For a robust implementation, stream PCM to the extension and play through `AudioContext`.

---

# Approach 6: Firefox Manifest V2 Persistent Background Page

## Summary

Use Manifest V2 and put the TTS model in a persistent background page.

```text
MV2 background page
  - loads model once
  - owns queue
  - plays audio or sends audio to UI
  - routes highlight events

content script
  - extraction/highlighting
```

## Manifest Sketch

```json
{
  "manifest_version": 2,
  "name": "Screen Reader Prototype",
  "version": "0.1.0",
  "background": {
    "scripts": ["background.js"]
  },
  "permissions": ["activeTab", "storage"]
}
```

## Pros

- Simple model ownership.
- Directly solves “load once and reuse across sentences.”
- No extra sidebar/tab/window required.
- Good for a Firefox-only personal prototype.
- Fewer moving parts than MV3 workarounds.

## Cons

- Firefox-specific direction.
- Does not align with MV3 architecture.
- Less future-compatible if the project later targets Chromium.
- Extension examples and tooling may increasingly assume MV3.
- A persistent background page can keep large memory allocated even when not reading.
- UI still needs a popup/sidebar/page if controls are desired.

## Implementation Notes

- Treat this as a separate manifest/build target from MV3.
- Keep the engine interface the same as MV3 approaches so the backend can be swapped later.
- Avoid entangling DOM extraction/highlighting with the background model owner.
- Maintain a content-script protocol similar to the MV3 options.

---

# Approach 7: Per-Tab Content Script Engine

## Summary

Load the TTS engine directly inside the content script or a page-associated worker. The model lifetime is tied to the current tab/page.

```text
content script
  - extracts text
  - loads model
  - synthesizes speech
  - highlights DOM directly
```

## Pros

- Simplest message routing.
- Direct access to DOM ranges and highlight state.
- Easy to make a minimal proof of concept.
- No separate sidebar/tab/native process needed.
- Each tab is isolated from others.

## Cons

- Reloads the model per tab or page.
- Loses model state on navigation.
- Multiple tabs can load duplicate model copies.
- Harder to share one model across the browser session.
- Heavy work in a content script can hurt page responsiveness.
- More likely to run into asset-loading and CSP details.
- Not a good fit for “load once, reuse everywhere.”

## Implementation Notes

- Useful mainly for testing extraction/highlighting plus basic synthesis.
- Move synthesis into a worker if possible.
- Keep the content-script engine behind the same `EngineClient` interface so it can be replaced.
- Do not build long-term architecture around this if model load time is a primary concern.

---

# Approach 8: MV3 Background with Fast Cold Start Only

## Summary

Keep MV3 background as the model owner anyway, but design for frequent unload/reload by making cold start as fast as possible.

```text
background event page
  - loads model on demand
  - may be unloaded by Firefox
  - reloads when needed
```

## Pros

- Minimal UI architecture.
- Conceptually simple.
- Avoids extra extension pages/windows.
- Can work acceptably if model loading becomes very fast.

## Cons

- Does not actually solve persistence.
- Model can be unloaded when the background page idles.
- Globals are unreliable for long-lived model state.
- User may see repeated startup delays.
- Hard to reason about playback if the background context disappears.
- Poor fit for large TTS models.

## Implementation Notes

- Treat as a fallback or experiment, not as a persistence strategy.
- Cache model bytes and metadata as much as possible.
- Persist current reading position so playback can recover after reload.
- Keep audio playback and queue state resilient to background restart.

---

# Comparison Table

| Approach | Model owner | Works with MV3 | Reuses model across sentences | Reuses model across tabs | Extra install | Main strength | Main weakness |
|---|---|---:|---:|---:|---:|---|---|
| Sidebar engine | Sidebar extension page | Yes | Yes, while sidebar open | Usually, with coordination | No | Natural reader UI | Sidebar can be closed; multi-window complexity |
| Engine tab | Extension tab | Yes | Yes, while tab open | Yes, with one engine tab | No | Explicit long-lived page | Extra visible tab |
| Detached engine window | Extension window | Yes | Yes, while window open | Yes, with coordination | No | Separate controller UI | Window management |
| Native messaging host | Native process | Yes | Yes, while connected | Yes, depending connection owner | Yes | Uses native Piper directly | Install/distribution complexity |
| Local daemon | Local process/server | Yes | Yes | Yes | Yes | Best streaming flexibility | Security/lifecycle complexity |
| MV2 persistent background | Persistent background page | No, MV2 only | Yes | Yes | No | Simplest Firefox-only persistence | Not MV3-aligned |
| Per-tab content engine | Content script/page worker | Yes | Yes, per page | No | No | Simple prototype | Reloads per tab/page |
| MV3 fast cold start background | MV3 background event page | Yes | Not reliably | Not reliably | No | Minimal architecture | Persistence not reliable |

---

# Backend Interface Idea

Use one engine interface and multiple implementations.

```ts
export interface TtsEngineClient {
  ensureReady(): Promise<void>;
  getStatus(): Promise<EngineStatus>;
  read(request: ReadRequest): Promise<void>;
  pause(): Promise<void>;
  resume(): Promise<void>;
  stop(): Promise<void>;
  synthesize(request: SynthesisRequest): Promise<void>;
  dispose(): Promise<void>;
}
```

Possible implementations:

```text
SidebarEngineClient
EngineTabClient
DetachedWindowEngineClient
NativeMessagingEngineClient
LocalDaemonEngineClient
Mv2BackgroundEngineClient
ContentScriptEngineClient
ColdStartBackgroundEngineClient
```

This allows Codex to scaffold the extension without baking in one final persistence choice.

---

# Suggested Repository Layout

```text
firefox-screen-reader/
  README.md
  docs/
    tts-engine-persistence-options.md
    message-protocol.md
  extension/
    manifest.mv3.json
    manifest.mv2.json
    package.json
    src/
      background/
        background.ts
        engineRegistry.ts
      content/
        contentScript.ts
        extractText.ts
        sentenceChunking.ts
        highlight.ts
        clickToStart.ts
      sidebar/
        sidebar.html
        sidebar.ts
        sidebar.css
      engine-page/
        engine.html
        engine.ts
      shared/
        messages.ts
        engineClient.ts
        readingState.ts
        audioTypes.ts
      tts/
        piperWasmEngine.ts
        synthesisQueue.ts
        timingApproximation.ts
        audioPlayback.ts
  native-host/
    README.md
    reader_native_host.py
    native-host-manifest.example.json
    install_native_host.sh
  daemon/
    README.md
    server.py
    protocol.md
```

The repository does not need to implement every backend at once. The layout only keeps room for multiple approaches.

---

# Implementation Milestones Independent of Approach

## Milestone 1: Text extraction and sentence chunking

- Inject content script.
- Extract visible readable text.
- Preserve DOM range mapping for sentences.
- Split text into sentence chunks.
- Store sentence index and DOM range.

## Milestone 2: Highlight-only playback simulation

- No real TTS yet.
- Simulate playback with timers.
- Verify sentence highlighting.
- Verify next/previous controls.
- Verify click-to-start mapping.

## Milestone 3: Engine protocol

- Define message types.
- Implement a fake TTS engine.
- Implement synthesis queue behavior.
- Implement status transitions: `loading`, `ready`, `synthesizing`, `error`.

## Milestone 4: One real TTS backend

Pick one backend implementation and connect it to the protocol.

Possible first real backends:

- sidebar Piper WASM backend;
- engine tab Piper WASM backend;
- native host backend;
- local daemon backend;
- MV2 background backend.

## Milestone 5: Audio playback and queueing

- Synthesize current sentence.
- Pre-synthesize next few sentences.
- Cancel old queue on navigation.
- Pause/resume playback.
- Stop and clear highlights.

## Milestone 6: Timing and word highlighting

- Sentence-level highlighting first.
- Approximate word-level timing second.
- Replace approximation later if backend exposes better timing.

---

# Open Design Questions

These should be decided before committing to a backend:

1. Should the extension be Firefox-only, or should Chromium compatibility matter later?
2. Is a visible sidebar/tab/window acceptable during reading?
3. Should the model survive after the reader UI is closed?
4. Should the extension work with zero native installation?
5. Is native Piper preferred over in-browser WASM Piper?
6. How large are the target voice models?
7. Is exact word timing required, or is approximate word highlighting acceptable?
8. Should multiple Firefox windows share one model instance?
9. Should speech generation continue when the active tab changes?
10. Should the project optimize for personal use first or distribution first?

---

# Testing Notes

## Extension-level tests

- Load extension temporarily via `about:debugging`.
- Verify content script injection.
- Verify sidebar/tab/window activation.
- Verify message routing.
- Verify reload recovery during development.

## Text extraction tests

Create static HTML fixtures with:

- paragraphs;
- headings;
- links;
- lists;
- nested inline elements;
- hidden elements;
- fixed headers;
- dynamic content.

Check that extracted sentence order matches visual/reading order well enough for a first prototype.

## Highlighting tests

- Sentence highlight starts and clears correctly.
- Previous sentence highlight is removed.
- Click-to-start maps to the nearest sentence.
- Page navigation clears stale state.
- CSS does not permanently mutate page styling.

## TTS queue tests

- First sentence starts after model readiness.
- Next sentence is synthesized before current sentence ends.
- Stop cancels pending synthesis.
- Next/previous sentence cancels stale audio.
- Engine crash or unload produces a recoverable error.

## Native/local-daemon tests

- Host missing.
- Host starts but model missing.
- Host crashes mid-sentence.
- Large text request.
- Cancel while synthesizing.
- Reconnect after extension reload.

---

# Notes for Codex

- Keep the TTS backend behind an interface.
- Keep DOM extraction/highlighting separate from synthesis.
- Avoid relying on MV3 background globals for model persistence.
- Make the first implementation easy to replace.
- Use fake synthesis first to test reading/highlighting flow.
- Keep state serializable where possible.
- Treat model loading, synthesis, audio playback, and highlighting as separate modules.
