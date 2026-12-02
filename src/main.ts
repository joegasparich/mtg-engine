import { DeckSet,deckSets,DeckStyle } from "~/decks/deckCollections";
import { createAIControls } from "@ui/decisionModelControl";
import { selectPreference } from "@ui/selectPreference";

const form = document.querySelector<HTMLFormElement>("#match-setup");
const players = form.elements.namedItem("players") as HTMLSelectElement;
const mode = form.elements.namedItem("mode") as HTMLSelectElement;
const botChat = form.elements.namedItem("botChat") as HTMLInputElement;
const getDeckSet = selectPreference(form.elements.namedItem("deckSet") as HTMLSelectElement, "mtg-engine.deckSet",
    Object.values(DeckSet).map(set => [deckSets[set].label, set]), DeckSet.AlphaBeta);
const getDeckStyle = selectPreference(form.elements.namedItem("deckStyle") as HTMLSelectElement, "mtg-engine.deckStyle",
    Object.values(DeckStyle).map(style => [style, style]), DeckStyle.Archetypes);
const modeKey = "mtg-engine.gameMode";
const countKey = "mtg-engine.playerCount";
const botChatKey = "mtg-engine.botChat";
const url = new URL(location.href);
let selectedCount = url.searchParams.get("players");
try {
    if (selectedCount !== "2" && selectedCount !== "4") selectedCount = localStorage.getItem(countKey);
    mode.value = localStorage.getItem(modeKey) === "spectate" ? "spectate" : "play";
    botChat.checked = localStorage.getItem(botChatKey) !== "false";
} catch { /* Use the form defaults when storage is unavailable. */ }
players.value = selectedCount === "4" ? "4" : "2";
function rememberSetup() {
    try {
        localStorage.setItem(countKey, players.value);
        localStorage.setItem(modeKey, mode.value);
        localStorage.setItem(botChatKey, String(botChat.checked));
    } catch { /* Apply for this game. */ }
    if (url.searchParams.has("players") && url.searchParams.get("players") !== players.value) {
        url.searchParams.set("players", players.value);
        history.replaceState(history.state, "", url);
    }
}
players.addEventListener("change", rememberSetup);
mode.addEventListener("change", rememberSetup);
botChat.addEventListener("change", rememberSetup);
const controls = createAIControls();
form.querySelector("#ai-settings").append(...controls.labels);
form.addEventListener("submit", async event => {
    event.preventDefault();
    const button = form.querySelector("button");
    if (button.disabled) return;
    rememberSetup();
    const count = players.value === "4" ? 4 : 2;
    const botsOnly = mode.value === "spectate";
    const deckSet = getDeckSet();
    const deckStyle = getDeckStyle();
    button.disabled = true;
    button.textContent = "Starting…";
    try {
        const { startGame } = await import("@engine/root");
        await startGame({ count, botsOnly, botChatEnabled: botChat.checked, deckSet, deckStyle }, controls);
        form.parentElement.remove();
    } catch (error) {
        console.error("Could not start the game:", error);
        button.textContent = "Could not start game. Reload to retry.";
    }
});
