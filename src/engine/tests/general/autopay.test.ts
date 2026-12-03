import { PlayerActions } from "@engine/actions";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { GameEvent_CheckManaCost,ManaCostAction } from "@engine/events/GameEvent_CheckManaCost";
import gameEventManager,{ type EventCheck } from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { ManaColour,ManaUtility } from "@engine/mana";
import Player from "@engine/Player";
import { addTestCard,FOREST,GRIZZLY_BEARS,MONS_GOBLIN_RAIDERS,MOUNTAIN,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";

let player: Player;

beforeEach(async () => {
    Game.init();
    game.players.length = 0;
    player = game.addPlayer([]);
    startMainPhase();
});

test("an available Mountain can pay for a red spell", () => {
    addTestCard(cardData[MOUNTAIN], player, player.battlefield);

    const goblins = addTestCard(cardData[MONS_GOBLIN_RAIDERS], player, player.hand);

    const affordable = playerActionManager.canPayForSpell(goblins, player);
    expect(affordable).toBe(true);
});

test("a spell is unaffordable with no mana sources", () => {
    const goblins = addTestCard(cardData[MONS_GOBLIN_RAIDERS], player, player.hand);

    const affordable = playerActionManager.canPayForSpell(goblins, player);
    expect(affordable).toBe(false);
});

test("autoPay should tap mountain", () => {
    const mountain = addTestCard(cardData[MOUNTAIN], player, player.battlefield);

    const goblins = addTestCard(cardData[MONS_GOBLIN_RAIDERS], player, player.hand);

    expect(mountain.tapped).toBe(false);
    playerActionManager.autoPay(goblins, player);
    expect(mountain.tapped).toBe(true);
});

test("playing a spell can use mana produced immediately by autopay", () => {
    const mountain = addTestCard(cardData[MOUNTAIN], player, player.battlefield);
    const goblins = addTestCard(cardData[MONS_GOBLIN_RAIDERS], player, player.hand);

    new PlayerActions.PlayCard(goblins).perform(player);
    passPriorityRound();

    expect(mountain.tapped).toBe(true);
    expect(player.manaPool[ManaColour.R]).toBe(0);
    expect(player.battlefield.objects.map(object => object.card)).toContain(goblins.card);
});

test("autopay follows summoning sickness when counting creatures that tap for a choice of colours", () => {
    const birds = addTestCard(cardData.find(card => card.name === "Birds of Paradise"), player, player.battlefield);
    const goblins = addTestCard(cardData[MONS_GOBLIN_RAIDERS], player, player.hand);

    expect(playerActionManager.canPayForSpell(goblins, player)).toBe(false);
    expect(birds.tapped).toBe(false);
});

test("the playability highlight counts each untapped land once", () => {
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
    const forest = addTestCard(cardData[FOREST], player, player.battlefield);

    const pool = player.manaPool;
    expect(playerActionManager.getAvailableActions(player).has(bears)).toBe(false);
    expect(playerActionManager.getCardActions(bears, player)).toHaveLength(0);
    expect(player.manaPool).toBe(pool);
    expect(pool).toEqual([0, 0, 0, 0, 0, 0]);

    const secondForest = addTestCard(cardData[FOREST], player, player.battlefield);

    const [action] = playerActionManager.getAvailableActions(player).get(bears);
    action.perform(player);
    passPriorityRound();
    expect(player.battlefield.objects.map(object => object.card)).toContain(bears.card);
    expect(forest.tapped).toBe(true);
    expect(secondForest.tapped).toBe(true);
});

test("autoPay uses existing mana in pool first", () => {
    const mountain = addTestCard(cardData[MOUNTAIN], player, player.battlefield);

    const goblins = addTestCard(cardData[MONS_GOBLIN_RAIDERS], player, player.hand);

    ManaUtility.addMana(player.manaPool, [0, 0, 0, 1, 0, 0]);

    expect(mountain.tapped).toBe(false);
    playerActionManager.autoPay(goblins, player);
    expect(mountain.tapped).toBe(false);
});

test("autoPay uses existing mana and land", () => {
    const forest = addTestCard(cardData[FOREST], player, player.battlefield);

    const grizzlyBears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);

    ManaUtility.addMana(player.manaPool, [0, 0, 0, 0, 0, 1]);

    const affordable = playerActionManager.canPayForSpell(grizzlyBears, player);
    expect(affordable).toBe(true);

    expect(forest.tapped).toBe(false);
    playerActionManager.autoPay(grizzlyBears, player);
    expect(forest.tapped).toBe(true);
});

test("infinite mana enables spells without spending mana or tapping lands, and can be turned off", () => {
    const forest = addTestCard(cardData[FOREST], player, player.battlefield);
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
    const another = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
    expect(game.infiniteMana).toBe(false);
    expect(playerActionManager.getAvailableActions(player).has(bears)).toBe(false);

    game.infiniteMana = true;
    expect(playerActionManager.getAvailableActions(player).has(bears)).toBe(true);
    player.manaPool[ManaColour.R] = 1;
    new PlayerActions.PlayCard(bears).perform(player);
    passPriorityRound();
    expect(player.battlefield.objects.map(object => object.card)).toContain(bears.card);
    expect(forest.tapped).toBe(false);
    expect(player.manaPool[ManaColour.R]).toBe(1);

    game.infiniteMana = false;
    player.manaPool[ManaColour.R] = 0;
    expect(playerActionManager.getAvailableActions(player).has(another)).toBe(false);
    new PlayerActions.PlayCard(another).perform(player);
    expect(another.zone).toBe(player.hand);
});

test("the casting cost stays locked if producing mana ends a cost increase", () => {
    const mountain = addTestCard(cardData[MOUNTAIN], player, player.battlefield);
    const goblins = addTestCard(cardData[MONS_GOBLIN_RAIDERS], player, player.hand);
    const increase = ({ events }: EventCheck) => {
        for (const event of events) {
            if (event instanceof GameEvent_CheckManaCost && event.action === ManaCostAction.CastSpell && !mountain.tapped)
                event.cost[ManaColour.Generic] += 2;
        }
    };
    gameEventManager.onCheck(increase);
    try {
        player.manaPool[ManaColour.Colourless] = 1;
        expect(playerActionManager.getCardActions(goblins, player)).toEqual([]);
        new PlayerActions.PlayCard(goblins).perform(player);
        expect(mountain.tapped).toBe(false);
        player.manaPool[ManaColour.Colourless]++;
        playerActionManager.getCardActions(goblins, player)[0].perform(player);
        expect(mountain.tapped).toBe(true);
        expect(player.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        expect(game.stack.objects).toHaveLength(1);
    } finally {
        gameEventManager.offCheck(increase);
    }
});
