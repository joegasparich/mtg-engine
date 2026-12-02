import { enclosingSubgameBoard } from "@ui/subgameBoard";
import { type DeckList,DeckSet,deckSets } from "~/decks/deckCollections";
import { chooseStartingDecks } from "@engine/playtestDecks";
import { AIMode } from "~/ai/decisionModel.mjs";
import { quickTestDeck } from "~/decks/quickTest";
import { createAIControls } from "@ui/decisionModelControl";
import { selectPreference } from "@ui/selectPreference";
import { assignBotPersonalities,type BotPersonality } from "~/ai/botPersonalities";
import { DraftFormat,draftFormats,draftSeatCount } from "~/draft/formats";

enum MatchFormat {
    DeckCollection = "deck-collection",
    Draft = "draft",
}

const form = document.querySelector<HTMLFormElement>("#match-setup");
const players = form.elements.namedItem("players") as HTMLSelectElement;
const mode = form.elements.namedItem("mode") as HTMLSelectElement;
const botChat = form.elements.namedItem("botChat") as HTMLInputElement;
const format = form.elements.namedItem("format") as HTMLSelectElement;
const deckSet = form.elements.namedItem("deckSet") as HTMLSelectElement;
const draftFormat = form.elements.namedItem("draftFormat") as HTMLSelectElement;
const getFormat = selectPreference(format, "mtg-engine.format",
    [["Deck collection", MatchFormat.DeckCollection], ["Booster Draft", MatchFormat.Draft]], MatchFormat.DeckCollection);
const getDraftFormat = selectPreference(draftFormat, "mtg-engine.draftFormat",
    Object.values(DraftFormat).map(id => [draftFormats[id].label, id]), DraftFormat.BetaArabianNights);
const getDeckSet = selectPreference(deckSet, "mtg-engine.deckSet",
    Object.values(DeckSet).map(set => [deckSets[set].label, set]), DeckSet.AlphaBeta);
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
const startButton = form.elements.namedItem("startGame") as HTMLButtonElement;
const quickTestButton = form.elements.namedItem("quickTest") as HTMLButtonElement;
function displayFormat() {
    const drafting = getFormat() === MatchFormat.Draft;
    players.disabled = drafting;
    for (const field of [players, deckSet]) field.parentElement.hidden = drafting;
    draftFormat.parentElement.hidden = !drafting;
    startButton.textContent = drafting ? "Start four-player draft" : "Start game";
}
format.addEventListener("change", displayFormat);
displayFormat();

form.addEventListener("submit", async event => {
    event.preventDefault();
    if (startButton.disabled) return;
    const quickTest = event.submitter === quickTestButton;
    const drafting = !quickTest && getFormat() === MatchFormat.Draft;
    const button = quickTest ? quickTestButton : startButton;
    startButton.disabled = quickTestButton.disabled = true;
    button.textContent = "Starting…";
    const count = players.value === "4" ? 4 : 2;
    const botsOnly = !quickTest && mode.value === "spectate";
    const botChatEnabled = botChat.checked;
    if (quickTest) controls.setMode(AIMode.Decisions);
    else rememberSetup();
    let draftPanel: HTMLElement;
    try {
        const setup = form.parentElement;
        // Load the game before a long draft so a dev-server edit cannot mix module versions at handoff.
        const { startGame } = await import("@engine/root");
        let decks: DeckList[];
        let personalities: ReadonlyMap<number, BotPersonality>;
        if (drafting) {
            const { runDraft } = await import("@ui/draftTable");
            const seats = Array.from({ length: draftSeatCount }, (_, seat) => seat);
            personalities = assignBotPersonalities(botsOnly ? seats : seats.slice(1));
            draftPanel = document.createElement("section");
            draftPanel.className = "draft-table";
            setup.append(draftPanel);
            form.hidden = true;
            decks = await runDraft(draftPanel, draftFormats[getDraftFormat()].packs,
                seats.map(seat => personalities.get(seat)?.name ?? "You"), !botsOnly, controls.getResponsesModel);
        } else {
            decks = quickTest ? [quickTestDeck, quickTestDeck] : chooseStartingDecks(count, getDeckSet());
        }
        await startGame({ decks, botsOnly, botChatEnabled, personalities }, controls);
        setup.remove();
    } catch (error) {
        console.error("Could not start the game:", error);
        if (draftPanel) {
            draftPanel.remove();
            form.hidden = false;
        }
        button.textContent = "Could not start game. Reload to retry.";
    }
});

const subgame = enclosingSubgameBoard();
if (subgame) {
    controls.setMode(subgame.mode);
    form.hidden = true;
    import("@engine/root").then(async ({ startGame }) => {
        await startGame(subgame, controls);
        form.parentElement.remove();
    }).catch(error => {
        console.error("Could not start the subgame", error);
        const retry = document.createElement("button");
        retry.textContent = "Retry loading subgame";
        retry.onclick = () => location.reload();
        form.parentElement.replaceChildren(retry);
    });
}
