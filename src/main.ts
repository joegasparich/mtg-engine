import { createAIControls } from "@ui/decisionModelControl";

const form = document.querySelector<HTMLFormElement>("#match-setup");
const players = form.elements.namedItem("players") as HTMLSelectElement;
const mode = form.elements.namedItem("mode") as HTMLSelectElement;
const modeKey = "mtg-engine.gameMode";
const countKey = "mtg-engine.playerCount";
const url = new URL(location.href);
let selectedCount = url.searchParams.get("players");
try {
    if (selectedCount !== "2" && selectedCount !== "4") selectedCount = localStorage.getItem(countKey);
    mode.value = localStorage.getItem(modeKey) === "spectate" ? "spectate" : "play";
} catch { /* Use the form defaults when storage is unavailable. */ }
players.value = selectedCount === "4" ? "4" : "2";
function rememberSetup() {
    try {
        localStorage.setItem(countKey, players.value);
        localStorage.setItem(modeKey, mode.value);
    } catch { /* Apply for this game. */ }
    if (url.searchParams.has("players") && url.searchParams.get("players") !== players.value) {
        url.searchParams.set("players", players.value);
        history.replaceState(history.state, "", url);
    }
}
players.addEventListener("change", rememberSetup);
mode.addEventListener("change", rememberSetup);
const controls = createAIControls();
form.querySelector("#ai-settings").append(...controls.labels);
form.addEventListener("submit", async event => {
    event.preventDefault();
    const button = form.querySelector("button");
    if (button.disabled) return;
    rememberSetup();
    const count = players.value === "4" ? 4 : 2;
    const botsOnly = mode.value === "spectate";
    button.disabled = true;
    button.textContent = "Starting…";
    try {
        const { startGame } = await import("@engine/root");
        await startGame(count, botsOnly, controls);
        form.parentElement.remove();
    } catch (error) {
        console.error("Could not start the game:", error);
        button.textContent = "Could not start game. Reload to retry.";
    }
});
