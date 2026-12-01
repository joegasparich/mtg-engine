import { PlayerActions } from "@engine/actions";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { DiscardCause,GameEvent_DiscardCard,GameEvent_StepStart,GameEvent_Advance,GameEvent_Cleanup,GameEvent_DealDamage,GameEvent_DestroyPermanent,GameEvent_GoToNextTurn,GameEvent_GoToStep,GameEvent_TapCard,GameEvent_UntapCard } from "@engine/events";
import { CardChoicePresentation,CardChoiceVisibility,ManaPaymentDecision,OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import Game,{ game } from "@engine/Game";
import type { Permanent } from "@engine/GameObject";
import { ManaColour } from "@engine/mana";
import type Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { addTestCard,chooseEarliestTimestamps,moveTestCard,passPriorityRound,startMainPhase,stockLibrary } from "@engine/tests/testData";
import { Keyword } from "~/defs";
import { cardData } from "~/index";

let player: Player;
let opponent: Player;
const definition = (name: string) => cardData.find(card => card.name === name);

beforeEach(() => {
    Game.init();
    player = game.addPlayer([]);
    opponent = game.addPlayer([]);
    startMainPhase();
});

function permanent(name: string, owner = player) {
    return addTestCard(definition(name), owner, owner.battlefield);
}

function inHand(name: string, owner = player) {
    return addTestCard(definition(name), owner, owner.hand);
}

function activate(source: Permanent, index = 0) {
    new PlayerActions.ActivateAbility(source, source.abilities[index]).perform(source.controller);
}

test.each([
    ["Mox Emerald", ManaColour.G, 1], ["Mox Jet", ManaColour.B, 1], ["Mox Pearl", ManaColour.W, 1],
    ["Mox Ruby", ManaColour.R, 1], ["Mox Sapphire", ManaColour.U, 1], ["Sol Ring", ManaColour.Colourless, 2],
] as const)("%s can tap immediately after resolving and produces the printed mana", (name, colour, amount) => {
    const card = inHand(name);
    expect(game.stack.spellCast(player, card)).toBe(true);
    passPriorityRound();
    const source = player.battlefield.objects.at(-1);
    expect(source.card).toBe(card.card);
    activate(source);
    expect(source.tapped).toBe(true);
    expect(game.stack.objects).toHaveLength(0);
    expect(player.manaPool[colour]).toBe(amount);
    expect(playerActionManager.getCardActions(source, player)).toHaveLength(0);
});

test.each([
    ["Crystal Rod", "Merfolk of the Pearl Trident"], ["Iron Star", "Gray Ogre"],
    ["Ivory Cup", "Savannah Lions"], ["Throne of Bone", "Black Knight"], ["Wooden Sphere", "Grizzly Bears"],
])("%s offers its controller one life for one mana when either player casts the matching colour", (name, spell) => {
    permanent(name);
    player.manaPool[ManaColour.Colourless] = 1;
    expect(game.stack.spellCast(player, inHand("Obsianus Golem"))).toBe(true);
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    for (const [caster, decision] of [[player, ManaPaymentDecision.Decline], [opponent, ManaPaymentDecision.Pay]] as const) {
        expect(game.stack.spellCast(caster, inHand(spell, caster))).toBe(true);
        expect(game.stack.objects).toHaveLength(2);
        passPriorityRound();
        const choice = game.pendingManaPaymentChoice;
        expect(choice).toMatchObject({ player, cost: "{1}" });
        choice.submit(player, decision);
        const paid = decision === ManaPaymentDecision.Pay;
        expect(player.life).toBe(paid ? 21 : 20);
        expect(player.manaPool[ManaColour.Colourless]).toBe(paid ? 0 : 1);
        expect(opponent.life).toBe(20);
        passPriorityRound();
    }
});

test("Ankh of Mishra triggers for playing a land and for other ways a land enters", () => {
    permanent("Ankh of Mishra");
    new PlayerActions.PlayCard(inHand("Forest")).perform(player);
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    const land = permanent("Island", opponent);
    moveTestCard(land, opponent.hand);
    passPriorityRound();
    expect([player.life, opponent.life]).toEqual([18, 18]);
    permanent("Living Wall");
    expect(game.stack.objects).toHaveLength(0);
});

test("Basalt Monolith skips its natural untap and spends three mana to untap on resolution", () => {
    const monolith = permanent("Basalt Monolith");
    activate(monolith, 1);
    expect(player.manaPool[ManaColour.Colourless]).toBe(3);
    activate(monolith, 2);
    expect(monolith.tapped).toBe(true);
    expect(player.manaPool[ManaColour.Colourless]).toBe(0);
    passPriorityRound();
    expect(monolith.tapped).toBe(false);
    activate(monolith, 1);
    stockLibrary(opponent);
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    expect(monolith.tapped).toBe(true);
});

test("Conservator prevents the next two damage to its controller across separate hits", () => {
    const source = permanent("Conservator");
    const attacker = permanent("Gray Ogre", opponent);
    player.manaPool[ManaColour.Colourless] = 3;
    activate(source);
    expect(source.tapped).toBe(true);
    passPriorityRound();
    gameEventManager.addEvent(new GameEvent_DealDamage(attacker, opponent, 1));
    gameEventManager.addEvent(new GameEvent_DealDamage(attacker, player, 1));
    gameEventManager.addEvent(new GameEvent_DealDamage(attacker, player, 3));
    expect([player.life, opponent.life]).toEqual([18, 19]);
});

test("Copper Tablet damages only the player whose upkeep began, even while tapped", () => {
    permanent("Copper Tablet").tapped = true;
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
    passPriorityRound();
    expect([player.life, opponent.life]).toEqual([20, 19]);
    stockLibrary(opponent);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
    passPriorityRound();
    expect([player.life, opponent.life]).toEqual([19, 19]);
});

test("Dingus Egg deals damage to the departed land's last controller", () => {
    permanent("Dingus Egg");
    const forest = permanent("Forest");
    forest.controller = opponent;
    moveTestCard(permanent("Island"), player.hand);
    moveTestCard(inHand("Mountain"), player.graveyard);
    expect(game.stack.objects).toHaveLength(0);
    gameEventManager.addEvent(new GameEvent_DestroyPermanent(forest));
    expect(player.graveyard.objects.at(-1).card).toBe(forest.card);
    passPriorityRound();
    expect([player.life, opponent.life]).toEqual([20, 18]);
});

test("Disrupting Scepter lets the targeted player choose the discard and only activates on its controller's turn", () => {
    const scepter = permanent("Disrupting Scepter");
    const hand = [inHand("Forest", opponent), inHand("Black Knight", opponent)];
    player.manaPool[ManaColour.Colourless] = 3;
    activate(scepter);
    game.pendingTargeter.onTargeted([opponent]);
    passPriorityRound();
    const choice = game.pendingResolutionChoice;
    expect(choice.player).toBe(opponent);
    expect(choice.options).toEqual(hand);
    choice.submit(opponent, [hand[1]]);
    expect(opponent.graveyard.objects.at(-1).card).toBe(hand[1].card);
    expect(opponent.hand.objects).toEqual([hand[0]]);
    scepter.tapped = false;
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
    gameEventManager.addEvent(new GameEvent_Advance(opponent));
    player.manaPool[ManaColour.Colourless] = 3;
    expect(game.priorityPlayer).toBe(player);
    expect(playerActionManager.getCardActions(scepter, player)).toHaveLength(0);
});

test("Gauntlet of Might boosts both players' red creatures and gives even a dual land's controller the bonus red", () => {
    const ogre = permanent("Gray Ogre", opponent);
    const goblin = permanent("Mons's Goblin Raiders");
    const golem = permanent("Obsianus Golem");
    const gauntlet = permanent("Gauntlet of Might");
    expect([ogre.power, ogre.toughness, goblin.power, goblin.toughness]).toEqual([3, 3, 2, 2]);
    expect([golem.power, golem.toughness]).toEqual([4, 6]);
    const taiga = permanent("Taiga", opponent);
    gameEventManager.addEvent(new GameEvent_Advance(player));
    const green = taiga.abilities.find(ability => ability.activateString.includes("{G}"));
    new PlayerActions.ActivateAbility(taiga, green).perform(opponent);
    expect(opponent.manaPool).toEqual([0, 0, 0, 1, 1, 0]);
    expect(game.stack.objects).toHaveLength(0);
    moveTestCard(gauntlet, player.graveyard);
    expect([ogre.power, ogre.toughness]).toEqual([2, 2]);
});

test("Helm of Chatzuk grants banding to the target through end of turn", () => {
    const helm = permanent("Helm of Chatzuk");
    const bear = permanent("Grizzly Bears", opponent);
    player.manaPool[ManaColour.Colourless] = 1;
    activate(helm);
    expect(game.pendingTargeter.validateTargets([helm])).toBe(false);
    game.pendingTargeter.onTargeted([bear]);
    passPriorityRound();
    expect(bear.hasKeyword(Keyword.Banding)).toBe(true);
    moveTestCard(helm, player.graveyard);
    expect(bear.hasKeyword(Keyword.Banding)).toBe(true);
    gameEventManager.addEvent(new GameEvent_Cleanup(player));
    expect(bear.hasKeyword(Keyword.Banding)).toBe(false);
});

test.each([false, true])("Howling Mine checks its untapped state again on resolution (tap in response %s)", tap => {
    const mine = permanent("Howling Mine");
    stockLibrary(opponent, 2);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Draw));
    expect(game.stack.objects).toHaveLength(1);
    expect(opponent.hand.objects).toHaveLength(1);
    if (tap) gameEventManager.addEvent(new GameEvent_TapCard(mine));
    passPriorityRound();
    expect(opponent.hand.objects).toHaveLength(tap ? 1 : 2);
    expect(player.hand.objects).toHaveLength(0);
});

