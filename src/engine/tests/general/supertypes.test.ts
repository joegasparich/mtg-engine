import { CopyUtility } from "@engine/CopyUtility";
import { GameEvent_ChangeCardZone } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { addTestCard } from "@engine/tests/testData";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { CardSupertype,CardType,type CardDef } from "~/defs";

const definition = (name: string, supertype?: CardSupertype): CardDef => ({
    name, types: [CardType.Enchantment], supertypes: supertype && [supertype], cost: "{1}",
    abilities: [], power: 0, toughness: 0, image_url: "", artist: "",
});

test("the legend rule applies per controller and lets that player keep either copy", () => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const legend = definition("Legend", CardSupertype.Legendary);
    const first = addTestCard(legend, player, player.battlefield);
    const otherPlayer = addTestCard(legend, opponent, opponent.battlefield);
    const ordinary = addTestCard(definition("Legend"), player, player.battlefield);
    const second = addTestCard(legend, player, player.battlefield);

    const choice = game.pendingResolutionChoice;
    expect(choice).toMatchObject({ player, options: [first, second] });
    choice.submit(player, [second]);
    expect(first.retired).toBe(true);
    expect(player.graveyard.objects.map(card => card.card)).toEqual([first.card]);
    expect(player.battlefield.objects).toEqual([ordinary, second]);
    expect(opponent.battlefield.objects).toEqual([otherPlayer]);
});

test("the world rule keeps the latest world permanent across controllers", () => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const first = addTestCard(definition("First world", CardSupertype.World), player, player.battlefield);
    const newest = addTestCard(definition("New world", CardSupertype.World), opponent, opponent.battlefield);

    expect(first.retired).toBe(true);
    expect(player.graveyard.objects[0].card).toBe(first.card);
    expect(opponent.battlefield.objects).toEqual([newest]);
});

test("legend choices follow turn order and the departures commit together", () => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const legend = definition("Shared name", CardSupertype.Legendary);
    const first = addTestCard(legend, player, player.battlefield);
    const second = addTestCard(legend, opponent, opponent.battlefield);
    const newFirst = addTestCard(legend, player, player.hand);
    const newSecond = addTestCard(legend, opponent, opponent.hand);
    const arrivals = [new GameEvent_ChangeCardZone(newFirst, player.battlefield),
        new GameEvent_ChangeCardZone(newSecond, opponent.battlefield)];
    gameEventManager.performSimultaneous(arrivals);
    game.checkState();

    expect(game.pendingResolutionChoice.player.id).toBe(player.id);
    game.pendingResolutionChoice.submit(player, [first]);
    expect(player.battlefield.objects).toHaveLength(2);
    expect(game.pendingResolutionChoice.player.id).toBe(opponent.id);
    expect(game.pendingResolutionChoice).toMatchObject({ earlierChoices: [{ player, cards: [first] }] });
    game.pendingResolutionChoice.submit(opponent, [arrivals[1].newObject]);
    expect(player.battlefield.objects).toEqual([first]);
    expect(opponent.battlefield.objects).toEqual([arrivals[1].newObject]);
    expect(second.retired).toBe(true);
});

test("world permanents entering simultaneously tie even when the game orders layer timestamps", () => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const older = addTestCard(definition("Old world", CardSupertype.World), opponent, opponent.battlefield);
    const first = addTestCard(definition("First world", CardSupertype.World), player, player.hand);
    const second = addTestCard(definition("Second world", CardSupertype.World), player, player.hand);
    const arrivals = [first, second].map(card => new GameEvent_ChangeCardZone(card, player.battlefield));
    gameEventManager.performSimultaneous(arrivals);
    expect(game.pendingResolutionChoice?.sourceName).toBe("Simultaneous timestamps");
    game.pendingResolutionChoice.submit(player, [first]);

    expect(arrivals[0].newObject.timestamp).not.toBe(arrivals[1].newObject.timestamp);
    expect(player.battlefield.objects).toEqual([]);
    expect(opponent.battlefield.objects).toEqual([]);
    expect(player.graveyard.objects.map(card => card.name).sort()).toEqual([first.name, second.name]);
    expect(opponent.graveyard.objects[0].card).toBe(older.card);
});

test("supertypes are copiable and becoming a world starts a new world duration", () => {
    Game.init();
    const player = game.addPlayer([]);
    game.addPlayer([]);
    const candidate = addTestCard(definition("Candidate"), player, player.battlefield);
    const original = addTestCard(definition("Copy me", CardSupertype.World), player, player.battlefield);
    CopyUtility.becomeCopyOf(candidate, original);
    game.checkState();

    expect(matchesCardPredicate(candidate, { cardSupertype: CardSupertype.World })).toBe(true);
    expect(player.battlefield.objects).toEqual([candidate]);
    expect(player.graveyard.objects[0].card).toBe(original.card);
});
