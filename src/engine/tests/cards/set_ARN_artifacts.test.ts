import playerActionManager,{ targetCandidates } from "@engine/actions/PlayerActionManager";
import { CardKind } from "@engine/Card";
import { CounterKind,CounterOperation } from "@engine/Counters";
import {
    GameEvent_ChangeCardZone,GameEvent_ChangeCounters,GameEvent_Cleanup,GameEvent_DealDamage,
    GameEvent_DestroyPermanent,GameEvent_DrawCard,GameEvent_DrawCards,GameEvent_SacrificePermanent,ResolutionChoiceKind,
} from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import { CardChoicePresentation,CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { GameRecordType } from "@engine/events/GameRecord";
import Game,{ game } from "@engine/Game";
import type { Permanent } from "@engine/GameObject";
import { ManaColour } from "@engine/mana";
import type Player from "@engine/Player";
import { addTestCard,moveTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { CardType,Keyword } from "~/defs";
import { cardData } from "~/index";

let player: Player;
let opponent: Player;

const event = gameEventManager.addEvent.bind(gameEventManager);
const definition = (name: string) => cardData.find(card => card.name === name);
const permanent = (name: string, owner = player) => addTestCard(definition(name), owner, owner.battlefield);
const libraryCard = (name: string, owner = player) => addTestCard(definition(name), owner, owner.library);
const actions = (source: Permanent) => playerActionManager.getCardActions(source, player);

function resolveLamp(lamp: Permanent, x: number) {
    actions(lamp)[0].perform(player);
    expect(game.pendingXChoice).toMatchObject({ min: 1 });
    game.pendingXChoice.submit(player, x);
    expect(lamp.tapped).toBe(true);
    passPriorityRound();
}

function attachAura(name: string, host: Permanent) {
    const aura = addTestCard(definition(name), opponent, opponent.hand);
    const move = new GameEvent_ChangeCardZone(aura, opponent.battlefield, { attachedTo: host });
    event(move);
    return move.newObject;
}

function pyramidsMode(pyramids: Permanent, mode: number) {
    actions(pyramids)[0].perform(player);
    const choice = game.currentDecision(player);
    expect(choice).toMatchObject({ choiceKind: ResolutionChoiceKind.Mode });
    expect(game.submitDecision(player, choice.id, mode)).toBe(true);
    return game.pendingTargeter;
}

beforeEach(() => {
    Game.init();
    player = game.addPlayer([]);
    opponent = game.addPlayer([]);
    startMainPhase();
});

test("Aladdin's Lamp privately selects a card, bottoms the rest, and only replaces one draw", () => {
    const lamp = permanent("Aladdin's Lamp");
    expect(actions(lamp)).toEqual([]);
    player.manaPool[ManaColour.Colourless] = 3;
    resolveLamp(lamp, 3);
    expect(player.manaPool[ManaColour.Colourless]).toBe(0);
    event(new GameEvent_DestroyPermanent(lamp));

    const untouched = libraryCard("Forest");
    const chosen = libraryCard("Island");
    const other = libraryCard("Mountain");
    const top = libraryCard("Plains");
    const draw = new GameEvent_DrawCards(player, 2);
    event(draw);

    const choice = game.pendingResolutionChoice;
    expect(choice.options).toEqual([top, other, chosen]);
    expect(game.currentDecision(opponent)).toBeNull();
    const random = vi.spyOn(Math, "random").mockReturnValueOnce(0);
    try {
        choice.submit(player, [chosen]);
    } finally {
        random.mockRestore();
    }

    expect(player.hand.objects.map(card => card.card)).toEqual([chosen.card, untouched.card]);
    expect(player.library.objects).toEqual([top, other]);
    expect(draw.drawnCards.map(card => card.card)).toEqual([untouched.card]);
    expect(gameEventManager.records.thisTurn(GameRecordType.CardDrawn).map(record => record.card.card))
        .toEqual([chosen.card, untouched.card]);
    expect(gameEventManager.records.thisTurn(GameRecordType.CardRevealed)).toHaveLength(0);
});

test("Aladdin's Lamp effects can replace each other's draws in the chosen order", () => {
    const first = permanent("Aladdin's Lamp");
    const second = permanent("Aladdin's Lamp");
    player.manaPool[ManaColour.Colourless] = 4;
    resolveLamp(first, 2);
    resolveLamp(second, 2);
    const bottom = libraryCard("Forest");
    const middle = libraryCard("Island");
    const top = libraryCard("Mountain");

    event(new GameEvent_DrawCard(player));
    const order = game.pendingReplacementChoice;
    if (order?.kind !== ResolutionChoiceKind.ReplacementOrder) throw new Error("Expected a replacement choice");
    order.submit(player, 0);
    expect(game.pendingResolutionChoice.options).toEqual([top, middle]);
    game.pendingResolutionChoice.submit(player, [middle]);
    expect(game.pendingResolutionChoice.options).toEqual([middle, bottom]);
    game.pendingResolutionChoice.submit(player, [bottom]);

    expect(player.hand.objects.map(card => card.card)).toEqual([bottom.card]);
    expect(player.library.objects).toEqual([middle, top]);
});

test("Aladdin's Lamp expires in cleanup if the player did not draw", () => {
    const lamp = permanent("Aladdin's Lamp");
    player.manaPool[ManaColour.Colourless] = 2;
    resolveLamp(lamp, 2);
    libraryCard("Forest");
    const top = libraryCard("Island");

    event(new GameEvent_Cleanup(player));
    event(new GameEvent_DrawCard(player));
    expect(game.pendingResolutionChoice).toBeNull();
    expect(player.hand.objects[0].card).toBe(top.card);
});

test("Aladdin's Lamp allows a private look with X equal to one even if the new draw is skipped", () => {
    const lamp = permanent("Aladdin's Lamp");
    player.manaPool[ManaColour.Colourless] = 1;
    resolveLamp(lamp, 1);
    const top = libraryCard("Island");
    const stop = gameEventManager.onCheck({ playerOrdered: check => {
        if (check.event instanceof GameEvent_DrawCard && check.event.effect?.ability.source === lamp)
            check.replace(undefined, { player, label: "Skip the replacement draw" });
    } });
    try {
        event(new GameEvent_DrawCard(player));
        const choice = game.pendingResolutionChoice;
        expect(choice).toMatchObject({ options: [top], presentation: CardChoicePresentation.Look, visibility: CardChoiceVisibility.Private });
        choice.submit(player, []);
        expect(player.hand.objects).toEqual([]);
        expect(player.library.objects).toEqual([top]);
    } finally {
        stop();
    }
});

test.each([true, false])("Bottle of Suleiman sacrifices as a cost and resolves its coin flip (%s)", won => {
    const bottle = permanent("Bottle of Suleiman");
    player.manaPool[ManaColour.Colourless] = 1;
    actions(bottle)[0].perform(player);
    expect(player.graveyard.objects[0].card).toBe(bottle.card);
    expect(game.pendingOptionChoice).toBeNull();
    expect(game.stack.objects.at(-1)).toMatchObject({ source: bottle, controller: player });

    passPriorityRound();
    const choice = game.pendingOptionChoice;
    expect(choice.player).toBe(player);
    const random = vi.spyOn(Math, "random").mockReturnValueOnce(won ? 0 : 0.5);
    try {
        choice.submit(player, 0);
    } finally {
        random.mockRestore();
    }
    expect(player.life).toBe(won ? 20 : 15);
    const damage = gameEventManager.records.thisTurn(GameRecordType.DamageDealt);
    if (won) {
        const [djinn] = player.battlefield.objects;
        expect(djinn).toMatchObject({ name: "Djinn", power: 5, toughness: 5, subtypes: ["Djinn"] });
        expect(djinn.types).toEqual([CardType.Artifact, CardType.Creature]);
        expect(djinn.colours.size).toBe(0);
        expect(djinn.card.kind).toBe(CardKind.Token);
        expect(djinn.hasKeyword(Keyword.Flying)).toBe(true);
        expect(damage).toEqual([]);
    } else {
        expect(player.battlefield.objects).toEqual([]);
        expect(damage).toMatchObject([{ source: bottle, recipient: player, amount: 5 }]);
    }
});

test("Jandor's Ring discards the exact last card drawn, even when the hand has another copy", () => {
    const ring = permanent("Jandor's Ring");
    player.manaPool[ManaColour.Colourless] = 2;
    expect(actions(ring)).toEqual([]);
    const next = libraryCard("Mountain");
    const last = libraryCard("Forest");
    const first = libraryCard("Forest");
    event(new GameEvent_DrawCards(player, 2));
    libraryCard("Island", opponent);
    event(new GameEvent_DrawCard(opponent));

    actions(ring)[0].perform(player);
    expect(ring.tapped).toBe(true);
    expect(player.graveyard.objects[0].card).toBe(last.card);
    expect(player.hand.objects[0].card).toBe(first.card);
    passPriorityRound();
    expect(player.hand.objects.map(card => card.card)).toEqual([first.card, next.card]);
});

test("Jandor's Ring cannot use an earlier draw or a new object representing the same card", () => {
    const ring = permanent("Jandor's Ring");
    player.manaPool[ManaColour.Colourless] = 2;
    libraryCard("Forest");
    libraryCard("Island");
    event(new GameEvent_DrawCards(player, 2));
    const last = player.hand.objects.at(-1);
    moveTestCard(moveTestCard(last, game.exile), player.hand);
    expect(actions(ring)).toEqual([]);
});

test("Pyramids announces its mode before targets and destroys only an Aura attached to a land", () => {
    const pyramids = permanent("Pyramids");
    const forest = permanent("Forest");
    const elf = permanent("Llanowar Elves");
    const creatureAura = attachAura("Unstable Mutation", elf);
    player.manaPool[ManaColour.Colourless] = 2;
    actions(pyramids)[0].perform(player);
    const choice = game.currentDecision(player);
    expect(choice).toMatchObject({ options: ["The next time target land would be destroyed this turn, remove all damage marked on it instead."] });
    game.submitDecision(player, choice.id, null);

    const landAura = attachAura("Wild Growth", forest);
    const targeter = pyramidsMode(pyramids, 0);
    expect(targetCandidates(targeter)).toEqual([landAura]);
    expect(player.manaPool[ManaColour.Colourless]).toBe(2);
    targeter.onTargeted([creatureAura]);
    expect(game.pendingTargeter).toBe(targeter);
    targeter.onTargeted([landAura]);
    expect(player.manaPool[ManaColour.Colourless]).toBe(0);
    passPriorityRound();

    expect(opponent.graveyard.objects[0].card).toBe(landAura.card);
    expect(creatureAura.zone).toBe(opponent.battlefield);
    expect(pyramids.tapped).toBe(false);
});

test("Pyramids clears lethal damage from a land, without tapping it, only once", () => {
    const pyramids = permanent("Pyramids");
    const land = addTestCard({ ...definition("Forest"), types: [CardType.Land, CardType.Creature], power: 2, toughness: 2 },
        player, player.battlefield);
    player.manaPool[ManaColour.Colourless] = 2;
    pyramidsMode(pyramids, 0).onTargeted([land]);
    passPriorityRound();

    const source = permanent("Grizzly Bears", opponent);
    event(new GameEvent_DealDamage(source, land, 2));
    expect(land.zone).toBe(player.battlefield);
    expect(land).toMatchObject({ damageTaken: 0, tapped: false });
    event(new GameEvent_DestroyPermanent(land));
    expect(player.graveyard.objects[0].card).toBe(land.card);
});

test.each([true, false])("Pyramids cannot save a land sacrificed this turn or destroyed after cleanup (sacrifice: %s)", sacrifice => {
    const pyramids = permanent("Pyramids");
    const land = permanent("Forest");
    player.manaPool[ManaColour.Colourless] = 2;
    pyramidsMode(pyramids, 0).onTargeted([land]);
    passPriorityRound();
    if (sacrifice) {
        event(new GameEvent_SacrificePermanent(player, land));
    } else {
        event(new GameEvent_Cleanup(player));
        event(new GameEvent_DestroyPermanent(land));
    }
    expect(player.graveyard.objects[0].card).toBe(land.card);
});

test("Diamond Valley sacrifices before resolution and gains life from last-known toughness", () => {
    const valley = permanent("Diamond Valley");
    const bears = permanent("Grizzly Bears");
    permanent("Grizzly Bears", opponent);
    event(new GameEvent_ChangeCounters(bears, CounterKind.PlusOnePlusOne, CounterOperation.Put, 3));
    actions(valley)[0].perform(player);
    const choice = game.pendingResolutionChoice;
    expect(choice.options).toEqual([bears]);
    expect(valley.tapped).toBe(false);
    choice.submit(player, [bears]);

    expect(valley.tapped).toBe(true);
    expect(player.graveyard.objects[0]).toMatchObject({ card: bears.card, toughness: 2 });
    expect(player.life).toBe(20);
    passPriorityRound();
    expect(player.life).toBe(25);
});