test("Icy Manipulator taps an artifact, creature, or land and excludes a plain enchantment", () => {
    const icy = permanent("Icy Manipulator");
    const choices = [permanent("Sol Ring"), permanent("Gray Ogre", opponent), permanent("Swamp", opponent)];
    player.manaPool[ManaColour.Colourless] = 1;
    activate(icy);
    const targeter = game.pendingTargeter;
    expect(targeter.validateTargets([permanent("Crusade")])).toBe(false);
    for (const card of choices) expect(targeter.validateTargets([card])).toBe(true);
    targeter.onTargeted([choices[1]]);
    expect(icy.tapped).toBe(true);
    expect(choices[1].tapped).toBe(false);
    passPriorityRound();
    expect(choices[1].tapped).toBe(true);
});

test("Jayemdae Tome spends four mana and taps to draw a card", () => {
    const tome = permanent("Jayemdae Tome");
    const [draw] = stockLibrary(player);
    player.manaPool[ManaColour.Colourless] = 3;
    expect(playerActionManager.getCardActions(tome, player)).toHaveLength(0);
    player.manaPool[ManaColour.Colourless] = 4;
    activate(tome);
    expect(tome.tapped).toBe(true);
    expect(player.manaPool[ManaColour.Colourless]).toBe(0);
    passPriorityRound();
    expect(player.hand.objects.at(-1).card).toBe(draw.card);
});

