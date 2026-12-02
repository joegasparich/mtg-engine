import playerActionManager,{ type ActionTarget,targetCandidates } from "@engine/actions/PlayerActionManager";
import { PlayerAction_ActivateAbility } from "@engine/actions/PlayerAction_ActivateAbility";
import { CombatManager } from "@engine/CombatManager";
import { CounterKind,CounterOperation } from "@engine/Counters";
import {
    GameEvent_ChangeCardZone,GameEvent_ChangeCounters,GameEvent_Cleanup,GameEvent_DealDamage,GameEvent_DestroyPermanent,GameEvent_GoToStep,
    GameEvent_StepStart,
} from "@engine/events";
import { GameEvent_BecomeBlocked } from "@engine/events/GameEvent_BecomeBlocked";
import { GameEvent_CheckCombatDamageAssignment } from "@engine/events/GameEvent_CombatDamageChoice";
import { GameEvent_CheckManaCost } from "@engine/events/GameEvent_CheckManaCost";
import { OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import Game,{ game } from "@engine/Game";
import { type CardObject,Permanent,Spell,StackAbility } from "@engine/GameObject";
import { type ManaAmount,ManaColour } from "@engine/mana";
import { canSeeCard,observeGame } from "@engine/PlayerObservation";
import type Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { addTestCard,passPriorityRound,startMainPhase,stockLibrary } from "@engine/tests/testData";
import { CardSet,CardType,Keyword } from "~/defs";
import { cardData } from "~/index";

let first: Player;
let second: Player;

const emit = gameEventManager.addEvent.bind(gameEventManager);
const card = (name: string) => cardData.find(card => card.name === name && card.printing?.set === CardSet.Legends)
    ?? cardData.find(card => card.name === name);
const permanent = (name: string, player = first) => addTestCard(card(name), player, player.battlefield);
const hand = (name: string, player = first) => addTestCard(card(name), player, player.hand);
const resolve = () => passPriorityRound();
const step = (index: StepIndex) => emit(new GameEvent_GoToStep(index));
const counter = (card: Permanent, kind: CounterKind, amount = 1) => emit(new GameEvent_ChangeCounters(card, kind, CounterOperation.Put, amount));
const upkeep = () => emit(new GameEvent_StepStart(first, StepIndex.Upkeep));

function start(infiniteMana = true) {
    for (const player of game.players) stockLibrary(player, 8);
    startMainPhase({ openingHandSize: 0 });
    game.infiniteMana = infiniteMana;
}

function mana(amount: ManaAmount) {
    first.manaPool = amount;
}

function cast(object: CardObject, targets: ActionTarget[] = []) {
    const action = playerActionManager.getCardActions(object, object.owner)[0];
    expect(action, object.name).toBeDefined();
    action.perform(object.owner);
    if (targets.length) game.pendingTargeter.onTargeted(targets);
    expect(game.stack.objects.at(-1)).toBeInstanceOf(Spell);
}

function activate(object: Permanent, index = 0, targets: ActionTarget[] = []) {
    const actions = playerActionManager.getCardActions(object, object.controller)
        .filter(action => action instanceof PlayerAction_ActivateAbility);
    expect(actions[index], object.name).toBeDefined();
    actions[index].perform(object.controller);
    if (targets.length) game.pendingTargeter.onTargeted(targets);
}

function attach(name: string, host: Permanent, player = first) {
    const move = new GameEvent_ChangeCardZone(hand(name, player), player.battlefield, { attachedTo: host });
    emit(move);
    return move.newObject as Permanent;
}

function beginAttack(attacker: Permanent) {
    step(StepIndex.DeclareAttackers);
    CombatManager.attackingCreatures.set(attacker, second);
    CombatManager.confirmAttackers();
}

beforeEach(() => {
    Game.init();
    first = game.addPlayer([]);
    second = game.addPlayer([]);
});

test("Rampage triggers once for the whole declaration and counts blockers as it resolves", () => {
    const giant = permanent("Craw Giant");
    const blockers = ["Grizzly Bears", "Barbary Apes", "Moss Monster"].map(name => permanent(name, second));
    start();
    beginAttack(giant);
    for (const blocker of blockers) CombatManager.blockingCreatures.set(blocker, new Set([giant]));
    CombatManager.confirmBlocks();
    game.declarationPlayer = null;
    expect(gameEventManager.records.thisTurn(GameRecordType.BecomesBlocked)).toHaveLength(1);
    emit(new GameEvent_DestroyPermanent(blockers[2]));
    expect(game.stack.objects.filter(ability => ability instanceof StackAbility)).toHaveLength(1);
    game.stack.resolveAll();
    expect([giant.power, giant.toughness]).toEqual([8, 6]);
    emit(new GameEvent_DestroyPermanent(blockers[1]));
    expect([giant.power, giant.toughness]).toEqual([8, 6]);
    emit(new GameEvent_Cleanup(first));
    expect([giant.power, giant.toughness]).toEqual([6, 4]);
});

test("bands with other can band with an eligible creature without the keyword and assign damage only as a pair", () => {
    permanent("Adventurers' Guildhouse");
    const greenLegend = permanent("Bartel Runeaxe");
    const otherLegend = permanent("Lady Evangela");
    const ordinary = permanent("Grizzly Bears");
    const blocker = permanent("Moss Monster", second);
    start();
    step(StepIndex.DeclareAttackers);
    for (const attacker of [greenLegend, otherLegend, ordinary]) CombatManager.attackingCreatures.set(attacker, second);
    expect(greenLegend.hasKeyword(Keyword.BandsWithOther)).toBe(true);
    expect(otherLegend.hasKeyword(Keyword.BandsWithOther)).toBe(false);
    expect(CombatManager.setAttackingBands(first, [[greenLegend, ordinary]])).toBe(false);
    expect(CombatManager.setAttackingBands(first, [[greenLegend, otherLegend]])).toBe(true);
    const lone = new GameEvent_CheckCombatDamageAssignment(blocker, [greenLegend]);
    const pair = new GameEvent_CheckCombatDamageAssignment(blocker, [greenLegend, otherLegend]);
    gameEventManager.checkEvent(lone);
    gameEventManager.checkEvent(pair);
    expect(lone.player).toBe(second);
    expect(pair.player).toBe(first);
});

test("Revelation and Field of Dreams expose only their specified zone cards to opponents", () => {
    start();
    const secret = hand("Grizzly Bears", second);
    const below = second.library.objects.at(-2);
    const top = second.library.getTopCard();
    expect([canSeeCard(game, first, secret), canSeeCard(game, first, top)]).toEqual([false, false]);
    const revelation = permanent("Revelation");
    expect(observeGame(game, first).players[second.id].hand.map(card => card?.name)).toEqual(["Grizzly Bears"]);
    const field = permanent("Field of Dreams");
    expect(canSeeCard(game, first, below)).toBe(false);
    expect(observeGame(game, first).players[second.id].libraryTop?.id).toBe(top.id);
    emit(new GameEvent_DestroyPermanent(field));
    emit(new GameEvent_DestroyPermanent(revelation));
    expect([canSeeCard(game, first, secret), canSeeCard(game, first, top)]).toEqual([false, false]);
});

test("Avoid Fate counters an instant targeting a permanent you control", () => {
    const creature = permanent("Grizzly Bears");
    const fate = hand("Avoid Fate");
    const bolt = hand("Lightning Bolt", second);
    start();
    game.stack.spellCast(second, bolt, [creature]);
    const spell = game.stack.objects[0];
    cast(fate, [spell]);
    resolve();
    expect(second.graveyard.objects.map(card => card.name)).toContain("Lightning Bolt");
    expect(creature.damageTaken).toBe(0);
});

test("Rust can target an artifact's activated ability and removes it without resolving", () => {
    const barrier = permanent("Relic Barrier");
    const target = permanent("Sol Ring", second);
    const rust = hand("Rust");
    start();
    activate(barrier, 0, [target]);
    const ability = game.stack.objects[0];
    expect(ability).toBeInstanceOf(StackAbility);
    playerActionManager.getCardActions(rust, first)[0].perform(first);
    expect(targetCandidates(game.pendingTargeter)).toEqual([ability]);
    game.pendingTargeter.onTargeted([ability]);
    resolve();
    expect(game.stack.objects).toHaveLength(0);
    expect(target.tapped).toBe(false);
    expect(barrier.tapped).toBe(true);
});

test("Cocoon taps and holds its creature, then hatches after three upkeep counters are removed", () => {
    const creature = permanent("Grizzly Bears");
    start();
    const cocoon = attach("Cocoon", creature);
    resolve();
    expect(creature.tapped).toBe(true);
    expect(cocoon.counters.get(CounterKind.Pupa)).toBe(3);
    game.addExtraTurn(first);
    step(StepIndex.Untap);
    expect(creature.tapped).toBe(true);
    step(StepIndex.Upkeep);
    game.stack.resolveAll();
    for (let index = 0; index < 3; index++) {
        upkeep();
        game.stack.resolveAll();
    }
    expect(cocoon.retired).toBe(true);
    expect(creature.counters.get(CounterKind.PlusOnePlusOne)).toBe(1);
    expect(creature.hasKeyword(Keyword.Flying)).toBe(true);
});

test("Living Plane animates each land without changing its land type or mana ability", () => {
    const forest = permanent("Forest", second);
    start();
    const plane = permanent("Living Plane");
    expect(forest.types).toEqual([CardType.Land, CardType.Creature]);
    expect([forest.power, forest.toughness]).toEqual([1, 1]);
    expect(forest.subtypes).toContain("Forest");
    expect(forest.abilities.some(ability => ability.def.isManaAbility)).toBe(true);
    emit(new GameEvent_DestroyPermanent(plane));
    expect(forest.types).toEqual([CardType.Land]);
});

test("Rabid Wombat gains +2/+2 for each attached Aura regardless of its controller", () => {
    const wombat = permanent("Rabid Wombat");
    start();
    const firstAura = attach("Holy Strength", wombat);
    attach("Unholy Strength", wombat, second);
    expect([wombat.power,wombat.toughness]).toEqual([7, 8]);
    emit(new GameEvent_DestroyPermanent(firstAura));
    expect([wombat.power,wombat.toughness]).toEqual([4, 4]);
});

test("Whirling Dervish gets one counter at end step after damage to an opponent", () => {
    const dervish = permanent("Whirling Dervish");
    start();
    emit(new GameEvent_DealDamage(dervish, second, 1));
    emit(new GameEvent_DealDamage(dervish, second, 1));
    step(StepIndex.End);
    game.stack.resolveAll();
    expect(dervish.counters.get(CounterKind.PlusOnePlusOne)).toBe(1);
});

test("Winter Blast taps every target and only damages creatures with flying", () => {
    const flyer = permanent("Air Elemental", second);
    const walker = permanent("Moss Monster", second);
    const blast = hand("Winter Blast");
    start();
    playerActionManager.getCardActions(blast, first)[0].perform(first);
    game.pendingXChoice.submit(first, 2);
    game.pendingTargeter.onTargeted([flyer, walker]);
    resolve();
    expect([flyer.tapped, walker.tapped]).toEqual([true, true]);
    expect([flyer.damageTaken, walker.damageTaken]).toEqual([2, 0]);
});

test("Wood Elemental sets its base stats from the untapped Forests sacrificed", () => {
    const lands = ["Forest", "Forest", "Forest", "Island"].map(name => permanent(name));
    const elemental = hand("Wood Elemental");
    start();
    lands[2].tapped = true;
    cast(elemental);
    resolve();
    expect(game.pendingResolutionChoice?.options).toEqual(lands.slice(0, 2));
    game.pendingResolutionChoice.submit(first, lands.slice(0, 2));
    expect(game.pendingResolutionChoice?.sourceName).toBeUndefined();
    const result = first.battlefield.objects.find(card => card.name === "Wood Elemental");
    expect([result?.power,result?.toughness]).toEqual([2, 2]);
    expect(lands.slice(0, 2).every(land => land.retired)).toBe(true);
});

test.each([["Black", ManaColour.B], ["Blue", ManaColour.U], ["Green", ManaColour.G], ["Red", ManaColour.R], ["White", ManaColour.W]] as const)(
    "%s Mana Battery turns removed charge counters into mana", (colour, manaColour) => {
        const battery = permanent(colour + " Mana Battery");
        start();
        counter(battery, CounterKind.Charge, 2);
        activate(battery, 1);
        expect(game.pendingCounterCountChoice?.max).toBe(2);
        game.pendingCounterCountChoice.submit(first, 1);
        expect(battery.counters.get(CounterKind.Charge)).toBe(1);
        expect(first.manaPool[manaColour]).toBe(2);
        expect(game.stack.objects).toHaveLength(0);
    },
);

test("a Mana Battery can remove enough charge counters to fund a spell during casting", () => {
    const battery = permanent("Green Mana Battery");
    const bees = hand("Killer Bees");
    start(false);
    counter(battery, CounterKind.Charge, 2);
    cast(bees);
    expect(battery.tapped).toBe(true);
    expect(battery.counters.get(CounterKind.Charge) ?? 0).toBe(0);
    expect(first.manaPool[ManaColour.G]).toBe(0);
});

test("Knowledge Vault exiles a face-down card and returns it only after its source is sacrificed", () => {
    const vault = permanent("Knowledge Vault");
    start();
    const stored = addTestCard(card("Air Elemental"), first, first.library);
    const discard = hand("Grizzly Bears");
    activate(vault);
    resolve();
    expect(stored.retired).toBe(true);
    expect(game.exile.objects[0].faceDown).toBe(true);
    expect(game.exile.objects[0].displayName).not.toBe(stored.name);
    activate(vault, 0);
    resolve();
    expect(discard.retired).toBe(true);
    expect(first.hand.objects.map(card => card.name)).toEqual(["Air Elemental"]);
    expect(game.exile.objects).toHaveLength(0);
    game.stack.resolveAll();
    expect(first.hand.objects.map(card => card.name)).toEqual(["Air Elemental"]);
});

test("Mana Matrix and Planar Gate reduce only the generic cost of matching spells their controller casts", () => {
    permanent("Mana Matrix");
    permanent("Planar Gate");
    const giant = hand("Hill Giant");
    const potion = hand("Alabaster Potion");
    const opponentGiant = hand("Hill Giant", second);
    start();
    expect(GameEvent_CheckManaCost.forSpell(giant).at(-1)).toBe(1);
    expect(GameEvent_CheckManaCost.forSpell(potion, 3)[ManaColour.Generic]).toBe(1);
    expect(GameEvent_CheckManaCost.forSpell(potion, 3)[ManaColour.W]).toBe(2);
    expect(GameEvent_CheckManaCost.forSpell(opponentGiant).at(-1)).toBe(3);
});

test("North Star can pay off-color mana for only one spell with each resolution", () => {
    const star = permanent("North Star");
    const creatures = [hand("Barbary Apes"), hand("Barbary Apes")];
    start(false);
    mana([0, 0, 0, 4, 0, 0]);
    activate(star);
    resolve();
    mana([0, 0, 0, 4, 0, 0]);
    cast(creatures[0]);
    resolve();
    expect(first.manaPool[ManaColour.R]).toBe(2);
    expect(playerActionManager.getCardActions(creatures[1], first)).toEqual([]);
});

test("Sword of the Ages sacrifices its chosen creatures as a cost, then damages and exiles them", () => {
    const sword = permanent("Sword of the Ages");
    const creatures = ["Grizzly Bears", "Moss Monster"].map(name => permanent(name));
    start();
    sword.tapped = false;
    activate(sword, 0, [second]);
    expect(game.pendingResolutionChoice?.options).toEqual(creatures);
    game.pendingResolutionChoice.submit(first, creatures);
    expect(creatures.every(creature => creature.retired)).toBe(true);
    expect(second.life).toBe(20);
    const stack = game.stack.objects.at(-1);
    expect(stack).toBeInstanceOf(StackAbility);
    expect((stack as StackAbility).ability.slate.POWER).toEqual([5]);
    resolve();
    expect(second.life).toBe(15);
    while (game.pendingResolutionChoice?.sourceName === "Simultaneous timestamps") {
        const choice = game.pendingResolutionChoice;
        choice.submit(first, [choice.options[0]]);
    }
    expect(game.exile.objects.map(card => card.name).sort()).toEqual(["Grizzly Bears","Moss Monster","Sword of the Ages"]);
});

test("Karakas returns a legendary creature from either controller to its owner's hand", () => {
    const karakas = permanent("Karakas");
    const legend = permanent("Bartel Runeaxe", second);
    permanent("Moss Monster", second);
    start();
    activate(karakas, 1, [legend]);
    resolve();
    expect(second.hand.objects.some(card => card.card === legend.card)).toBe(true);
});

test("Pendelhaven checks both base creature stats through target selection and resolution", () => {
    const land = permanent("Pendelhaven");
    const wolf = permanent("Timber Wolves");
    const other = permanent("Grizzly Bears");
    start();
    activate(land, 1);
    expect(targetCandidates(game.pendingTargeter)).toEqual([wolf]);
    game.pendingTargeter.onTargeted([wolf]);
    resolve();
    expect([wolf.power,wolf.toughness]).toEqual([2, 3]);
    expect([other.power,other.toughness]).toEqual([2, 2]);
});

test("a blocking effect followed by additional blockers records only one blocked transition", () => {
    const giant = permanent("Craw Giant");
    const firstBlock = permanent("Moss Monster", second);
    const secondBlock = permanent("Grizzly Bears", second);
    start();
    beginAttack(giant);
    emit(new GameEvent_BecomeBlocked(giant));
    emit(new GameEvent_BecomeBlocked(giant, firstBlock));
    emit(new GameEvent_BecomeBlocked(giant, secondBlock));
    expect(gameEventManager.records.thisTurn(GameRecordType.BecomesBlocked)).toHaveLength(1);
    expect(gameEventManager.records.thisTurn(GameRecordType.BecomesBlockedBy)).toHaveLength(2);
});

test("Forethought Amulet replaces large spell hits but leaves damage from a permanent unchanged", () => {
    permanent("Forethought Amulet");
    const creature = permanent("Moss Monster", second);
    const bolt = hand("Lightning Bolt", second);
    start();
    game.stack.spellCast(second, bolt, [first]);
    game.stack.resolveAll();
    expect(first.life).toBe(18);
    emit(new GameEvent_DealDamage(creature, first, 4));
    expect(first.life).toBe(14);
});

test("Voodoo Doll fixes X to its pin counters and its end-step penalty uses the last known count", () => {
    const doll = permanent("Voodoo Doll");
    start(false);
    counter(doll, CounterKind.Pin, 2);
    mana([0, 0, 0, 0, 0, 4]);
    activate(doll, 0, [second]);
    expect(game.pendingXChoice).toBeFalsy();
    resolve();
    expect(second.life).toBe(18);
    expect(first.manaPool[ManaColour.Colourless]).toBe(0);

    doll.tapped = false;
    emit(new GameEvent_StepStart(first, StepIndex.End));
    game.stack.resolveAll();
    expect(doll.retired).toBe(true);
    expect(first.life).toBe(18);
});

test("Serpent Generator creates a colorless artifact Snake that gives one poison counter on damage", () => {
    const generator = permanent("Serpent Generator");
    start();
    activate(generator);
    resolve();
    const snake = first.battlefield.objects.find(card => card.name === "Snake");
    expect([snake.types, snake.power, snake.toughness, [...snake.colours]]).toEqual([[CardType.Artifact, CardType.Creature], 1, 1, []]);
    emit(new GameEvent_DealDamage(snake, second, 1));
    game.stack.resolveAll();
    expect(second.counters.get(CounterKind.Poison)).toBe(1);
});

test("Life Matrix grants a regeneration cost that uses the counter it put on the creature", () => {
    const matrix = permanent("Life Matrix");
    const bears = permanent("Grizzly Bears");
    start();
    game.addExtraTurn(first);
    step(StepIndex.Upkeep);
    activate(matrix, 0, [bears]);
    resolve();
    expect(bears.counters.get(CounterKind.Matrix)).toBe(1);
    activate(bears);
    resolve();
    emit(new GameEvent_DestroyPermanent(bears));
    expect(bears.retired).toBe(false);
    expect(bears.tapped).toBe(true);
    expect(bears.counters.get(CounterKind.Matrix) ?? 0).toBe(0);
});

test("Mirror Universe exchanges life totals including life-gain records", () => {
    const mirror = permanent("Mirror Universe");
    start();
    first.life = 5;
    second.life = 24;
    game.addExtraTurn(first);
    step(StepIndex.Upkeep);
    activate(mirror, 0, [second]);
    resolve();
    expect([first.life,second.life]).toEqual([24, 5]);
    expect(gameEventManager.records.thisTurn(GameRecordType.LifeGained).map(record => [record.player.id, record.amount])).toEqual([[first.id, 19]]);
});

test("Eureka gives each player a chance in order and starts another round after a permanent enters", () => {
    const eureka = hand("Eureka");
    const creatures = [hand("Grizzly Bears"), hand("Barbary Apes"), hand("Moss Monster", second)];
    start();
    cast(eureka);
    resolve();
    for (const creature of [creatures[0], creatures[2], creatures[1]]) {
        expect(game.pendingOptionalChoice.player).toBe(creature.owner);
        game.pendingOptionalChoice.submit(creature.owner, OptionalDecision.Accept);
        expect(game.pendingResolutionChoice.options).toContain(creature);
        game.pendingResolutionChoice.submit(creature.owner, [creature]);
    }
    expect(game.stack.objects).toHaveLength(0);
    expect(first.battlefield.objects.map(card => card.name)).toEqual(["Grizzly Bears", "Barbary Apes"]);
    expect(second.battlefield.objects.map(card => card.name)).toEqual(["Moss Monster"]);
});

test("Triassic Egg needs two hatchling counters before either hatching mode can be activated", () => {
    const egg = permanent("Triassic Egg");
    const creature = addTestCard(card("Grizzly Bears"), first, first.graveyard);
    hand("Barbary Apes");
    start();
    const activations = () => playerActionManager.getCardActions(egg, first).filter(action => action instanceof PlayerAction_ActivateAbility);
    expect(activations()).toHaveLength(1);
    counter(egg, CounterKind.Hatchling, 2);
    activate(egg, 1);
    expect(game.pendingModeChoice.options.every(mode => mode.enabled)).toBe(true);
    game.pendingModeChoice.submit(first, 1);
    expect(targetCandidates(game.pendingTargeter)).toEqual([creature]);
    game.pendingTargeter.onTargeted([creature]);
    expect(egg.retired).toBe(true);
    resolve();
    expect(first.battlefield.objects.map(card => card.name)).toEqual(["Grizzly Bears"]);
});

test("Sylvan Library choices include the card drawn for the turn and exclude cards already in hand", () => {
    permanent("Sylvan Library");
    const held = hand("Grizzly Bears");
    start();
    game.addExtraTurn(first);
    step(StepIndex.Draw);
    resolve();
    expect(game.pendingOptionalChoice?.sourceName).toBe("Sylvan Library");
    game.pendingOptionalChoice.submit(first, OptionalDecision.Accept);
    const firstChoice = game.pendingResolutionChoice;
    expect(firstChoice.options).toHaveLength(3);
    expect(firstChoice.options).not.toContain(held);
    const [paid, returned] = firstChoice.options;
    firstChoice.submit(first, [paid]);
    expect(game.pendingResolutionChoice.options).toContain(returned);
    game.pendingResolutionChoice.submit(first, [returned]);
    game.pendingOptionChoice.submit(first, 0);
    game.pendingOptionChoice.submit(first, 1);
    expect(first.life).toBe(16);
    expect(first.hand.objects).toContain(paid);
    expect(first.library.getTopCard().card).toBe(returned.card);
});
