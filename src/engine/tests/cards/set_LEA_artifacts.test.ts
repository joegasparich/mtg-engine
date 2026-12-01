import { PlayerActions } from "@engine/actions";
import playerActionManager from "@engine/actions/PlayerActionManager";
import Card,{ CardKind } from "@engine/Card";
import { CombatManager } from "@engine/CombatManager";
import { makeAbility } from "@engine/abilities";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_CheckCombatDamageAssignment } from "@engine/events/GameEvent_CombatDamageChoice";
import { DamagePreventionKind } from "@engine/effects/DamagePrevention";
import { GameEvent_CheckManaCost,ManaCostAction } from "@engine/events/GameEvent_CheckManaCost";
import { GameEvent_RegeneratePermanent } from "@engine/events/GameEvent_RegeneratePermanent";
import { CounterKind,CounterOperation } from "@engine/Counters";
import { replaceRulesWord } from "@engine/effects/TextChanges";
import { DamageKind,DiscardCause,GameEvent_ActivateAbility,GameEvent_ChangeCounters,GameEvent_DiscardCard,GameEvent_StepStart,GameEvent_Advance,GameEvent_Cleanup,GameEvent_DealDamage,GameEvent_DestroyPermanent,GameEvent_GoToNextTurn,GameEvent_GoToStep,GameEvent_SacrificePermanent,GameEvent_TapCard,GameEvent_UntapCard } from "@engine/events";
import { CardChoicePresentation,CardChoiceVisibility,ManaPaymentDecision,OptionalDecision,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager,{ type EventCheck } from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import Game,{ game } from "@engine/Game";
import { CardObject,type Permanent,Spell } from "@engine/GameObject";
import { ManaColour,type ManaAmount } from "@engine/mana";
import type Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { addTestCard,chooseEarliestTimestamps,moveTestCard,passPriorityRound,startMainPhase,stockLibrary,GRIZZLY_BEARS } from "@engine/tests/testData";
import { BasicLandType,Keyword,type CardColour,cardColours,CardType } from "~/defs";
import { cardData } from "~/index";
import { WordKind } from "~/rulesWords";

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

test("Forcefield chooses an unblocked attacker on resolution and limits only its combat damage", () => {
    const field = permanent("Forcefield", opponent);
    const giant = permanent("Hill Giant");
    const ogre = permanent("Gray Ogre");
    const blocked = permanent("Fire Elemental");
    const blocker = permanent("Living Wall", opponent);
    stockLibrary(opponent);
    stockLibrary(player);
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const attacker of [giant, ogre, blocked])
        new PlayerActions.DeclareAttacker(attacker).perform(player, [opponent]);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
    new PlayerActions.DeclareBlocker(blocker).perform(opponent, [blocked]);
    gameEventManager.addEvent(new GameEvent_Advance(opponent));
    gameEventManager.addEvent(new GameEvent_Advance(player));

    opponent.manaPool[ManaColour.Colourless] = 1;
    activate(field);
    expect(game.pendingTargeter).toBeNull();
    passPriorityRound();
    const choice = game.pendingResolutionChoice;
    expect(choice.options).toEqual([giant, ogre]);
    choice.submit(opponent, [giant]);
    expect(opponent.manaPool[ManaColour.Colourless]).toBe(0);
    gameEventManager.addEvent(new GameEvent_DealDamage(giant, opponent, 2));
    passPriorityRound();
    expect(game.currentStepIndex).toBe(StepIndex.CombatDamage);
    expect(opponent.life).toBe(15); // 2 noncombat, 1 from the Giant, 2 from the Ogre.
    gameEventManager.addEvent(new GameEvent_DealDamage(giant, opponent, 3, DamageKind.Combat));
    expect(opponent.life).toBe(12);
});

test("Jade Monolith targets a creature on activation and can choose a spell on resolution", () => {
    const monolith = permanent("Jade Monolith");
    const bear = permanent("Grizzly Bears", opponent);
    expect(game.stack.spellCast(player, inHand("Lightning Bolt"), [bear])).toBe(true);
    const bolt = game.stack.objects.at(-1);
    if (!(bolt instanceof CardObject)) throw new Error("Expected Lightning Bolt on the stack");
    player.manaPool[ManaColour.Colourless] = 1;
    activate(monolith);
    expect(game.pendingTargeter.validateTargets([monolith])).toBe(false);
    game.pendingTargeter.onTargeted([bear]);
    expect(player.manaPool[ManaColour.Colourless]).toBe(0);
    moveTestCard(monolith, player.graveyard);
    passPriorityRound();
    const choice = game.pendingResolutionChoice;
    expect(choice.options).toContain(bolt);
    choice.submit(player, [bolt]);
    passPriorityRound();
    expect(gameEventManager.records.thisTurn(GameRecordType.DamageDealt)).toMatchObject([
        { source: bolt, recipient: player, amount: 3 },
    ]);
    expect(player.life).toBe(17);
    expect(bear.zone).toBe(opponent.battlefield);
    expect(bear.damageTaken).toBe(0);
});