test("Living Wall has defender and can regenerate once per shield", () => {
    const wall = permanent("Living Wall");
    expect(wall.hasKeyword(Keyword.Defender)).toBe(true);
    player.manaPool[ManaColour.Colourless] = 1;
    activate(wall, 1);
    passPriorityRound();
    gameEventManager.addEvent(new GameEvent_DestroyPermanent(wall));
    expect(player.battlefield.objects).toContain(wall);
    expect(wall.tapped).toBe(true);
    gameEventManager.addEvent(new GameEvent_DestroyPermanent(wall));
    expect(player.graveyard.objects.at(-1).card).toBe(wall.card);
});

test.each([ManaPaymentDecision.Pay, ManaPaymentDecision.Decline])("Mana Vault resolves the optional upkeep payment before checking the draw step (%s)", decision => {
    const vault = permanent("Mana Vault", opponent);
    gameEventManager.addEvent(new GameEvent_Advance(player));
    activate(vault, 3);
    expect(opponent.manaPool[ManaColour.Colourless]).toBe(3);
    stockLibrary(opponent);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
    expect(vault.tapped).toBe(true);
    opponent.manaPool[ManaColour.Colourless] = 4;
    passPriorityRound();
    const choice = game.pendingManaPaymentChoice;
    expect(choice).toMatchObject({ player: opponent, cost: "{4}" });
    choice.submit(opponent, decision);
    const declined = decision === ManaPaymentDecision.Decline;
    expect(vault.tapped).toBe(declined);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Draw));
    expect(game.stack.objects).toHaveLength(declined ? 1 : 0);
    if (declined) passPriorityRound();
    expect(opponent.life).toBe(declined ? 19 : 20);
});

test("Meekstone checks current power at untap and leaves other untap effects available", () => {
    permanent("Meekstone");
    const golem = permanent("Obsianus Golem", opponent);
    const ogre = permanent("Gray Ogre", opponent);
    const bear = permanent("Grizzly Bears", opponent);
    ogre.power = 3;
    for (const creature of [golem, ogre, bear]) creature.tapped = true;
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    expect([golem.tapped, ogre.tapped, bear.tapped]).toEqual([true, true, false]);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
    gameEventManager.addEvent(new GameEvent_UntapCard(ogre));
    expect(ogre.tapped).toBe(false);
});

