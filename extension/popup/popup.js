const DUMMY_MESSAGE = "This is a local Piper test from the Firefox extension.";

const playButton = document.querySelector("#play");
const stopButton = document.querySelector("#stop");
const progress = document.querySelector("#progress");
const statusText = document.querySelector("#status");
const messageText = document.querySelector("#message");

const port = browser.runtime.connect({ name: "popup" });

messageText.textContent = DUMMY_MESSAGE;

playButton.addEventListener("click", () => {
  port.postMessage({ kind: "playDummy" });
});

stopButton.addEventListener("click", () => {
  port.postMessage({ kind: "stop" });
});

port.onMessage.addListener((message) => {
  if (message.kind !== "status") return;
  renderStatus(message);
});

port.onDisconnect.addListener(() => {
  playButton.disabled = true;
  stopButton.disabled = true;
  statusText.textContent = "Background disconnected";
});

function renderStatus(status) {
  const isBusy =
    status.state === "synthesizing" ||
    status.state === "playing";
  playButton.disabled = isBusy;
  stopButton.disabled = !status.isPlaying;
  progress.value = status.progress ?? 0;
  statusText.textContent = status.message || "Ready";
}
