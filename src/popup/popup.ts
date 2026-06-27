{
  type PlaybackState =
    | "idle"
    | "loading"
    | "ready"
    | "synthesizing"
    | "playing"
    | "paused"
    | "error";

  type StatusMessage = {
    kind: "status";
    state: PlaybackState;
    message: string;
    progress: number;
    isPlaying: boolean;
  };

  const previousButton = queryElement<HTMLButtonElement>("#previous");
  const playPauseButton = queryElement<HTMLButtonElement>("#play-pause");
  const nextButton = queryElement<HTMLButtonElement>("#next");
  const stopButton = queryElement<HTMLButtonElement>("#stop");
  const progress = queryElement<HTMLProgressElement>("#progress");
  const statusText = queryElement<HTMLElement>("#status");

  const port = browser.runtime.connect({ name: "popup" });

  previousButton.addEventListener("click", () => {
    port.postMessage({ kind: "previousSentence" });
  });

  playPauseButton.addEventListener("click", () => {
    port.postMessage({ kind: "togglePlayPause" });
  });

  nextButton.addEventListener("click", () => {
    port.postMessage({ kind: "nextSentence" });
  });

  stopButton.addEventListener("click", () => {
    port.postMessage({ kind: "stopReading" });
  });

  port.onMessage.addListener((message) => {
    const statusMessage = message as StatusMessage;
    if (statusMessage.kind !== "status") return;
    renderStatus(statusMessage);
  });

  port.onDisconnect.addListener(() => {
    setControlsDisabled(true);
    statusText.textContent = "Background disconnected";
  });

  function renderStatus(status: StatusMessage): void {
    const isReaderActive =
      status.state === "synthesizing" ||
      status.state === "playing" ||
      status.state === "paused";
    const isLoading = status.state === "loading";
    const isError = status.state === "error";

    playPauseButton.textContent = status.isPlaying ? "Pause" : "Play";
    playPauseButton.setAttribute(
      "aria-label",
      status.isPlaying ? "Pause" : "Play",
    );

    previousButton.disabled = isLoading;
    playPauseButton.disabled = isLoading;
    nextButton.disabled = isLoading;
    stopButton.disabled = !isReaderActive && !isError;
    progress.value = status.progress ?? 0;
    statusText.textContent = status.message || "Ready";
  }

  function setControlsDisabled(disabled: boolean): void {
    previousButton.disabled = disabled;
    playPauseButton.disabled = disabled;
    nextButton.disabled = disabled;
    stopButton.disabled = disabled;
  }

  function queryElement<T extends Element>(selector: string): T {
    const element = document.querySelector<T>(selector);
    if (!element) throw new Error(`Missing required popup element: ${selector}`);
    return element;
  }
}