test("Jade Monolith skips the source choice if its target leaves before resolution", () => {
    const monolith = permanent("Jade Monolith");
    const bear = permanent("Grizzly Bears");
    player.manaPool[ManaColour.Colourless] = 1;
    activate(monolith);
    game.pendingTargeter.onTargeted([bear]);
    moveTestCard(bear, player.hand);
    passPriorityRound();
    expect(game.pendingResolutionChoice).toBeNull();
    expect(game.stack.objects).toHaveLength(0);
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

test("Clockwork Beast loses one counter for attacking or blocking, even after removal from combat", () => {
    const attacker = permanent("Clockwork Beast");
    const blocker = permanent("Clockwork Beast", opponent);
    const idle = permanent("Clockwork Beast");
    expect([attacker.power, attacker.toughness]).toEqual([7, 4]);
    CombatManager.attackingPlayer = player;
    CombatManager.attackingCreatures.set(attacker, opponent);
    CombatManager.confirmAttackers();
    CombatManager.blockingCreatures.set(blocker, new Set([attacker]));
    CombatManager.confirmBlocks();
    CombatManager.removeFromCombat(blocker);
    gameEventManager.addEvent(new GameEvent_StepStart(player, StepIndex.EndOfCombat));
    expect(game.stack.objects).toHaveLength(2);
    passPriorityRound();
    passPriorityRound();
    expect([attacker.power, blocker.power, idle.power]).toEqual([6, 6, 7]);
    CombatManager.reset();
    gameEventManager.addEvent(new GameEvent_StepStart(player, StepIndex.EndOfCombat));
    expect(game.stack.objects).toHaveLength(0);
});

test("Clockwork Beast pays X at activation and chooses how many counters to replace on resolution", () => {
    const beast = permanent("Clockwork Beast");
    const change = (operation: CounterOperation, amount: number) => gameEventManager.addEvent(
        new GameEvent_ChangeCounters(beast, CounterKind.PlusOnePlusZero, operation, amount));
    change(CounterOperation.Remove, 4);
    activate(beast, 2);
    expect(game.pendingXChoice).toBeNull();
    stockLibrary(opponent);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
    gameEventManager.addEvent(new GameEvent_Advance(opponent));
    activate(beast, 2);
    expect(game.pendingXChoice).toBeNull();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
    player.manaPool[ManaColour.Colourless] = 5;
    activate(beast, 2);
    const first = game.pendingXChoice;
    expect(first.max).toBe(5);
    first.submit(player, 6);
    first.submit(opponent, 3);
    expect(game.pendingXChoice).toBe(first);
    first.submit(player, null);
    expect(beast.tapped).toBe(false);

    activate(beast, 2);
    game.pendingXChoice.submit(player, 4);
    expect([beast.tapped, player.manaPool[ManaColour.Colourless], beast.power]).toEqual([true, 1, 3]);
    change(CounterOperation.Put, 2);
    passPriorityRound();
    const count = game.pendingCounterCountChoice;
    expect(count.max).toBe(2);
    count.submit(player, 3);
    expect(game.pendingCounterCountChoice).toBe(count);
    count.submit(player, 1);
    expect([beast.power, beast.toughness]).toEqual([6, 4]);
    beast.tapped = false;
    activate(beast, 2);
    game.pendingXChoice.submit(player, 0);
    passPriorityRound();
    expect(game.pendingCounterCountChoice).toBeNull();
    expect(beast.power).toBe(6);
});

test("Cyclopean Tomb changes a non-Swamp until its last mire counter is gone, even after a bounce", () => {
    const tomb = permanent("Cyclopean Tomb");
    const land = permanent("Taiga", opponent);
    const swamp = permanent("Swamp");
    player.manaPool[ManaColour.Colourless] = 2;
    activate(tomb);
    expect(game.pendingTargeter).toBeNull();
    game.currentStepIndex = StepIndex.Upkeep;
    activate(tomb);
    game.pendingTargeter.onTargeted([swamp]);
    expect(tomb.tapped).toBe(false);
    game.pendingTargeter.onTargeted([land]);
    expect([tomb.tapped, player.manaPool[ManaColour.Colourless]]).toEqual([true, 0]);
    moveTestCard(tomb, player.hand);
    passPriorityRound();
    expect(land.subtypes).toEqual([BasicLandType.Swamp]);
    expect(land.abilities.map(a => a.activateString)).toEqual([expect.stringContaining("{B}")]);
    const change = (operation: CounterOperation) => gameEventManager.addEvent(
        new GameEvent_ChangeCounters(land, CounterKind.Mire, operation, 1));
    change(CounterOperation.Put);
    change(CounterOperation.Remove);
    expect(land.subtypes).toEqual([BasicLandType.Swamp]);
    change(CounterOperation.Remove);
    change(CounterOperation.Put);
    expect(land.subtypes).toEqual([BasicLandType.Mountain, BasicLandType.Forest]);
    gameEventManager.addEvent(new GameEvent_StepStart(player, StepIndex.Upkeep));
    expect(game.stack.objects).toHaveLength(0);
});

test("Cyclopean Tomb uses its changed land-type word for both targeting and resolution", () => {
    const tomb = permanent("Cyclopean Tomb");
    const swamp = permanent("Swamp");
    const island = permanent("Island");
    const end = gameEventManager.effects.layers.register({ select: () => [tomb],
        changes: [replaceRulesWord({ kind: WordKind.BasicLandType, from: BasicLandType.Swamp, to: BasicLandType.Island })] });
    game.currentStepIndex = StepIndex.Upkeep;
    player.manaPool[ManaColour.Colourless] = 2;
    activate(tomb);
    expect(game.pendingTargeter.validateTargets([island])).toBe(false);
    game.pendingTargeter.onTargeted([swamp]);
    end();
    passPriorityRound();
    expect(swamp.subtypes).toEqual([BasicLandType.Island]);
    expect(swamp.counters.get(CounterKind.Mire)).toBe(1);
});

test("Cyclopean Tomb's last controller clears one marked land per upkeep for the rest of the game", () => {
    const tomb = permanent("Cyclopean Tomb");
    const other = permanent("Cyclopean Tomb");
    const forest = permanent("Forest");
    const island = permanent("Island", opponent);
    const mountain = permanent("Mountain");
    game.currentStepIndex = StepIndex.Upkeep;
    const mark = (source: Permanent, land: Permanent) => {
        source.tapped = false;
        player.manaPool[ManaColour.Colourless] = 2;
        activate(source);
        game.pendingTargeter.onTargeted([land]);
        passPriorityRound();
    };
    mark(tomb, forest);
    mark(tomb, island);
    mark(other, mountain);
    gameEventManager.addEvent(new GameEvent_ChangeCounters(forest, CounterKind.Mire, CounterOperation.Put, 2));
    tomb.controller = opponent;
    moveTestCard(tomb, player.graveyard);
    passPriorityRound();
    expect(forest.subtypes).toEqual([BasicLandType.Swamp]);
    gameEventManager.addEvent(new GameEvent_StepStart(player, StepIndex.Upkeep));
    expect(game.stack.objects).toHaveLength(0);
    const upkeep = () => {
        gameEventManager.addEvent(new GameEvent_StepStart(opponent, StepIndex.Upkeep));
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
    };
    upkeep();
    const choice = game.pendingResolutionChoice;
    expect(choice.player).toBe(opponent);
    expect(new Set(choice.options)).toEqual(new Set([island, forest]));
    choice.submit(opponent, [forest]);
    expect(forest.counters.has(CounterKind.Mire)).toBe(false);
    expect(forest.subtypes).toEqual([BasicLandType.Forest]);
    gameEventManager.addEvent(new GameEvent_ChangeCounters(forest, CounterKind.Mire, CounterOperation.Put, 1));
    upkeep();
    expect(island.subtypes).toEqual([BasicLandType.Island]);
    upkeep();
    expect([forest, mountain].map(land => land.counters.get(CounterKind.Mire))).toEqual([1, 1]);
});

test("a prevented mire counter placement cannot mark a land for later cleanup", () => {
    game.currentStepIndex = StepIndex.Upkeep;
    const tomb = permanent("Cyclopean Tomb");
    const land = permanent("Forest");
    const prevent = (check: EventCheck) => check.removeWhere(event => event instanceof GameEvent_ChangeCounters
        && event.kind === CounterKind.Mire && event.operation === CounterOperation.Put);
    player.manaPool[ManaColour.Colourless] = 2;
    activate(tomb);
    game.pendingTargeter.onTargeted([land]);
    gameEventManager.onCheck(prevent);
    try { passPriorityRound(); }
    finally { gameEventManager.offCheck(prevent); }
    expect(land.subtypes).toEqual([BasicLandType.Forest]);
    gameEventManager.addEvent(new GameEvent_ChangeCounters(land, CounterKind.Mire, CounterOperation.Put, 1));
    moveTestCard(tomb, player.graveyard);
    passPriorityRound();
    gameEventManager.addEvent(new GameEvent_StepStart(player, StepIndex.Upkeep));
    passPriorityRound();
    expect(land.counters.get(CounterKind.Mire)).toBe(1);
    expect(land.subtypes).toEqual([BasicLandType.Forest]);
});

describe("Black Lotus", () => {
    const lotus = cardData.find(card => card.name === "Black Lotus");

    test.each(cardColours)("casts for zero and can immediately tap and sacrifice for three %s mana", colour => {
        const card = addTestCard(lotus, player, player.hand);
        const [cast] = playerActionManager.getCardActions(card, player);
        cast.perform(player);
        passPriorityRound();
        const [artifact] = player.battlefield.objects;
        expect(artifact).toMatchObject({ card: card.card, types: [CardType.Artifact], tapped: false });
        const [activate] = playerActionManager.getCardActions(artifact, player);
        activate.perform(player);

        expect(artifact.tapped).toBe(true);
        expect(player.graveyard.objects.map(object => object.card)).toEqual([card.card]);
        expect(game.stack.objects).toHaveLength(0);
        const choice = game.pendingColourChoice;
        expect(choice.player).toBe(player);
        choice.submit(opponent, colour);
        choice.submit(player, "C" as CardColour);
        expect(game.pendingColourChoice).toBe(choice);
        expect(player.manaPool).toEqual([0, 0, 0, 0, 0, 0]);

        choice.submit(player, colour);
        choice.submit(player, colour);
        expect(game.pendingColourChoice).toBeNull();
        expect(player.manaPool[ManaColour[colour]]).toBe(3);
        expect(player.manaPool.reduce((total, amount) => total + amount, 0)).toBe(3);
    });

    test("the controller chooses and spends the mana while the sacrificed card goes to its owner", () => {
        const artifact = addTestCard(lotus, opponent, player.battlefield);
        artifact.controller = player;
        const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
        expect(playerActionManager.getCardActions(bears, player)).toHaveLength(0);
        artifact.tapped = true;
        expect(playerActionManager.getCardActions(artifact, player)).toHaveLength(0);
        artifact.tapped = false;
        playerActionManager.getCardActions(artifact, player)[0].perform(player);
        expect(game.pendingColourChoice.player).toBe(player);
        game.pendingColourChoice.submit(player, "G");
        expect(opponent.graveyard.objects.map(object => object.card)).toEqual([artifact.card]);
        expect(opponent.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        playerActionManager.getCardActions(bears, player)[0].perform(player);
        expect(player.manaPool[ManaColour.G]).toBe(1);
        passPriorityRound();
        expect(player.battlefield.objects.map(object => object.card)).toEqual([bears.card]);
    });

    test("a prohibited sacrifice leaves Lotus untapped and produces no mana", () => {
        const artifact = addTestCard(lotus, player, player.battlefield);
        const preventSacrifice = (check: EventCheck) => check.removeWhere(event =>
            event instanceof GameEvent_SacrificePermanent && event.permanent === artifact);
        gameEventManager.onCheck(preventSacrifice);
        try {
            expect(playerActionManager.getCardActions(artifact, player)).toHaveLength(0);
            gameEventManager.addEvent(new GameEvent_ActivateAbility(player, artifact, artifact.abilities[0]));
            expect(artifact.tapped).toBe(false);
            expect(artifact.zone).toBe(player.battlefield);
            expect(game.pendingColourChoice).toBeNull();
            expect(player.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        } finally {
            gameEventManager.offCheck(preventSacrifice);
        }
    });
});

describe("Celestial Prism", () => {
    const prism = cardData.find(card => card.name === "Celestial Prism");

    test("casts for three generic mana", () => {
        const card = addTestCard(prism, player, player.hand);
        player.manaPool[ManaColour.Colourless] = 2;
        expect(playerActionManager.getCardActions(card, player)).toHaveLength(0);
        player.manaPool[ManaColour.G] = 1;
        playerActionManager.getCardActions(card, player)[0].perform(player);
        passPriorityRound();
        expect(player.battlefield.objects[0]).toMatchObject({ card: card.card, types: [CardType.Artifact], tapped: false });
        expect(player.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
    });

    test.each(cardColours)("pays two and taps to add one %s mana", colour => {
        const artifact = addTestCard(prism, player, player.battlefield);
        player.manaPool[ManaColour.U] = 1;
        expect(playerActionManager.getCardActions(artifact, player)).toHaveLength(0);
        player.manaPool[ManaColour.R] = 1;
        playerActionManager.getCardActions(artifact, player)[0].perform(player);

        expect(artifact.tapped).toBe(true);
        expect(player.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        expect(game.stack.objects).toHaveLength(0);
        expect(game.pendingColourChoice.player).toBe(player);
        game.pendingColourChoice.submit(player, colour);
        expect(player.manaPool[ManaColour[colour]]).toBe(1);
        expect(player.manaPool.reduce((sum, amount) => sum + amount, 0)).toBe(1);
        expect(artifact.zone).toBe(player.battlefield);

        player.manaPool[ManaColour.Colourless] = 2;
        expect(playerActionManager.getCardActions(artifact, player)).toHaveLength(0);
    });
});

function activateOrb(orb: Permanent) {
    player.manaPool[ManaColour.Colourless] = 1;
    activate(orb);
    expect(orb.tapped).toBe(true);
    expect(player.manaPool[ManaColour.Colourless]).toBe(0);
}

test("Chaos Orb destroys touched nontoken permanents together, then itself", () => {
    const orb = permanent("Chaos Orb");
    const mine = permanent("Forest"), theirs = permanent("Grizzly Bears", opponent);
    const untouched = permanent("Sol Ring");
    const token = moveTestCard(new CardObject(new Card(definition("Grizzly Bears"), opponent, CardKind.Token)), opponent.battlefield);
    activateOrb(orb);
    passPriorityRound();
    const choice = game.pendingResolutionChoice;
    expect(choice.presentation).toBe(CardChoicePresentation.ChaosOrbThrow);
    expect(choice.options).toEqual(expect.arrayContaining([mine, theirs, untouched]));
    for (const invalid of [[orb], [token], [mine, mine]]) {
        choice.submit(player, invalid);
        expect(game.pendingResolutionChoice).toBe(choice);
    }
    const batches: CardObject[][] = [];
    gameEventManager.records.onBatch(records => {
        const departed = records.flatMap(record => record.type === GameRecordType.ZoneChanged ? [record.oldObject] : []);
        if (departed.length) batches.push(departed);
    });
    choice.submit(player, [mine, theirs]);
    expect(batches).toEqual([[mine, theirs], [orb]]);
    expect(player.battlefield.objects).toEqual([untouched]);
    expect(opponent.battlefield.objects).toEqual([token]);
});

test("Chaos Orb destroys itself after a miss, even on an empty battlefield", () => {
    const orb = permanent("Chaos Orb");
    activateOrb(orb);
    passPriorityRound();
    game.pendingResolutionChoice.submit(player, []);
    expect(player.graveyard.objects.at(-1).card).toBe(orb.card);
});

test("Chaos Orb skips its throw if it left and returned before resolution", () => {
    const orb = permanent("Chaos Orb");
    activateOrb(orb);
    const returned = moveTestCard(moveTestCard(orb, player.hand), player.battlefield);
    passPriorityRound();
    expect(game.hasPendingResolutionChoice).toBe(false);
    expect(player.battlefield.objects).toContain(returned);
});

test("A permanent touched by Chaos Orb can regenerate", () => {
    const wall = permanent("Living Wall");
    player.manaPool[ManaColour.Colourless] = 1;
    activate(wall, 1);
    passPriorityRound();
    const orb = permanent("Chaos Orb");
    activateOrb(orb);
    passPriorityRound();
    game.pendingResolutionChoice.submit(player, [wall]);
    expect(wall.tapped).toBe(true);
    expect(player.battlefield.objects).toEqual([wall]);
    expect(player.graveyard.objects.at(-1).card).toBe(orb.card);
});

test("Jade Statue animates on resolution, can attack, and stays a Golem through the end of combat step", () => {
    const statue = permanent("Jade Statue");
    stockLibrary(opponent);
    stockLibrary(player);
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));
    player.manaPool[ManaColour.Colourless] = 2;
    expect(statue.abilities[0].canActivate()).toBe(false);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.BeginningOfCombat));
    player.manaPool[ManaColour.Colourless] = 2;
    activate(statue);
    expect(player.manaPool[ManaColour.Colourless]).toBe(0);
    expect(statue.types).toEqual([CardType.Artifact]);
    passPriorityRound();
    expect(statue.types).toEqual([CardType.Artifact, CardType.Creature]);
    expect(statue.subtypes).toEqual(["Golem"]);
    expect(statue.getPowerToughness()).toEqual({ power: 3, toughness: 6 });
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerActions.DeclareAttacker(statue).perform(player, [opponent]);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));
    expect(opponent.life).toBe(17);
    expect(statue.hasType(CardType.Creature)).toBe(true);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.SecondMain));
    expect(statue.types).toEqual([CardType.Artifact]);
    expect(statue.subtypes).toEqual([]);
    expect(statue.tapped).toBe(true);
});

