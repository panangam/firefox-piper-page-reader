{
  type PlaybackState = "idle" | "loading" | "ready" | "synthesizing" | "playing" | "error";

  type StatusMessage = {
    kind: "status";
    state: PlaybackState;
    message: string;
    progress: number;
    isPlaying: boolean;
  };

  const DUMMY_MESSAGE = "This is a local Piper test from the Firefox extension.";

  const playButton = queryElement<HTMLButtonElement>("#play");
  const stopButton = queryElement<HTMLButtonElement>("#stop");
  const progress = queryElement<HTMLProgressElement>("#progress");
  const statusText = queryElement<HTMLElement>("#status");
  const messageText = queryElement<HTMLElement>("#message");

  const port = browser.runtime.connect({ name: "popup" });

  messageText.textContent = DUMMY_MESSAGE;

  playButton.addEventListener("click", () => {
    port.postMessage({ kind: "playDummy" });
  });

  stopButton.addEventListener("click", () => {
    port.postMessage({ kind: "stop" });
  });

  port.onMessage.addListener((message) => {
    const statusMessage = message as StatusMessage;
    if (statusMessage.kind !== "status") return;
    renderStatus(statusMessage);
  });

  port.onDisconnect.addListener(() => {
    playButton.disabled = true;
    stopButton.disabled = true;
    statusText.textContent = "Background disconnected";
  });

  function renderStatus(status: StatusMessage): void {
    const isBusy =
      status.state === "synthesizing" ||
      status.state === "playing";
    playButton.disabled = isBusy;
    stopButton.disabled = !status.isPlaying;
    progress.value = status.progress ?? 0;
    statusText.textContent = status.message || "Ready";
  }

  function queryElement<T extends Element>(selector: string): T {
    const element = document.querySelector<T>(selector);
    if (!element) throw new Error(`Missing required popup element: ${selector}`);
    return element;
  }
}
