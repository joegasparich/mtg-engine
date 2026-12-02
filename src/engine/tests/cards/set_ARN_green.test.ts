import { AbilityPart_Landwalk } from "@engine/abilities/parts/AbilityPart_Landwalk";
import playerActionManager,{ targetCandidates } from "@engine/actions/PlayerActionManager";
import { CounterKind } from "@engine/Counters";
import { GameEvent_Advance,GameEvent_DealDamage,GameEvent_GoToNextTurn,GameEvent_GoToStep,GameEvent_StepStart,ManaPaymentDecision } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import Game,{ game } from "@engine/Game";
import { ManaColour } from "@engine/mana";
import type Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { addTestCard,moveTestCard,passPriorityRound,startMainPhase,stockLibrary } from "@engine/tests/testData";
import { BasicLandType } from "~/defs";
import { cardData } from "~/index";

let player: Player;
let opponent: Player;
const event = gameEventManager.addEvent.bind(gameEventManager);
const definition = (name: string) => cardData.find(card => card.name === name);
const permanent = (name: string, owner = player) => addTestCard(definition(name), owner, owner.battlefield);
const inHand = (name: string) => addTestCard(definition(name), player, player.hand);
const upkeep = (active = player) => event(new GameEvent_StepStart(active, StepIndex.Upkeep));
const hasForestwalk = (card: ReturnType<typeof permanent>) => AbilityPart_Landwalk.hasLandwalk(card, BasicLandType.Forest);

function start() {
    for (const participant of game.players) stockLibrary(participant, 4);
    startMainPhase({ openingHandSize: 0 });
}

beforeEach(() => {
    Game.init();
    player = game.addPlayer([]);
    opponent = game.addPlayer([]);
});

test("Cyclone adds a wind counter before asking for payment and deals simultaneous damage on payment", () => {
    start();
    const cyclone = permanent("Cyclone");
    const bear = permanent("Grizzly Bears");
    const elemental = permanent("Air Elemental", opponent);
    const forest = permanent("Forest");
    upkeep();
    passPriorityRound();
    expect(cyclone.counters.get(CounterKind.Wind)).toBe(1);
    expect(game.pendingManaPaymentChoice?.cost).toBe("{G}");
    game.pendingManaPaymentChoice.submit(player, ManaPaymentDecision.Pay);
    expect(forest.tapped).toBe(true);
    expect(bear.damageTaken).toBe(1);
    expect(elemental.damageTaken).toBe(1);
    expect([player.life, opponent.life]).toEqual([19, 19]);
    expect(gameEventManager.records.batchesThisTurn.some(batch => batch
        .filter(record => record.type === GameRecordType.DamageDealt && record.source === cyclone).length === 4)).toBe(true);

    upkeep();
    player.manaPool[ManaColour.G] = 2;
    passPriorityRound();
    expect(cyclone.counters.get(CounterKind.Wind)).toBe(2);
    expect(game.pendingManaPaymentChoice?.cost).toBe("{G}{G}");
    game.pendingManaPaymentChoice.submit(player, ManaPaymentDecision.Decline);
    expect(player.graveyard.objects.map(card => card.name)).toContain("Cyclone");
    expect([player.life, opponent.life]).toEqual([19, 19]);
});

test("Erhnam Djinn targets opponents' non-Wall creatures and its forestwalk lasts until the trigger controller's next upkeep", () => {
    const third = game.addPlayer([]);
    start();
    const djinn = permanent("Erhnam Djinn");
    const own = permanent("Grizzly Bears");
    const wall = permanent("Wall of Wood", opponent);
    const first = permanent("Grizzly Bears", opponent);
    const second = permanent("Grizzly Bears", third);
    upkeep();
    const choice = game.pendingTargeter;
    expect(choice.player).toBe(player);
    expect(targetCandidates(choice)).toEqual([first, second]);
    choice.onTargeted([own]);
    choice.onTargeted([wall]);
    expect(game.pendingTargeter).toBe(choice);
    choice.onTargeted([second]);
    passPriorityRound();
    expect(hasForestwalk(second)).toBe(true);

    moveTestCard(djinn, player.graveyard);
    upkeep(opponent);
    expect(hasForestwalk(second)).toBe(true);
    upkeep(player);
    expect(hasForestwalk(second)).toBe(false);
});