test("a Jade Statue that leaves before resolution does not animate when it returns", () => {
    const statue = permanent("Jade Statue");
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));
    player.manaPool[ManaColour.Colourless] = 2;
    activate(statue);
    expect(game.stack.objects).toHaveLength(1);
    const returned = moveTestCard(moveTestCard(statue, player.hand), player.battlefield);
    passPriorityRound();
    expect(returned.types).toEqual([CardType.Artifact]);
    expect(returned.subtypes).toEqual([]);
});

test("Kormus Bell animates every Swamp, including dual lands and Swamps played later", () => {
    const dual = permanent("Underground Sea", opponent);
    const island = permanent("Island");
    const bell = permanent("Kormus Bell");
    const swamp = permanent("Swamp");
    for (const land of [dual, swamp]) {
        expect(land.types).toEqual([CardType.Land, CardType.Creature]);
        expect(land.getPowerToughness()).toEqual({ power: 1, toughness: 1 });
        expect(land.colours).toEqual(new Set(["B"]));
    }
    expect(dual.subtypes).toContain(BasicLandType.Island);
    expect(swamp.canPayTapCost).toBe(false);
    expect(island.types).toEqual([CardType.Land]);
    moveTestCard(bell, player.graveyard);
    expect(swamp.types).toEqual([CardType.Land]);
    expect(dual.colours.size).toBe(0);
    activate(swamp);
    expect(player.manaPool[ManaColour.B]).toBe(1);
});