test("Rod of Ruin can damage either a player or a creature", () => {
    const rod = permanent("Rod of Ruin");
    const wall = permanent("Living Wall", opponent);
    for (const target of [opponent, wall]) {
        player.manaPool[ManaColour.Colourless] = 3;
        activate(rod);
        expect(game.pendingTargeter.validateTargets([rod])).toBe(false);
        game.pendingTargeter.onTargeted([target]);
        expect(rod.tapped).toBe(true);
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_UntapCard(rod));
    }
    expect(opponent.life).toBe(19);
    expect(wall.damageTaken).toBe(1);
});

test("Soul Net offers a separate payment for each dead creature, including an opponent's", () => {
    permanent("Soul Net");
    moveTestCard(permanent("Forest"), player.graveyard);
    expect(game.stack.objects).toHaveLength(0);
    moveTestCard(permanent("Gray Ogre", opponent), opponent.graveyard);
    moveTestCard(permanent("Obsianus Golem"), player.graveyard);
    player.manaPool[ManaColour.Colourless] = 1;
    expect(game.stack.objects).toHaveLength(2);
    for (const decision of [ManaPaymentDecision.Decline, ManaPaymentDecision.Pay]) {
        passPriorityRound();
        game.pendingManaPaymentChoice.submit(player, decision);
    }
    expect([player.life, opponent.life]).toEqual([21, 20]);
});

test("Winter Orb limits either player before untaps are chosen and a tapped Orb untaps alongside all lands", () => {
    const orb = permanent("Winter Orb");
    const mine = [permanent("Forest"), permanent("Island")];
    const theirs = [permanent("Plains", opponent), permanent("Swamp", opponent)];
    const rock = permanent("Mox Pearl", opponent);
    for (const card of [...mine, ...theirs, rock]) card.tapped = true;
    stockLibrary(opponent);

    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    expect(game.pendingResolutionChoice.options).toEqual(theirs);
    game.pendingResolutionChoice.submit(opponent, [theirs[1]]);
    expect(theirs.map(land => land.tapped)).toEqual([true, false]);
    expect(rock.tapped).toBe(false);

    // CR 502.3. Determine the whole set before untapping any of its members.
    gameEventManager.addEvent(new GameEvent_TapCard(orb));
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    expect(game.pendingResolutionChoice).toBeNull();
    expect([orb, ...mine].every(card => !card.tapped)).toBe(true);
    stockLibrary(player);
    theirs[1].tapped = true;
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    expect(game.pendingResolutionChoice.options).toEqual(theirs);
    game.pendingResolutionChoice.submit(opponent, [theirs[0]]);
    expect(theirs.map(land => land.tapped)).toEqual([false, true]);
});

test("Black Vise keeps its chosen opponent through control changes and counts cards on resolution", () => {
    const third = game.addPlayer([]);
    const card = inHand("Black Vise");
    expect(game.stack.spellCast(player, card)).toBe(true);
    passPriorityRound();
    const choice = game.pendingOptionChoice;
    expect(choice.options).toEqual([`Player ${opponent.id}`, `Player ${third.id}`]);
    expect(player.battlefield.objects).toHaveLength(0);
    choice.submit(player, 1);
    const vise = player.battlefield.objects[0];
    vise.controller = third;
    vise.tapped = true;
    gameEventManager.addEvent(new GameEvent_StepStart(opponent, StepIndex.Upkeep));
    expect(game.stack.objects).toHaveLength(0);

    for (let i = 0; i < 4; i++) inHand("Forest", third);
    gameEventManager.addEvent(new GameEvent_StepStart(third, StepIndex.Upkeep));
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    expect(third.life).toBe(20);
    gameEventManager.addEvent(new GameEvent_StepStart(third, StepIndex.Upkeep));
    moveTestCard(vise, player.graveyard);
    inHand("Island", third);
    inHand("Mountain", third);
    passPriorityRound();
    expect(third.life).toBe(18);
    expect(opponent.life).toBe(20);
});