test("Ghazbán Ogre requires a unique life leader twice and uses the leader on resolution", () => {
    const third = game.addPlayer([]);
    start();
    const ogre = permanent("Ghazbán Ogre");
    upkeep();
    expect(game.stack.objects).toHaveLength(0);

    opponent.life = 21;
    upkeep();
    expect(game.stack.objects).toHaveLength(1);
    third.life = 21;
    passPriorityRound();
    expect(ogre.controller).toBe(player);

    opponent.life = 22;
    upkeep();
    third.life = 23;
    passPriorityRound();
    expect(ogre.controller).toBe(third);
    expect(third.battlefield.objects).toContain(ogre);
});

test("Ifh-Bíff Efreet lets a noncontroller pay for and control its activation", () => {
    start();
    const efreet = permanent("Ifh-Bíff Efreet");
    const flyer = permanent("Air Elemental", opponent);
    const bear = permanent("Grizzly Bears", opponent);
    const forest = permanent("Forest", opponent);
    expect(playerActionManager.getCardActions(efreet, player)).toHaveLength(0);
    event(new GameEvent_Advance());
    expect(game.priorityPlayer).toBe(opponent);
    const [action] = playerActionManager.getAvailableActions(opponent).get(efreet);
    action.perform(opponent);
    expect(forest.tapped).toBe(true);
    expect(game.stack.objects.at(-1)).toMatchObject({ source: efreet, controller: opponent });
    passPriorityRound();

    expect([player.life, opponent.life]).toEqual([19, 19]);
    expect([efreet.damageTaken, flyer.damageTaken, bear.damageTaken]).toEqual([1, 1, 0]);
});

test("Metamorphosis sacrifices as a casting cost and pools one more mana than that creature's mana value", () => {
    start();
    const bears = permanent("Grizzly Bears");
    const unrelated = permanent("Erhnam Djinn", opponent);
    const meta = inHand("Metamorphosis");
    const growth = inHand("Giant Growth");
    const asp = inHand("Nafs Asp");
    permanent("Forest");
    playerActionManager.getCardActions(meta, player)[0].perform(player);
    expect(game.pendingResolutionChoice.options).toEqual([bears]);
    game.pendingResolutionChoice.submit(player, [bears]);
    expect(player.graveyard.objects.map(card => card.name)).toContain("Grizzly Bears");
    passPriorityRound();
    expect(game.pendingColourChoice.options).toHaveLength(5);
    game.pendingColourChoice.submit(player, "G");

    expect(player.manaPool[ManaColour.G]).toBe(3);
    expect(playerActionManager.getCardActions(growth, player)).toEqual([]);
    expect(growth.spellTargeter.canTarget(unrelated)).toBe(true);
    playerActionManager.getCardActions(asp, player)[0].perform(player);
    expect(game.stack.objects.at(-1)).toMatchObject({ name: "Nafs Asp" });
    expect(player.manaPool[ManaColour.G]).toBe(2);
    expect(player.spendableMana()[ManaColour.G]).toBe(0);
});

test("Nafs Asp creates independent pre-draw payments and delayed life loss even after it leaves", () => {
    start();
    const asp = permanent("Nafs Asp");
    for (let hit = 0; hit < 2; hit++) {
        event(new GameEvent_DealDamage(asp, opponent, 1));
        passPriorityRound();
    }
    moveTestCard(asp, player.graveyard);
    expect(opponent.life).toBe(18);
    event(new GameEvent_GoToNextTurn());
    event(new GameEvent_GoToStep(StepIndex.Upkeep));
    opponent.manaPool[ManaColour.G] = 2;
    const [first, second] = game.getSpecialActions(opponent);
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    game.takeSpecialAction(opponent, first);
    expect(game.getSpecialActions(opponent)).toEqual([second]);
    expect(opponent.manaPool[ManaColour.G]).toBe(1);
    expect(game.stack.objects).toHaveLength(0);

    event(new GameEvent_GoToStep(StepIndex.Draw));
    expect(game.getSpecialActions(opponent)).toHaveLength(0);
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    expect(opponent.life).toBe(17);
    expect(gameEventManager.records.thisTurn(GameRecordType.DamageDealt)).toHaveLength(0);
});