test("Kormus Bell's land and colour words independently follow text changes", () => {
    const bell = permanent("Kormus Bell");
    const swamp = permanent("Swamp");
    const forest = permanent("Forest", opponent);
    gameEventManager.effects.layers.register({ select: () => [bell], changes: [
        replaceRulesWord({ kind: WordKind.BasicLandType, from: BasicLandType.Swamp, to: BasicLandType.Forest }),
        replaceRulesWord({ kind: WordKind.Colour, from: "B", to: "R" }),
    ] });
    expect(swamp.types).toEqual([CardType.Land]);
    expect(forest.colours).toEqual(new Set(["R"]));
    expect(forest.getPowerToughness()).toEqual({ power: 1, toughness: 1 });
});

test("Juggernaut must attack when able and only non-Walls can block it", () => {
    const juggernaut = permanent("Juggernaut");
    const wall = permanent("Living Wall", opponent);
    const bear = permanent("Grizzly Bears", opponent);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    expect(CombatManager.canConfirmAttackers()).toBe(true); // Summoning sickness.
    stockLibrary(opponent);
    stockLibrary(player);
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    expect(CombatManager.canConfirmAttackers()).toBe(false);
    new PlayerActions.DeclareAttacker(juggernaut).perform(player, [opponent]);
    expect(CombatManager.canConfirmAttackers()).toBe(true);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
    expect(CombatManager.canBlockAttacker(wall, juggernaut)).toBe(false);
    expect(CombatManager.canBlockAttacker(bear, juggernaut)).toBe(true);
});

