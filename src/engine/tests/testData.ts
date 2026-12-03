import Card from "@engine/Card";
import { GameEvent_Advance,GameEvent_ChangeCardZone,GameEvent_DrawCards,GameEvent_GoToStep } from "@engine/events";
import gameEventManager,{ type EventCheck } from "@engine/events/GameEventManager";
import { game } from "@engine/Game";
import { CardObject } from "@engine/GameObject";
import type Player from "@engine/Player";
import type { Zone } from "@engine/Zone";
import { StepIndex } from "@engine/Step";
import type { CardDef } from "~/defs";
import { cardData } from "~/index";

export const FOREST = cardData.findIndex(c => c.name == "Forest");
export const MOUNTAIN = cardData.findIndex(c => c.name == "Mountain");
export const GRIZZLY_BEARS = cardData.findIndex(c => c.name == "Grizzly Bears");
export const MONS_GOBLIN_RAIDERS = cardData.findIndex(c => c.name == "Mons's Goblin Raiders");
export const AIR_ELEMENTAL = cardData.findIndex(c => c.name == "Air Elemental");
export const ANCESTRAL_RECALL = cardData.findIndex(c => c.name == "Ancestral Recall");

export const BASIC_DECK = [FOREST, FOREST, FOREST, FOREST, FOREST, FOREST, GRIZZLY_BEARS, GRIZZLY_BEARS, GRIZZLY_BEARS, GRIZZLY_BEARS, GRIZZLY_BEARS, GRIZZLY_BEARS];

export function stockLibrary(player: Player, count = 1) {
    return Array.from({ length: count }, () => addTestCard(cardData[FOREST], player, player.library));
}

export function startTestGame({ openingHandSize = 7, allowAutoSkip = false, startingSeat }: Partial<Parameters<typeof game.startGame>[0]> & { openingHandSize?: number } = {}) {
    // Supply an opponent for single-player board fixtures so the first turn follows duel rules.
    if (game.players.length === 1 && !game.players[0].library.objects.length) game.addPlayer([]);
    // Board fixtures supply their own hands. Deal only the opening cards supplied in each library.
    const dealOpeningHands = (check: EventCheck) => {
        for (const event of [...check.events]) {
            if (event instanceof GameEvent_DrawCards && !event.effect && event.count === 7) {
                const count = Math.min(openingHandSize, event.player.library.objects.length);
                if (count < 7) check.replace(event, new GameEvent_DrawCards(event.player, count));
            }
        }
    };
    gameEventManager.onCheck(dealOpeningHands);
    try {
        game.startGame({ allowAutoSkip, startingSeat });
    } finally {
        gameEventManager.offCheck(dealOpeningHands);
    }
}

export function startMainPhase(options?: Parameters<typeof startTestGame>[0]) {
    startTestGame(options);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));
}

export function passPriorityRound() {
    for (let count = 0; count < game.remainingPlayers.length; count++) {
        expect(game.priorityPlayer).toBeTruthy();
        gameEventManager.addEvent(new GameEvent_Advance());
    }
}

export function chooseTriggerOrder() {
    let choice = game.pendingOptionChoice;
    expect(choice?.sourceName).toBe("Triggered abilities");
    while (choice?.sourceName === "Triggered abilities") {
        choice.submit(choice.player, 0);
        choice = game.pendingOptionChoice;
    }
}

export function chooseEarliestTimestamps(player: Player, ...cards: CardObject[]) {
    for (const card of cards) {
        const choice = game.pendingResolutionChoice;
        expect(choice?.sourceName).toBe("Simultaneous timestamps");
        expect(choice.player).toBe(player);
        expect(choice.options).toContain(card);
        expect(new Set(choice.options).size).toBe(choice.options.length);
        choice.submit(player, [card]);
    }
}

export function keepGraveyardOrder(player: Player) {
    let choice = game.pendingResolutionChoice;
    expect(choice?.sourceName).toBe("Graveyard order");
    expect(choice.player).toBe(player);
    while (choice?.sourceName === "Graveyard order" && choice.player === player) {
        choice.submit(player, [choice.options[0]]);
        expect(game.pendingResolutionChoice).not.toBe(choice);
        choice = game.pendingResolutionChoice;
    }
}

export function moveTestCard<T extends CardObject>(object: CardObject, zone: Zone<T>): T {
    const event = new GameEvent_ChangeCardZone(object, zone);
    gameEventManager.addEvent(event);
    return event.newObject as T;
}

export function addTestCard<T extends CardObject>(def: CardDef, owner: Player, zone: Zone<T>): T {
    return moveTestCard(new CardObject(new Card(def, owner)), zone);
}
