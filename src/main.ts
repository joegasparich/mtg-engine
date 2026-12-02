import { enclosingSubgameBoard } from "@ui/subgameBoard";
import { type DeckList,DeckSet,deckSets } from "~/decks/deckCollections";
import { chooseCommanderDecks,chooseStartingDecks } from "@engine/playtestDecks";
import { elderDragonDecks } from "~/decks/elderDragons";
import { AIMode } from "~/ai/decisionModel.mjs";
import { quickTestDeck } from "~/decks/quickTest";
import { createAIControls } from "@ui/decisionModelControl";
import { selectPreference } from "@ui/selectPreference";
import { assignBotPersonalities,type BotPersonality } from "~/ai/botPersonalities";
import { draftSeatCount } from "~/draft/formats";
import { createDraftPackPicker } from "@ui/draftPackPicker";

enum MatchFormat {
    DeckCollection = "deck-collection",
    Draft = "draft",
    Commander = "commander",
}

const form = document.querySelector<HTMLFormElement>("#match-setup");
const players = form.elements.namedItem("players") as HTMLSelectElement;
const mode = form.elements.namedItem("mode") as HTMLSelectElement;
const botChat = form.elements.namedItem("botChat") as HTMLInputElement;
const format = form.elements.namedItem("format") as HTMLSelectElement;
const deckSet = form.elements.namedItem("deckSet") as HTMLSelectElement;
const draftPacks = form.querySelector<HTMLFieldSetElement>("#draft-packs");
const commander = form.elements.namedItem("commander") as HTMLSelectElement;
const getFormat = selectPreference(format, "mtg-engine.format",
    [["Deck collection", MatchFormat.DeckCollection], ["Booster Draft", MatchFormat.Draft], ["Commander (EDH)", MatchFormat.Commander]],
    MatchFormat.DeckCollection);
const randomCommander = "random";
const getCommander = selectPreference(commander, "mtg-engine.commander",
    [["Random", randomCommander], ...elderDragonDecks.map(({ commander }): [string, string] => [commander, commander])], randomCommander);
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
        if (getFormat() === MatchFormat.DeckCollection) localStorage.setItem(countKey, players.value);
        localStorage.setItem(modeKey, mode.value);
        localStorage.setItem(botChatKey, String(botChat.checked));
    } catch { /* Apply for this game. */ }
    if (getFormat() === MatchFormat.DeckCollection && url.searchParams.has("players") && url.searchParams.get("players") !== players.value) {
        url.searchParams.set("players", players.value);
        history.replaceState(history.state, "", url);
    }
}
players.addEventListener("change", rememberSetup);
function displayBotChat() {
    botChat.disabled = mode.value !== "spectate";
}
mode.addEventListener("change", () => {
    displayBotChat();
    rememberSetup();
});
displayBotChat();
botChat.addEventListener("change", rememberSetup);
const controls = createAIControls();
form.querySelector("#ai-settings").append(...controls.labels);
const startButton = form.elements.namedItem("startGame") as HTMLButtonElement;
const quickTestButton = form.elements.namedItem("quickTest") as HTMLButtonElement;
let starting = false;
const getDraftPacks = createDraftPackPicker(draftPacks, updateStartButton);
function updateStartButton() {
    startButton.disabled = starting || (getFormat() === MatchFormat.Draft && getDraftPacks().length === 0);
}
function displayFormat() {
    const drafting = getFormat() === MatchFormat.Draft;
    const commanding = getFormat() === MatchFormat.Commander;
    for (const field of [players, deckSet]) {
        field.disabled = drafting || commanding;
        field.parentElement.hidden = field.disabled;
    }
    draftPacks.hidden = !drafting;
    commander.disabled = !commanding || mode.value === "spectate";
    commander.parentElement.hidden = commander.disabled;
    if (!starting) startButton.textContent = drafting ? "Start four-player draft" : commanding ? "Start four-player Commander" : "Start game";
    updateStartButton();
}
format.addEventListener("change", displayFormat);
mode.addEventListener("change", displayFormat);
displayFormat();

form.addEventListener("submit", async event => {
    event.preventDefault();
    if (starting) return;
    const quickTest = event.submitter === quickTestButton;
    const drafting = !quickTest && getFormat() === MatchFormat.Draft;
    const rounds = drafting ? [...getDraftPacks()] : [];
    if (drafting && !rounds.length) return;
    const commanding = !quickTest && getFormat() === MatchFormat.Commander;
    const button = quickTest ? quickTestButton : startButton;
    starting = draftPacks.disabled = quickTestButton.disabled = true;
    updateStartButton();
    button.textContent = "Starting…";
    const count = players.value === "4" ? 4 : 2;
    const botsOnly = !quickTest && mode.value === "spectate";
    const botChatEnabled = botsOnly && botChat.checked;
    if (quickTest) controls.setMode(AIMode.Decisions);
    else rememberSetup();
    let draftPanel: HTMLElement;
    try {
        const setup = form.parentElement;
        // Load the game before a long draft so a dev-server edit cannot mix module versions at handoff.
        const { startGame } = await import("@engine/root");
        if (commanding) {
            const { GameVariant } = await import("@engine/Game");
            const decks = chooseCommanderDecks(botsOnly ? undefined : getCommander());
            await startGame({ variant: GameVariant.Commander, decks, botsOnly, botChatEnabled }, controls);
            setup.remove();
            return;
        }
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
            decks = await runDraft(draftPanel, rounds,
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