test("Nevinyrral's Disk pays one mana and taps, then destroys all three permanent types together", () => {
    const disk = permanent("Nevinyrral's Disk");
    const artifactCreature = permanent("Juggernaut", opponent);
    const enchantment = permanent("Crusade");
    const land = permanent("Island", opponent);
    player.manaPool[ManaColour.Colourless] = 1;
    expect(disk.tapped).toBe(true);
    expect(playerActionManager.getCardActions(disk, player)).toHaveLength(0);
    gameEventManager.addEvent(new GameEvent_UntapCard(disk));
    activate(disk, 1);
    expect(disk.tapped).toBe(true);
    expect(player.manaPool[ManaColour.Colourless]).toBe(0);
    expect(disk.zone).toBe(player.battlefield);
    const creature = permanent("Grizzly Bears", opponent);
    const batches: CardObject[][] = [];
    gameEventManager.records.onBatch(records => {
        const moves = records.flatMap(record => record.type === GameRecordType.ZoneChanged ? [record.oldObject] : []);
        if (moves.length) batches.push(moves);
    });
    passPriorityRound();
    expect(batches).toHaveLength(1);
    expect(new Set(batches[0])).toEqual(new Set([disk, artifactCreature, enchantment, creature]));
    expect(batches[0]).toHaveLength(4);
    expect(opponent.battlefield.objects).toEqual([land]);
    expect(player.battlefield.objects).toHaveLength(0);
});

test("removing Nevinyrral's Disk in response leaves its activated ability on the stack", () => {
    const disk = permanent("Nevinyrral's Disk");
    const ring = permanent("Sol Ring", opponent);
    gameEventManager.addEvent(new GameEvent_UntapCard(disk));
    player.manaPool[ManaColour.Colourless] = 1;
    activate(disk, 1);
    moveTestCard(disk, player.hand);
    passPriorityRound();
    expect(opponent.graveyard.objects[0].card).toBe(ring.card);
    expect(player.hand.objects[0].card).toBe(disk.card);
});

test("Time Vault can decline a skip, untap by another effect, and take the extra turn it grants", () => {
    const vault = permanent("Time Vault");
    expect(vault.tapped).toBe(true);
    stockLibrary(opponent);
    stockLibrary(player);
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    expect(game.pendingOptionalChoice).toBeNull();
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    const choice = game.pendingOptionalChoice;
    expect(choice.player).toBe(player);
    choice.submit(opponent, OptionalDecision.Accept);
    expect(game.pendingOptionalChoice).toBe(choice);
    choice.submit(player, OptionalDecision.Decline);
    expect(game.currentTurnPlayer()).toBe(player);
    expect(vault.tapped).toBe(true);

    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));
    gameEventManager.addEvent(new GameEvent_UntapCard(vault));
    activate(vault, 3);
    expect(vault.tapped).toBe(true);
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    game.pendingOptionalChoice.submit(player, OptionalDecision.Decline);
    expect(game.currentTurnPlayer()).toBe(player);
    expect(vault.tapped).toBe(true);
});

test("skipping a regular turn untaps only the chosen Time Vault and emits no turn-start record for its controller", () => {
    const first = permanent("Time Vault", opponent);
    const second = permanent("Time Vault", opponent);
    const starts: Player[] = [];
    gameEventManager.records.on(GameRecordType.TurnStarted, record => starts.push(record.player));
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    expect(starts).toEqual([]);
    expect(opponent.lastTurnStartedAt).toBe(-1);
    const choice = game.pendingReplacementChoice;
    if (choice?.kind !== ResolutionChoiceKind.ReplacementOrder) throw new Error("Expected a replacement choice");
    expect(choice.options).toEqual([`Untap ${first.logName}`, `Untap ${second.logName}`]);
    choice.submit(opponent, 1);
    game.pendingOptionalChoice.submit(opponent, OptionalDecision.Accept);
    expect([first.tapped, second.tapped]).toEqual([true, false]);
    expect(starts).toEqual([player]);
    expect(game.turnNumber).toBe(1);
    expect(opponent.lastTurnStartedAt).toBe(-1);
});

test("Time Vault can skip an extra turn, and an untapped Vault offers no choice", () => {
    const vault = permanent("Time Vault");
    game.addExtraTurn(player);
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    game.pendingOptionalChoice.submit(player, OptionalDecision.Accept);
    expect(game.currentTurnPlayer()).toBe(opponent);
    expect(vault.tapped).toBe(false);
    stockLibrary(opponent);
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    expect(game.currentTurnPlayer()).toBe(player);
    expect(game.pendingOptionalChoice).toBeNull();
});