test.each([false, true])("Glasses of Urza privately shows the target's hand at resolution (self = %s)", self => {
    const target = self ? player : opponent;
    const glasses = permanent("Glasses of Urza");
    const before = inHand("Forest", target);
    activate(glasses);
    expect(game.pendingTargeter.validateTargets([glasses])).toBe(false);
    game.pendingTargeter.onTargeted([target]);
    expect(glasses.tapped).toBe(true);
    moveTestCard(before, target.graveyard);
    const cards = self ? [] : [inHand("Mountain", target), inHand("Island", target)];
    passPriorityRound();
    const look = game.pendingResolutionChoice;
    expect(look).toMatchObject({ player, count: 0, visibility: CardChoiceVisibility.Private, presentation: CardChoicePresentation.Look });
    expect(look.options).toEqual(cards);
    look.submit(opponent, []);
    expect(game.pendingResolutionChoice).toBe(look);
    look.submit(player, []);
    expect(game.pendingResolutionChoice).toBeNull();
    expect(target.hand.objects).toEqual(cards);
});

test("Library of Leng removes its current controller's hand limit only while on the battlefield", () => {
    const library = permanent("Library of Leng");
    for (const owner of game.players)
        for (let i = 0; i < 9; i++) inHand("Forest", owner);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Cleanup));
    expect(game.pendingResolutionChoice).toBeNull();
    expect(player.hand.objects).toHaveLength(9);
    library.controller = opponent;
    stockLibrary(opponent);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Cleanup));
    expect(game.pendingResolutionChoice).toBeNull();
    expect(opponent.hand.objects).toHaveLength(10);
    moveTestCard(library, player.graveyard);
    stockLibrary(player);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Cleanup));
    const cleanup = game.pendingResolutionChoice;
    expect(cleanup).toMatchObject({ player, count: 3 });
    cleanup.submit(player, cleanup.options.slice(0, 3));
    expect(player.hand.objects).toHaveLength(7);
    expect(gameEventManager.records.thisTurn(GameRecordType.CardDiscarded).map(record => record.cause))
        .toEqual(Array(3).fill(DiscardCause.TurnBasedAction));
});

test("Library of Leng lets its controller order simultaneous discards before Wheel of Fortune draws", () => {
    permanent("Library of Leng");
    const hand = ["Island", "Mountain", "Lightning Bolt"].map(name => inHand(name));
    const other = inHand("Forest", opponent);
    stockLibrary(player, 7);
    stockLibrary(opponent, 7);
    expect(game.stack.spellCast(player, inHand("Wheel of Fortune"))).toBe(true);
    passPriorityRound();
    for (const [i, decision] of [OptionalDecision.Accept, OptionalDecision.Accept, OptionalDecision.Decline].entries()) {
        const choice = game.pendingOptionalChoice;
        expect(choice.player).toBe(player);
        expect(choice.prompt).toContain(hand[i].name);
        expect(player.hand.objects).toEqual(hand);
        expect(other.zone).toBe(opponent.hand);
        choice.submit(player, decision);
    }

    chooseEarliestTimestamps(player, hand[0], hand[1]);
    const order = game.pendingResolutionChoice;
    expect(order).toMatchObject({ sourceName: "Library order", player, visibility: CardChoiceVisibility.Private });
    order.submit(player, [order.options.find(card => card.card === hand[0].card)]);
    expect(player.hand.objects.slice(0, 2).map(card => card.card)).toEqual(hand.slice(0, 2).map(card => card.card));
    expect(player.hand.objects).toHaveLength(7);
    expect(opponent.graveyard.objects[0].card).toBe(other.card);
    expect(gameEventManager.records.thisTurn(GameRecordType.CardDiscarded).map(record => record.card))
        .toEqual([undefined, undefined, hand[2], other]);
});

test("Library of Leng can redirect a random discard but never a cost", () => {
    permanent("Library of Leng");
    const hand = [inHand("Island"), inHand("Mountain")];
    const mindTwist = inHand("Mind Twist", opponent);
    expect(game.stack.spellCast(opponent, mindTwist, [player], 1)).toBe(true);
    passPriorityRound();
    const choice = game.pendingOptionalChoice;
    const selected = hand.find(card => choice.prompt.includes(card.name));
    expect(selected).toBeDefined();
    choice.submit(player, OptionalDecision.Accept);
    expect(player.library.getTopCard().card).toBe(selected.card);
    const remaining = player.hand.objects[0];
    gameEventManager.addEvent(new GameEvent_DiscardCard(player, remaining, DiscardCause.Cost));
    expect(game.hasPendingResolutionChoice).toBe(false);
    expect(player.graveyard.objects.at(-1).card).toBe(remaining.card);
});