describe("Illusionary Mask", () => {
    function pay(mask: Permanent, spend: ManaAmount) {
        activate(mask);
        game.pendingXChoice.submit(player, spend.reduce((sum, n) => sum + n, 0));
        game.pendingManaSpendChoice?.submit(player, spend);
    }

    function maskedSpell(name: string, spend: ManaAmount) {
        const card = inHand(name);
        const mask = permanent("Illusionary Mask");
        spend.forEach((amount, i) => player.manaPool[i] += amount);
        pay(mask, spend);
        // Destroying the source while its activation is on the stack changes neither instruction.
        moveTestCard(mask, player.graveyard);
        passPriorityRound();
        game.pendingResolutionChoice.submit(player, [card]);
        return game.stack.objects.at(-1) as Spell;
    }

    function maskedCreature(name = "Sea Serpent"): Permanent {
        maskedSpell(name, [0, 6, 0, 0, 0, 0]);
        passPriorityRound();
        return player.battlefield.objects.at(-1);
    }

    test("pays chosen mana up front, chooses privately on resolution, and can decline", () => {
        const mask = permanent("Illusionary Mask");
        inHand("Grizzly Bears");
        player.manaPool[ManaColour.U] = player.manaPool[ManaColour.G] = 2;
        activate(mask);
        game.pendingXChoice.submit(player, 2);
        const choice = game.pendingManaSpendChoice;
        choice.submit(player, [0, 3, 0, 0, 0, 0]);
        expect(game.pendingManaSpendChoice).toBe(choice);
        choice.submit(player, [0, 2, 0, 0, 0, 0]);
        expect(player.manaPool).toEqual([0, 0, 0, 0, 2, 0]);
        expect(mask.canActivate(mask.abilities[0], player)).toBe(false);
        const merfolk = inHand("Merfolk of the Pearl Trident");
        passPriorityRound();
        expect(game.pendingResolutionChoice.visibility).toBe(CardChoiceVisibility.Private);
        expect(game.pendingResolutionChoice.options).toEqual([merfolk]);
        game.pendingResolutionChoice.cancel(player);
        expect(merfolk.zone).toBe(player.hand);
        expect(game.stack.objects).toHaveLength(0);
    });

    test("keeps an activation tax separate from X and pays a creature-spell tax on the face-down cast", () => {
        const mask = permanent("Illusionary Mask");
        const merfolk = inHand("Merfolk of the Pearl Trident");
        inHand("Llanowar Elves");
        const tax = ({ events }: EventCheck) => {
            for (const event of events) {
                if (!(event instanceof GameEvent_CheckManaCost)) continue;
                if (event.action === ManaCostAction.ActivateAbility && event.source === mask)
                    event.cost[ManaColour.Generic]++;
                if (event.action === ManaCostAction.CastSpell && event.source.faceDown)
                    event.cost[ManaColour.R]++;
            }
        };
        gameEventManager.onCheck(tax);
        try {
            player.manaPool[ManaColour.U] = player.manaPool[ManaColour.G] = 1;
            pay(mask, [0, 1, 0, 0, 0, 0]);
            expect(player.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
            player.manaPool[ManaColour.R] = 1;
            passPriorityRound();
            expect(game.pendingResolutionChoice.options).toEqual([merfolk]);
            game.pendingResolutionChoice.submit(player, [merfolk]);
            expect(game.stack.objects.at(-1)).toMatchObject({ faceDown: true });
            expect(player.manaPool[ManaColour.R]).toBe(0);
        } finally { gameEventManager.offCheck(tax); }
    });

    test("zero mana can cast a creature with X in its mana cost and no fixed cost", () => {
        const card = addTestCard({ ...definition("Clockwork Beast"), cost: "{X}" }, player, player.hand);
        const mask = permanent("Illusionary Mask");
        pay(mask, [0, 0, 0, 0, 0, 0]);
        passPriorityRound();
        game.pendingResolutionChoice.submit(player, [card]);
        expect(game.stack.objects.at(-1)).toMatchObject({ faceDown: true, chosenX: 0 });
    });

    test("casts a counterable colourless creature and reveals a countered spell", () => {
        const spell = maskedSpell("Sea Serpent", [0, 6, 0, 0, 0, 0]);
        expect(spell).toBeInstanceOf(Spell);
        expect(spell).toMatchObject({ faceDown: true, name: "", power: 2, toughness: 2, cost: undefined,
            types: [CardType.Creature], subtypes: [], abilities: [], colours: new Set() });
        const counter = inHand("Counterspell", opponent);
        gameEventManager.addEvent(new GameEvent_Advance());
        opponent.manaPool[ManaColour.U] = 2;
        new PlayerActions.PlayCard(counter).perform(opponent);
        game.pendingTargeter.onTargeted([spell], opponent);
        passPriorityRound();
        expect(player.graveyard.objects.at(-1).name).toBe("Sea Serpent");
        expect(game.stack.objects).toHaveLength(0);
    });

    test.each(["tap", "regenerate", "deal damage", "receive damage"])("turns up before %s", action => {
        const creature = maskedCreature();
        const bolt = inHand("Lightning Bolt", opponent);
        expect(creature.faceDown).toBe(true);
        const outcomes: GameRecordType[] = [];
        const stop = gameEventManager.records.onBatch(batch => outcomes.push(...batch.map(record => record.type)));
        if (action === "tap") gameEventManager.addEvent(new GameEvent_TapCard(creature));
        if (action === "regenerate") gameEventManager.addEvent(new GameEvent_RegeneratePermanent(creature));
        if (action === "deal damage") gameEventManager.addEvent(new GameEvent_DealDamage(creature, opponent, 1));
        if (action === "receive damage") gameEventManager.addEvent(new GameEvent_DealDamage(bolt, creature, 2));
        expect(creature.faceDown).toBe(false);
        stop();
        expect(outcomes).toEqual([GameRecordType.TurnedFaceUp, action === "tap" || action === "regenerate"
            ? GameRecordType.BecomesTapped : GameRecordType.DamageDealt]);
        expect(creature.name).toBe("Sea Serpent");
        expect(creature.tapped).toBe(action === "tap" || action === "regenerate");
        expect(creature.damageTaken).toBe(action === "receive damage" ? 2 : 0);
    });

    test("previewing or preventing a tap keeps the creature face down, including a regeneration tap", () => {
        const creature = maskedCreature();
        expect(gameEventManager.checkEvent(new GameEvent_TapCard(creature))).toBe(true);
        expect(creature.faceDown).toBe(true);
        const preventTap = (check: EventCheck) => {
            check.removeWhere(event => event instanceof GameEvent_TapCard && event.permanent === creature);
        };
        gameEventManager.onCheck(preventTap);
        try {
            creature.damageTaken = 1;
            gameEventManager.addEvent(new GameEvent_RegeneratePermanent(creature));
            expect(creature.damageTaken).toBe(0);
            expect(creature.tapped).toBe(false);
            expect(creature.faceDown).toBe(true);
        } finally { gameEventManager.offCheck(preventTap); }
    });

    test.each([true, false])("the controller chooses whether Mask turns up before a tap is replaced: %s", maskFirst => {
        const creature = maskedCreature("Air Elemental");
        const tapped = vi.fn();
        gameEventManager.records.onBatch(records => {
            if (records.some(record => record.type === GameRecordType.BecomesTapped && record.permanent === creature)) tapped();
        });
        gameEventManager.effects.startContinuous(makeAbility({ parts: {} }, creature), {
            kind: ContinuousEffectKind.EventCheck, playerOrdered: check => {
                if (check.event instanceof GameEvent_TapCard && check.event.permanent === creature)
                    check.replace(undefined, { player, label: "Skip this tap" });
            },
        });
        const tap = new GameEvent_TapCard(creature);
        expect(gameEventManager.checkEvent(tap)).toBe(true);
        expect(game.pendingReplacementChoice).toBeNull();
        gameEventManager.addEvent(tap);
        const choice = game.pendingReplacementChoice;
        if (choice?.kind !== ResolutionChoiceKind.ReplacementOrder) throw new Error("Expected a replacement choice");
        const index = choice.options.findIndex(label => maskFirst ? label.startsWith("Turn ") : label === "Skip this tap");
        choice.submit(opponent, index);
        expect(game.pendingReplacementChoice).toBe(choice);
        expect(creature.faceDown).toBe(true);
        choice.submit(player, index);
        expect(game.pendingReplacementChoice).toBeNull();
        expect(creature.faceDown).toBe(!maskFirst);
        expect(creature.tapped).toBe(false);
        expect(tapped).not.toHaveBeenCalled();
    });

    test.each([true, false])("Mask rechecks combat assignment after the chosen effect: %s", maskFirst => {
        const attacker = maskedCreature("Air Elemental");
        CombatManager.attackingCreatures.set(attacker, opponent);
        CombatManager.confirmBlocks();
        gameEventManager.effects.startContinuous(makeAbility({ parts: {} }, attacker), {
            kind: ContinuousEffectKind.EventCheck, playerOrdered: check => {
                if (check.event instanceof GameEvent_CheckCombatDamageAssignment && check.event.source === attacker && attacker.faceDown)
                    check.replace(undefined, { player, label: "Skip face-down assignment" });
            },
        });
        CombatManager.assignCombatDamage();
        const choice = game.pendingReplacementChoice;
        if (choice?.kind !== ResolutionChoiceKind.ReplacementOrder) throw new Error("Expected a replacement choice");
        expect(opponent.life).toBe(20);
        expect(attacker.faceDown).toBe(true);
        choice.submit(player, choice.options.findIndex(label => maskFirst ? label.startsWith("Turn ") : label.startsWith("Skip ")));
        expect(game.pendingReplacementChoice).toBeNull();
        expect(attacker.faceDown).toBe(!maskFirst);
        expect(opponent.life).toBe(maskFirst ? 16 : 20);
    });

    test("a blocked creature stays face down when its blocker leaves before assignment", () => {
        const attacker = maskedCreature();
        const blocker = permanent("Grizzly Bears", opponent);
        CombatManager.attackingCreatures.set(attacker, opponent);
        CombatManager.blockingCreatures.set(blocker, new Set([attacker]));
        CombatManager.confirmBlocks();
        moveTestCard(blocker, opponent.hand);
        CombatManager.assignCombatDamage();
        expect(attacker.faceDown).toBe(true);
        expect(opponent.life).toBe(20);
    });

    test("Clockwork Beast skips entry counters and assigns its face-up power of zero", () => {
        const beast = maskedCreature("Clockwork Beast");
        expect(beast.counters.size).toBe(0);
        expect(beast.power).toBe(2);
        const attacker = permanent("Grizzly Bears", opponent);
        CombatManager.attackingCreatures.set(attacker, player);
        CombatManager.blockingCreatures.set(beast, new Set([attacker]));
        CombatManager.confirmBlocks();
        expect(beast.faceDown).toBe(true);
        CombatManager.assignCombatDamage();
        expect(attacker.damageTaken).toBe(0);
        expect(beast.faceDown).toBe(false);
        expect(beast.power).toBe(0);
        expect(opponent.life).toBe(20);
    });

    test("turning face up enables protection before the incoming damage is dealt", () => {
        maskedSpell("Black Knight", [0, 0, 2, 0, 0, 0]);
        passPriorityRound();
        const knight = player.battlefield.objects.at(-1);
        gameEventManager.addEvent(new GameEvent_DealDamage(inHand("Savannah Lions", opponent), knight, 3));
        expect(knight.faceDown).toBe(false);
        expect(knight.damageTaken).toBe(0);
        expect(knight.zone).toBe(player.battlefield);
    });

    test("a competing prevention effect can prevent the whole hit before the Mask applies", () => {
        const creature = maskedCreature();
        const bolt = inHand("Lightning Bolt", opponent);
        const stop = gameEventManager.effects.damagePrevention.register({ kind: DamagePreventionKind.Points,
            target: creature, amount: 3 }, { object: bolt });
        gameEventManager.addEvent(new GameEvent_DealDamage(bolt, creature, 3));
        const choice = game.pendingReplacementChoice;
        if (!choice || !("options" in choice)) throw new Error("Expected replacement order choice");
        choice.submit(player, choice.options.findIndex(label => label.includes("shield")));
        expect(creature.faceDown).toBe(true);
        expect(creature.damageTaken).toBe(0);
        stop();
    });
});

describe("Sunglasses of Urza", () => {
    test("only its controller can autotap a Plains for Lightning Bolt, even while Sunglasses is tapped", () => {
        const glasses = permanent("Sunglasses of Urza");
        glasses.tapped = true;
        const plains = permanent("Plains");
        permanent("Plains", opponent);
        const bolt = inHand("Lightning Bolt");
        expect(playerActionManager.canPayForSpell(inHand("Lightning Bolt", opponent), opponent)).toBe(false);
        new PlayerActions.PlayCard(bolt).perform(player);
        game.pendingTargeter.onTargeted([opponent]);
        expect(plains.tapped).toBe(true);
        expect(player.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        passPriorityRound();
        expect(opponent.life).toBe(17);
        moveTestCard(glasses, player.graveyard);
        player.manaPool[ManaColour.W] = 1;
        expect(playerActionManager.canPayForSpell(inHand("Lightning Bolt"), player)).toBe(false);
    });

    test.each([["Pay {W}", ManaColour.R], ["Pay {R}", ManaColour.W]] as const)(
        "Dragon Whelp offers both colours and debits the selected one (%s)", (label, left) => {
            permanent("Sunglasses of Urza");
            const whelp = permanent("Dragon Whelp");
            player.manaPool[ManaColour.W] = player.manaPool[ManaColour.R] = 1;
            activate(whelp, 1);
            const choice = game.pendingOptionChoice;
            expect(choice.options.toSorted()).toEqual(["Pay {R}", "Pay {W}"]);
            choice.submit(player, choice.options.indexOf(label));
            expect(player.manaPool[left]).toBe(1);
            expect(player.manaPool.reduce((sum, n) => sum + n)).toBe(1);
            passPriorityRound();
            expect(whelp.getPowerToughness().power).toBe(3);
        });

    test("changing either colour word changes the displayed permission and the payment", () => {
        const glasses = permanent("Sunglasses of Urza");
        gameEventManager.effects.layers.register({ select: () => [glasses], changes: [
            replaceRulesWord({ kind: WordKind.Colour, from: "W", to: "G" }),
            replaceRulesWord({ kind: WordKind.Colour, from: "R", to: "U" }),
        ] });
        expect(glasses.abilities[0].getRulesText()).toBe("You may spend green mana as though it were blue mana.");
        player.manaPool[ManaColour.W] = 1;
        expect(playerActionManager.canPayForSpell(inHand("Lightning Bolt"), player)).toBe(false);
        const merfolk = inHand("Merfolk of the Pearl Trident");
        expect(playerActionManager.canPayForSpell(merfolk, player)).toBe(false);
        player.manaPool[ManaColour.G] = 1;
        new PlayerActions.PlayCard(merfolk).perform(player);
        expect(player.manaPool).toEqual([1, 0, 0, 0, 0, 0]);
    });

    test("Illusionary Mask records the actual colour spent on X", () => {
        permanent("Sunglasses of Urza");
        const mask = permanent("Illusionary Mask");
        const goblins = inHand("Mons's Goblin Raiders");
        player.manaPool[ManaColour.W] = 1;
        activate(mask);
        game.pendingXChoice.submit(player, 1);
        const choice = game.pendingManaSpendChoice;
        expect(choice.canPay([0, 0, 0, 1, 0, 0])).toBe(false);
        choice.submit(player, [1, 0, 0, 0, 0, 0]);
        expect(player.manaPool[ManaColour.W]).toBe(0);
        passPriorityRound();
        expect(game.pendingResolutionChoice.options).toContain(goblins);
    });
});

test("The Hive spends five mana and taps to create a distinct flying Wasp on each resolution", () => {
    const hive = permanent("The Hive");
    player.manaPool[ManaColour.Colourless] = 4;
    activate(hive);
    expect(hive.tapped).toBe(false);
    expect(game.stack.objects).toHaveLength(0);

    player.manaPool[ManaColour.Colourless] = 10;
    activate(hive);
    expect(hive.tapped).toBe(true);
    expect(player.manaPool[ManaColour.Colourless]).toBe(5);
    activate(hive);
    expect(game.stack.objects).toHaveLength(1);
    expect(player.battlefield.objects).toEqual([hive]);

    passPriorityRound();
    const first = player.battlefield.objects[1];
    expect(first.card.kind).toBe(CardKind.Token);
    expect(first).toMatchObject({ name: "Wasp", power: 1, toughness: 1, cost: undefined, tapped: false,
        types: [CardType.Artifact, CardType.Creature], subtypes: ["Insect"], controlledSinceTurnStart: false });
    expect(first.colours.size).toBe(0);
    expect(first.hasKeyword(Keyword.Flying)).toBe(true);

    gameEventManager.addEvent(new GameEvent_UntapCard(hive));
    activate(hive);
    passPriorityRound();
    const second = player.battlefield.objects[2];
    expect(second.card).not.toBe(first.card);
    expect(second.card.def).toBe(first.card.def);
    expect(second.abilities[0]).not.toBe(first.abilities[0]);
    expect(player.manaPool[ManaColour.Colourless]).toBe(0);
});

test("The Hive's activator owns and controls the Wasp even after losing the source", () => {
    const hive = permanent("The Hive", opponent);
    hive.controller = player;
    player.manaPool[ManaColour.Colourless] = 5;
    activate(hive);
    hive.controller = opponent;
    moveTestCard(hive, opponent.graveyard);
    passPriorityRound();
    const [wasp] = player.battlefield.objects;
    expect(wasp.name).toBe("Wasp");
    expect(wasp.owner).toBe(player);
    expect(wasp.controller).toBe(player);
});
