import type { ActionTarget } from "@engine/actions/PlayerActionManager";
import playerActionManager,{ targetCandidates } from "@engine/actions/PlayerActionManager";
import { PlayerAction_ActivateAbility } from "@engine/actions/PlayerAction_ActivateAbility";
import { PlayerAction_DeclareAttacker } from "@engine/actions/PlayerAction_DeclareAttacker";
import { CombatManager } from "@engine/CombatManager";
import { CopyUtility } from "@engine/CopyUtility";
import { CounterKind,CounterOperation } from "@engine/Counters";
import {
    GameEvent_ActivateAbility,GameEvent_Advance,GameEvent_ChangeCardZone,GameEvent_ChangeCounters,GameEvent_Cleanup,
    GameEvent_DealDamage,GameEvent_DestroyPermanent,GameEvent_GoToStep,GameEvent_LoseGame,GameEvent_SacrificePermanent,GameEvent_StepStart,
    GameEvent_TapCard,GameEvent_UntapCard,ManaPaymentDecision,OptionalDecision,
} from "@engine/events";
import { GameEvent_CheckMaximumHandSize } from "@engine/events/GameEvent_Step";
import { GameEvent_CreateToken } from "@engine/events/GameEvent_CreateToken";
import { GameEvent_DeclareBlocker } from "@engine/events/GameEvent_CardInteractionChecks";
import { GameLossReason } from "@engine/events/GameEvent_LoseGame";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import Game,{ game } from "@engine/Game";
import { type CardObject,Permanent,Spell,StackAbility } from "@engine/GameObject";
import { ManaColour,ManaUtility } from "@engine/mana";
import type Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { addTestCard,chooseEarliestTimestamps,chooseTriggerOrder,moveTestCard,passPriorityRound,startMainPhase,stockLibrary } from "@engine/tests/testData";
import { CardSet,CardType,Keyword,NonbasicLandType } from "~/defs";
import { cardData,tokenDefinitions } from "~/index";
import { AbilityParts } from "@engine/abilities/registry";

let player: Player;
let opponent: Player;

const event = gameEventManager.addEvent.bind(gameEventManager);
const definition = (name: string) => cardData.find(card => card.name === name);
const permanent = (name: string, owner = player) => addTestCard(definition(name), owner, owner.battlefield);
const hand = (name: string, owner = player) => addTestCard(definition(name), owner, owner.hand);
const graveyard = (name: string, owner = player) => addTestCard(definition(name), owner, owner.graveyard);
const library = (name: string, owner = player) => addTestCard(definition(name), owner, owner.library);
const cardsIn = (zone: { objects: readonly CardObject[] }) => zone.objects.map(card => card.name);
const upkeep = (active = player) => event(new GameEvent_StepStart(active, StepIndex.Upkeep));
const counter = (card: Permanent, kind: CounterKind) => card.counters.get(kind) ?? 0;

function start() {
    for (const participant of game.players) stockLibrary(participant, 5);
    startMainPhase({ openingHandSize: 0 });
}

function nextOwnStep(step: StepIndex) {
    game.addExtraTurn(player);
    event(new GameEvent_GoToStep(step));
}

function actions(card: CardObject, actor = player) {
    return playerActionManager.getCardActions(card, actor);
}

function activate(card: Permanent, { index = 0, targets, x, costCard, actor = player }: {
    index?: number; targets?: ActionTarget[]; x?: number; costCard?: CardObject; actor?: Player;
} = {}) {
    const activations = actions(card, actor).filter(action => action instanceof PlayerAction_ActivateAbility);
    expect(activations[index], card.name).toBeDefined();
    activations[index].perform(actor);
    if (x !== undefined) {
        expect(game.pendingXChoice, card.name).toBeTruthy();
        game.pendingXChoice.submit(actor, x);
    }
    if (targets?.length) {
        expect(game.pendingTargeter, card.name).toBeTruthy();
        game.pendingTargeter.onTargeted(targets);
    }
    if (costCard) {
        expect(game.pendingResolutionChoice?.options).toContain(costCard);
        game.pendingResolutionChoice.submit(actor, [costCard]);
    }
}

function cast(card: CardObject, targets: ActionTarget[] = [], x?: number, actor = player) {
    expect(actions(card, actor)[0], card.name).toBeDefined();
    actions(card, actor)[0].perform(actor);
    if (x !== undefined) game.pendingXChoice.submit(actor, x);
    if (targets.length) game.pendingTargeter.onTargeted(targets);
    expect(game.stack.objects.some(onStack => onStack instanceof Spell && onStack.card === card.card), card.name).toBe(true);
}

function aura(name: string, host: Permanent, owner = player) {
    const enchant = new GameEvent_ChangeCardZone(hand(name, owner), owner.battlefield, { attachedTo: host });
    event(enchant);
    return enchant.newObject as Permanent;
}

function enterWithChoice(name: string, index: number) {
    const move = new GameEvent_ChangeCardZone(hand(name), player.battlefield);
    event(move);
    expect(game.pendingOptionChoice?.sourceName).toBe(name);
    game.pendingOptionChoice.submit(player, index);
    return move.newObject as Permanent;
}

beforeEach(() => {
    Game.init();
    player = game.addPlayer([]);
    opponent = game.addPlayer([]);
});

const antiquities = cardData.filter(card => card.printing?.set === CardSet.Antiquities);

test("the Antiquities catalogue includes 84 unique cards and omits the ante card", () => {
    expect(antiquities).toHaveLength(84);
    expect(new Set(antiquities.map(card => card.name)).size).toBe(84);
    expect(cardData.some(card => card.name === "Bronze Tablet")).toBe(false);
});

test.each(antiquities.map(card => [card.name, card] as const))("%s has registered parts for all its abilities", (_, card) => {
    const check = (value: unknown) => {
        if (!value || typeof value !== "object") return;
        for (const [key, child] of Object.entries(value)) {
            if (key.startsWith("AbilityPart_")) expect(AbilityParts[key], key).toBeDefined();
            check(child);
        }
    };
    check(card.abilities);
    expect(card.abilities.length).toBeGreaterThan(0);
    if (card.types.includes(CardType.Creature)) {
        expect(Number.isFinite(card.power)).toBe(true);
        expect(Number.isFinite(card.toughness)).toBe(true);
    }
});

test("Argivian Archaeologist and Reconstruction can return only artifact cards from your graveyard", () => {
    const archaeologist = permanent("Argivian Archaeologist");
    start();
    const first = graveyard("Triskelion");
    const second = graveyard("Ornithopter");
    graveyard("Grizzly Bears");
    graveyard("Clay Statue", opponent);
    player.manaPool[ManaColour.W] = 2;
    player.manaPool[ManaColour.U] = 1;
    actions(archaeologist)[0].perform(player);
    expect(targetCandidates(game.pendingTargeter)).toEqual([first, second]);
    game.pendingTargeter.onTargeted([first]);
    passPriorityRound();
    expect(archaeologist.tapped).toBe(true);
    expect(cardsIn(player.hand)).toContain("Triskelion");

    cast(hand("Reconstruction"), [second]);
    passPriorityRound();
    expect(cardsIn(player.hand)).toContain("Ornithopter");
});

test("Argivian Blacksmith and Amulet of Kroog create finite damage shields", () => {
    const smith = permanent("Argivian Blacksmith");
    const amulet = permanent("Amulet of Kroog");
    const target = permanent("Yotian Soldier");
    const source = permanent("Grizzly Bears", opponent);
    start();
    player.manaPool[ManaColour.Colourless] = 2;
    activate(smith, { targets: [target] });
    passPriorityRound();
    activate(amulet, { targets: [player] });
    passPriorityRound();
    event(new GameEvent_DealDamage(source, target, 3));
    event(new GameEvent_DealDamage(source, player, 2));
    event(new GameEvent_DealDamage(source, player, 1));
    expect(target.damageTaken).toBe(1);
    expect(player.life).toBe(18);
});

test("Artifact Ward bars targeting abilities from artifacts and prevents damage from artifact spells or permanents", () => {
    const creature = permanent("Air Elemental");
    const catapult = permanent("Grapeshot Catapult", opponent);
    start();
    expect(aura("Artifact Ward", creature).attachedTo).toBe(creature);
    expect(catapult.abilities[0].targeter.canTarget(creature)).toBe(false);
    expect(hand("Lightning Bolt", opponent).spellTargeter.canTarget(creature)).toBe(true);
    event(new GameEvent_DealDamage(catapult, creature, 2));
    expect(creature.damageTaken).toBe(0);
});

test("Circle of Protection: Artifacts can prevent one hit from the chosen artifact source", () => {
    start();
    const circle = permanent("Circle of Protection: Artifacts");
    const statue = permanent("Clay Statue", opponent);
    permanent("Grizzly Bears", opponent);
    player.manaPool[ManaColour.Colourless] = 2;
    activate(circle);
    passPriorityRound();
    expect(game.pendingResolutionChoice.options).toEqual([statue]);
    game.pendingResolutionChoice.submit(player, [statue]);
    event(new GameEvent_DealDamage(statue, player, 3));
    event(new GameEvent_DealDamage(statue, player, 2));
    expect(player.life).toBe(18);
});

test("Damping Field limits only artifacts during the turn-based untap", () => {
    start();
    permanent("Damping Field", opponent);
    const creature = permanent("Yotian Soldier");
    const artifact = permanent("Millstone");
    const land = permanent("Forest");
    for (const card of [creature, artifact, land]) event(new GameEvent_TapCard(card));
    nextOwnStep(StepIndex.Untap);
    expect(game.pendingResolutionChoice.options).toEqual([creature, artifact]);
    game.pendingResolutionChoice.submit(player, [creature]);
    expect([creature.tapped, artifact.tapped, land.tapped]).toEqual([false, true, false]);
});

test("Martyrs of Korlis redirect only artifact damage while untapped, and Reverse Polarity counts actual hits", () => {
    start();
    const martyrs = permanent("Martyrs of Korlis");
    const source = permanent("Dragon Engine", opponent);
    const bear = permanent("Grizzly Bears", opponent);
    event(new GameEvent_DealDamage(source, player, 3));
    expect(martyrs.damageTaken).toBe(3);
    event(new GameEvent_TapCard(martyrs));
    event(new GameEvent_DealDamage(source, player, 2));
    event(new GameEvent_DealDamage(bear, player, 1));
    moveTestCard(source, opponent.graveyard);
    player.manaPool[ManaColour.W] = 2;
    cast(hand("Reverse Polarity"));
    passPriorityRound();
    expect(player.life).toBe(21);
});

test("Drafna's Restoration scopes later targets to the chosen player and lets that player order the cards privately", () => {
    start();
    const owned = graveyard("Triskelion");
    const first = graveyard("Amulet of Kroog", opponent);
    const second = graveyard("Ornithopter", opponent);
    graveyard("Grizzly Bears", opponent);
    player.manaPool[ManaColour.U] = 1;
    const spell = hand("Drafna's Restoration");
    actions(spell)[0].perform(player);
    expect(game.pendingTargetCountChoice.max).toBe(2);
    game.pendingTargetCountChoice.submit(player, 2);
    expect(targetCandidates(game.pendingTargeter)).toEqual([opponent]);
    game.pendingTargeter.onTargeted([opponent]);
    expect(targetCandidates(game.pendingTargeter)).toEqual([first, second]);
    game.pendingTargeter.onTargeted([owned, second]);
    expect(spell.zone).toBe(player.hand);
    game.pendingTargeter.onTargeted([first, second]);
    passPriorityRound();
    chooseEarliestTimestamps(opponent, first);
    const order = game.pendingResolutionChoice;
    expect(order?.sourceName).toBe("Library order");
    expect(order?.player).toBe(opponent);
    const top = order.options.find(card => card.card === first.card);
    order.submit(opponent, [top]);
    expect(opponent.library.getTopXCards(2).map(card => card.card)).toEqual([second.card, first.card]);
});

test("Energy Flux grants each artifact its own upkeep payment", () => {
    start();
    permanent("Energy Flux");
    const artifact = permanent("Ornithopter", opponent);
    upkeep();
    expect(game.stack.objects).toHaveLength(0);
    upkeep(opponent);
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    expect(artifact.retired).toBe(true);
    expect(cardsIn(opponent.graveyard)).toContain("Ornithopter");
});

test("Hurkyl's Recall returns artifacts their owner has lost control of and leaves borrowed artifacts", () => {
    start();
    const owned = permanent("Triskelion", opponent);
    const borrowed = permanent("Ornithopter");
    aura("Control Magic", owned);
    aura("Control Magic", borrowed, opponent);
    expect([owned.controller, borrowed.controller]).toEqual([player, opponent]);
    player.manaPool[ManaColour.U] = 1;
    player.manaPool[ManaColour.Colourless] = 1;
    cast(hand("Hurkyl's Recall"), [opponent]);
    passPriorityRound();
    expect(cardsIn(opponent.hand)).toContain("Triskelion");
    expect(borrowed.zone).toBe(opponent.battlefield);
});

test("Power Artifact reduces an activation to one mana and leaves zero-mana abilities free", () => {
    start();
    const launcher = permanent("Rocket Launcher");
    const card = permanent("Triskelion");
    aura("Power Artifact", launcher);
    aura("Power Artifact", card);
    expect(ManaUtility.getManaValue(launcher.abilities[0].activationManaCost())).toBe(1);
    expect(ManaUtility.getManaValue(card.abilities[1].activationManaCost())).toBe(0);
});

test("Sage of Lat-Nam pays its artifact sacrifice before drawing on resolution", () => {
    const sage = permanent("Sage of Lat-Nam");
    const fodder = permanent("Ornithopter");
    start();
    const wanted = library("Triskelion");
    activate(sage, { costCard: fodder });
    expect(fodder.retired).toBe(true);
    expect(wanted.zone).toBe(player.library);
    passPriorityRound();
    expect(cardsIn(player.hand)).toContain(wanted.name);
});

test.each([false, true])("Transmute Artifact offers the mana-value difference and shuffles after the chosen outcome (%s)", paid => {
    start();
    permanent("Millstone");
    const found = library("Triskelion");
    library("Grizzly Bears");
    player.manaPool[ManaColour.U] = 2;
    player.manaPool[ManaColour.Colourless] = 4;
    cast(hand("Transmute Artifact"));
    passPriorityRound();
    expect(cardsIn(player.graveyard)).toContain("Millstone");
    expect(game.pendingResolutionChoice.options).toEqual(player.library.objects);
    game.pendingResolutionChoice.submit(player, []);
    const search = game.pendingResolutionChoice;
    expect(search.options).toEqual([found]);
    expect(search.minCount).toBe(0);
    search.submit(player, [found]);
    expect(game.pendingManaPaymentChoice?.cost).toBe("{4}");
    game.pendingManaPaymentChoice.submit(player, paid ? ManaPaymentDecision.Pay : ManaPaymentDecision.Decline);
    expect(cardsIn(paid ? player.battlefield : player.graveyard)).toContain("Triskelion");
    expect(cardsIn(player.library)).not.toContain("Triskelion");
});

test("Artifact Possession, Haunting Wind and Powerleech distinguish a tap cost from a tap-free activation", () => {
    const ring = permanent("Sol Ring", opponent);
    const artifact = permanent("Dragon Engine", opponent);
    start();
    permanent("Haunting Wind");
    permanent("Powerleech");
    aura("Artifact Possession", artifact);
    event(new GameEvent_Advance());
    activate(ring, { actor: opponent });
    expect(ring.tapped).toBe(true);
    expect(gameEventManager.records.thisTurn(GameRecordType.BecomesTapped).some(record => record.permanent === ring)).toBe(true);
    chooseTriggerOrder();
    expect(game.stack.objects).toHaveLength(2);
    passPriorityRound();
    passPriorityRound();
    expect([player.life, opponent.life]).toEqual([21, 19]);

    opponent.manaPool[ManaColour.R] = 2;
    if (game.priorityPlayer !== opponent) event(new GameEvent_Advance());
    activate(artifact, { actor: opponent });
    chooseTriggerOrder();
    expect(game.stack.objects).toHaveLength(4);
    for (let i = 0; i < 4; i++) passPriorityRound();
    expect([player.life, opponent.life, artifact.power]).toEqual([22, 16, 2]);
});

test("Gate to Phyrexia requires your upkeep and a sacrifice, and can activate only once per turn", () => {
    const gate = permanent("Gate to Phyrexia");
    const fodder = permanent("Grizzly Bears");
    permanent("Scryb Sprites");
    const first = permanent("Dragon Engine", opponent);
    permanent("Millstone", opponent);
    start();
    expect(actions(gate)).toEqual([]);
    nextOwnStep(StepIndex.Upkeep);
    activate(gate, { costCard: fodder, targets: [first] });
    passPriorityRound();
    expect(first.retired).toBe(true);
    expect(actions(gate)).toEqual([]);
});

test("Phyrexian Gremlins keep an artifact tapped until their first untap", () => {
    const gremlins = permanent("Phyrexian Gremlins");
    const target = permanent("Millstone");
    start();
    activate(gremlins, { targets: [target] });
    passPriorityRound();
    expect([gremlins.tapped, target.tapped]).toEqual([true, true]);
    nextOwnStep(StepIndex.Untap);
    game.pendingOptionalChoice.submit(player, OptionalDecision.Accept);
    expect(target.tapped).toBe(true);
    event(new GameEvent_UntapCard(gremlins));
    event(new GameEvent_TapCard(gremlins));
    nextOwnStep(StepIndex.Untap);
    game.pendingOptionalChoice.submit(player, OptionalDecision.Accept);
    expect(target.tapped).toBe(false);
});

test("Priest of Yawgmoth uses the sacrificed artifact's mana value and does not use the stack", () => {
    const priest = permanent("Priest of Yawgmoth");
    const fodder = permanent("Triskelion");
    start();
    activate(priest, { costCard: fodder });
    expect(fodder.retired).toBe(true);
    expect(game.stack.objects).toHaveLength(0);
    expect(player.manaPool[ManaColour.B]).toBe(6);
});

test("Xenic Poltergeist animates a noncreature artifact through the next upkeep of the ability's controller", () => {
    const spirit = permanent("Xenic Poltergeist");
    const artifact = permanent("Millstone", opponent);
    start();
    activate(spirit, { targets: [artifact] });
    passPriorityRound();
    expect([artifact.hasType(CardType.Creature), artifact.power, artifact.toughness]).toEqual([true, 2, 2]);
    upkeep(opponent);
    expect(artifact.hasType(CardType.Creature)).toBe(true);
    upkeep(player);
    expect(artifact.hasType(CardType.Creature)).toBe(false);
});

test("Yawgmoth Demon offers an artifact sacrifice before tapping and dealing damage", () => {
    const demon = permanent("Yawgmoth Demon");
    const offering = permanent("Ornithopter");
    start();
    expect(demon.hasKeyword(Keyword.FirstStrike)).toBe(true);
    upkeep();
    passPriorityRound();
    game.pendingOptionalChoice.submit(player, OptionalDecision.Accept);
    expect([offering.retired, demon.tapped, player.life]).toEqual([true, false, 20]);
    upkeep();
    passPriorityRound();
    expect([demon.tapped, player.life]).toEqual([true, 18]);
});

test("Artifact Blast counters an artifact spell", () => {
    start();
    cast(hand("Ornithopter"));
    event(new GameEvent_Advance());
    opponent.manaPool[ManaColour.R] = 1;
    cast(hand("Artifact Blast", opponent), [game.stack.objects[0]], undefined, opponent);
    passPriorityRound();
    expect(cardsIn(player.graveyard)).toContain("Ornithopter");
});

test("Atog sacrifices an artifact for a temporary +2/+2", () => {
    start();
    const atog = permanent("Atog");
    const fodder = permanent("Ornithopter");
    activate(atog, { costCard: fodder });
    expect(fodder.retired).toBe(true);
    passPriorityRound();
    expect(atog.getPowerToughness()).toEqual({ power: 3, toughness: 4 });
    event(new GameEvent_Cleanup(player));
    expect(atog.getPowerToughness()).toEqual({ power: 1, toughness: 2 });
});

test("Detonate requires the exact mana value, prevents regeneration and deals the chosen X", () => {
    const victim = permanent("Clay Statue", opponent);
    start();
    permanent("Millstone", opponent);
    player.manaPool[ManaColour.R] = 1;
    player.manaPool[ManaColour.Colourless] = 4;
    opponent.manaPool[ManaColour.Colourless] = 2;
    const detonate = hand("Detonate");
    actions(detonate)[0].perform(player);
    game.pendingXChoice.submit(player, 4);
    expect(targetCandidates(game.pendingTargeter)).toEqual([victim]);
    game.pendingTargeter.onTargeted([victim]);
    event(new GameEvent_Advance());
    activate(victim, { actor: opponent });
    passPriorityRound();
    passPriorityRound();
    expect(victim.retired).toBe(true);
    expect(opponent.life).toBe(16);
});

test("Dwarven Weaponsmith sacrifices an artifact and can place a counter during your upkeep", () => {
    const smith = permanent("Dwarven Weaponsmith");
    const fodder = permanent("Ornithopter");
    const target = permanent("Grizzly Bears");
    start();
    expect(actions(smith)).toEqual([]);
    nextOwnStep(StepIndex.Upkeep);
    activate(smith, { targets: [target], costCard: fodder });
    passPriorityRound();
    expect(counter(target, CounterKind.PlusOnePlusOne)).toBe(1);
});

test("Goblin Artisans cannot select a spell already targeted by a different Artisans", () => {
    const first = permanent("Goblin Artisans");
    const second = permanent("Goblin Artisans");
    start();
    cast(hand("Ornithopter"));
    activate(first, { targets: [game.stack.objects[0]] });
    expect(actions(second)).toEqual([]);
    expect(game.stack.objects.at(-1)).toBeInstanceOf(StackAbility);
});

test("Orcish Mechanics sacrifice an artifact and deal damage to the chosen target", () => {
    const orc = permanent("Orcish Mechanics");
    const fodder = permanent("Ornithopter");
    start();
    activate(orc, { costCard: fodder, targets: [opponent] });
    passPriorityRound();
    expect(opponent.life).toBe(18);
});

test("Shatterstorm destroys artifacts but preserves nonartifacts", () => {
    start();
    const first = permanent("Millstone");
    const second = permanent("Ornithopter", opponent);
    const survivor = permanent("Grizzly Bears", opponent);
    player.manaPool[ManaColour.R] = 2;
    player.manaPool[ManaColour.Colourless] = 2;
    cast(hand("Shatterstorm"));
    passPriorityRound();
    expect([first.retired, second.retired, survivor.retired]).toEqual([true, true, false]);
});

test("Argothian Pixies and Argothian Treefolk prevent the applicable artifact damage", () => {
    start();
    const pixies = permanent("Argothian Pixies");
    const treefolk = permanent("Argothian Treefolk");
    const creature = permanent("Ornithopter", opponent);
    const noncreature = permanent("Rocket Launcher", opponent);
    event(new GameEvent_DealDamage(creature, pixies, 1));
    event(new GameEvent_DealDamage(noncreature, treefolk, 3));
    expect([pixies.damageTaken, treefolk.damageTaken]).toEqual([0, 0]);
    event(new GameEvent_DealDamage(noncreature, pixies, 1));
    expect(pixies.retired).toBe(true);
});

test("Citanul Druid sees opponent artifact spells only", () => {
    start();
    const druid = permanent("Citanul Druid");
    cast(hand("Ornithopter"));
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    const opponentArtifact = hand("Ornithopter", opponent);
    expect(game.stack.spellCast(opponent, opponentArtifact)).toBe(true);
    passPriorityRound();
    expect(counter(druid, CounterKind.PlusOnePlusOne)).toBe(1);
});

test("Crumble gives the controller life equal to the artifact's mana value", () => {
    start();
    const artifact = permanent("Millstone", opponent);
    player.manaPool[ManaColour.G] = 1;
    cast(hand("Crumble"), [artifact]);
    passPriorityRound();
    expect([artifact.retired, opponent.life]).toEqual([true, 22]);
});

test("Gaea's Avenger counts opposing artifacts in every zone and follows control changes", () => {
    start();
    permanent("Millstone");
    const target = permanent("Ornithopter", opponent);
    const avenger = hand("Gaea's Avenger");
    expect(avenger.getPowerToughness()).toEqual({ power: 2, toughness: 2 });
    const creature = moveTestCard(avenger, player.battlefield);
    aura("Control Magic", target);
    expect(creature.getPowerToughness()).toEqual({ power: 1, toughness: 1 });
});

test("Titania's Song removes abilities from animated artifacts and continues until cleanup", () => {
    start();
    const song = permanent("Titania's Song");
    const affected = permanent("Millstone", opponent);
    const unaffected = permanent("Dragon Engine");
    expect([affected.hasType(CardType.Creature), affected.power, affected.toughness, affected.abilities.length]).toEqual([true, 2, 2, 0]);
    expect(unaffected.abilities).toHaveLength(1);
    event(new GameEvent_DestroyPermanent(song));
    const another = permanent("Clay Statue");
    expect([another.power, affected.abilities.length]).toEqual([3, 0]);
    const newcomer = permanent("Amulet of Kroog");
    expect(newcomer.power).toBe(2);
    event(new GameEvent_Cleanup(player));
    expect([affected.hasType(CardType.Creature), affected.abilities.length, newcomer.hasType(CardType.Creature)]).toEqual([false, 1, false]);
});

test("Armageddon Clock adds a doom counter each upkeep, damages everyone during its controller's draw, and accepts other players' upkeep activations", () => {
    start();
    const clock = permanent("Armageddon Clock");
    nextOwnStep(StepIndex.Upkeep);
    passPriorityRound();
    expect(counter(clock, CounterKind.Doom)).toBe(1);
    expect(actions(clock)).toEqual([]);
    opponent.manaPool[ManaColour.Colourless] = 4;
    event(new GameEvent_Advance());
    activate(clock, { actor: opponent });
    passPriorityRound();
    expect(counter(clock, CounterKind.Doom)).toBe(0);
    upkeep();
    passPriorityRound();
    event(new GameEvent_StepStart(player, StepIndex.Draw));
    passPriorityRound();
    expect([player.life, opponent.life]).toEqual([19, 19]);
});

test("Ashnod's Altar sacrifices a creature for two immediately available colorless mana", () => {
    start();
    const altar = permanent("Ashnod's Altar");
    const fodder = permanent("Grizzly Bears");
    permanent("Millstone");
    activate(altar, { costCard: fodder });
    expect(fodder.retired).toBe(true);
    expect(player.manaPool[ManaColour.Colourless]).toBe(2);
    expect(game.stack.objects).toHaveLength(0);
});

test("Ashnod's Altar can pay for Urza's Chalice during the trigger's resolution", () => {
    start();
    permanent("Urza's Chalice");
    permanent("Ashnod's Altar");
    const fodder = permanent("Grizzly Bears");
    cast(hand("Ornithopter"));
    passPriorityRound();
    let choice = game.pendingOptionChoice;
    choice.submit(player, choice.options.findIndex(option => option.includes("Ashnod's Altar")));
    expect(game.pendingResolutionChoice.options).toEqual([fodder]);
    game.pendingResolutionChoice.submit(player, [fodder]);
    choice = game.pendingOptionChoice;
    choice.submit(player, choice.options.findIndex(option => option.startsWith("Pay")));
    expect([fodder.retired, player.life, player.manaPool[ManaColour.Colourless]]).toEqual([true, 21, 1]);
});

test("untapping and retapping Ashnod's Battle Gear before resolution permanently ends that activation's duration", () => {
    start();
    const gear = permanent("Ashnod's Battle Gear");
    const target = permanent("Giant Spider");
    player.manaPool[ManaColour.Colourless] = 2;
    activate(gear, { targets: [target] });
    event(new GameEvent_UntapCard(gear));
    event(new GameEvent_TapCard(gear));
    passPriorityRound();
    expect(target.getPowerToughness()).toEqual({ power: 2, toughness: 4 });
});

test.each([
    ["Ashnod's Battle Gear", 4, 2],
    ["Tawnos's Weaponry", 3, 5],
] as const)("%s lasts through cleanup but ends permanently when its source becomes untapped", (name, power, toughness) => {
    start();
    const equipment = permanent(name);
    const target = permanent("Giant Spider");
    player.manaPool[ManaColour.Colourless] = 2;
    activate(equipment, { targets: [target] });
    passPriorityRound();
    expect(target.getPowerToughness()).toEqual({ power, toughness });
    event(new GameEvent_Cleanup(player));
    expect(target.getPowerToughness()).toEqual({ power, toughness });
    event(new GameEvent_UntapCard(equipment));
    event(new GameEvent_TapCard(equipment));
    expect(target.getPowerToughness()).toEqual({ power: 2, toughness: 4 });
});

test("Ashnod's Transmogrant sacrifices itself and makes the creature an artifact indefinitely", () => {
    start();
    const transmogrant = permanent("Ashnod's Transmogrant");
    const target = permanent("Grizzly Bears", opponent);
    activate(transmogrant, { targets: [target] });
    expect(transmogrant.retired).toBe(true);
    passPriorityRound();
    event(new GameEvent_Cleanup(player));
    expect(target.types).toEqual([CardType.Creature, CardType.Artifact]);
    expect(counter(target, CounterKind.PlusOnePlusOne)).toBe(1);
});

test("Battering Ram gains banding for its combat and destroys a blocking Wall at its end", () => {
    const ram = permanent("Battering Ram");
    const wall = permanent("Wall of Wood", opponent);
    start();
    event(new GameEvent_GoToStep(StepIndex.BeginningOfCombat));
    passPriorityRound();
    expect(ram.hasKeyword(Keyword.Banding)).toBe(true);
    event(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerAction_DeclareAttacker(ram).perform(player, [opponent]);
    event(new GameEvent_Advance());
    event(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
    CombatManager.assignBlock(wall, ram);
    expect(CombatManager.blockingCreatures.get(wall)?.has(ram)).toBe(true);
    event(new GameEvent_Advance());
    passPriorityRound();
    expect(wall.retired).toBe(false);
    event(new GameEvent_GoToStep(StepIndex.EndOfCombat));
    passPriorityRound();
    expect(wall.retired).toBe(true);
    event(new GameEvent_GoToStep(StepIndex.SecondMain));
    expect(ram.hasKeyword(Keyword.Banding)).toBe(false);
});

test("Candelabra of Tawnos announces X, limits X by legal lands, and requires exactly X targets", () => {
    start();
    const candelabra = permanent("Candelabra of Tawnos");
    const mine = permanent("Urza's Mine");
    const tower = permanent("Urza's Tower", opponent);
    permanent("Millstone");
    event(new GameEvent_TapCard(mine));
    event(new GameEvent_TapCard(tower));
    player.manaPool[ManaColour.Colourless] = 4;
    event(new GameEvent_ActivateAbility(player, candelabra, candelabra.abilities[0], [mine], { chosenX: 2 }));
    expect(candelabra.tapped).toBe(false);
    actions(candelabra)[0].perform(player);
    expect(game.pendingXChoice.max).toBe(2);
    game.pendingXChoice.submit(player, 2);
    expect(game.pendingTargeter.count).toBe(2);
    game.pendingTargeter.onTargeted([mine]);
    expect(candelabra.tapped).toBe(false);
    game.pendingTargeter.onTargeted([mine, tower]);
    expect(candelabra.tapped).toBe(true);
    passPriorityRound();
    expect([mine.tapped, tower.tapped, player.manaPool[ManaColour.Colourless]]).toEqual([false, false, 2]);
});

test("Power Artifact lets Candelabra of Tawnos choose an X above its controller's available mana", () => {
    start();
    const candelabra = permanent("Candelabra of Tawnos");
    aura("Power Artifact", candelabra);
    const lands = [permanent("Forest", opponent), permanent("Island", opponent), permanent("Mountain", opponent)];
    for (const land of lands) event(new GameEvent_TapCard(land));
    player.manaPool[ManaColour.Colourless] = 1;
    actions(candelabra)[0].perform(player);
    expect(game.pendingXChoice.max).toBe(3);
    game.pendingXChoice.submit(player, 3);
    game.pendingTargeter.onTargeted(lands);
    passPriorityRound();
    expect(lands.every(land => !land.tapped)).toBe(true);
    expect(player.manaPool[ManaColour.Colourless]).toBe(0);
});

test("Clay Statue regenerates from destruction", () => {
    start();
    const statue = permanent("Clay Statue");
    player.manaPool[ManaColour.Colourless] = 2;
    activate(statue);
    passPriorityRound();
    event(new GameEvent_DestroyPermanent(statue));
    expect([statue.retired, statue.tapped]).toEqual([false, true]);
});

test("Clockwork Avian starts with four +1/+0 counters and can restore them only up to four during upkeep", () => {
    const avian = permanent("Clockwork Avian");
    start();
    expect(avian.power).toBe(4);
    event(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerAction_DeclareAttacker(avian).perform(player, [opponent]);
    event(new GameEvent_Advance());
    event(new GameEvent_GoToStep(StepIndex.EndOfCombat));
    passPriorityRound();
    expect(avian.power).toBe(3);
    nextOwnStep(StepIndex.Upkeep);
    player.manaPool[ManaColour.Colourless] = 4;
    activate(avian, { x: 4 });
    passPriorityRound();
    expect(game.pendingCounterCountChoice?.max).toBe(1);
    game.pendingCounterCountChoice.submit(player, 1);
    expect(avian.power).toBe(4);
});

test("Colossus of Sardia stays tapped during its untap step and can untap during upkeep", () => {
    start();
    const colossus = permanent("Colossus of Sardia");
    event(new GameEvent_TapCard(colossus));
    nextOwnStep(StepIndex.Upkeep);
    expect(colossus.tapped).toBe(true);
    player.manaPool[ManaColour.Colourless] = 9;
    activate(colossus);
    passPriorityRound();
    expect(colossus.tapped).toBe(false);
});

test("Coral Helm discards a random card as a cost and grants the target +2/+2", () => {
    start();
    const helm = permanent("Coral Helm");
    const creature = permanent("Grizzly Bears", opponent);
    hand("Forest");
    const discarded = hand("Mountain");
    player.manaPool[ManaColour.Colourless] = 3;
    const random = vi.spyOn(Math, "random").mockReturnValueOnce(0.9);
    try {
        activate(helm, { targets: [creature] });
    } finally {
        random.mockRestore();
    }
    expect(discarded.retired).toBe(true);
    passPriorityRound();
    expect(creature.getPowerToughness()).toEqual({ power: 4, toughness: 4 });
});

test("Cursed Rack fixes the chosen opponent's hand limit and follows timestamp ordering", () => {
    start();
    const rack = permanent("Cursed Rack");
    const limit = (actor: Player) => {
        const check = new GameEvent_CheckMaximumHandSize(actor);
        gameEventManager.checkEvent(check);
        return check.limit;
    };
    expect([limit(player), limit(opponent)]).toEqual([7, 4]);
    const library = permanent("Library of Leng", opponent);
    expect(limit(opponent)).toBe(Infinity);
    event(new GameEvent_DestroyPermanent(library));
    expect(limit(opponent)).toBe(4);
    event(new GameEvent_DestroyPermanent(rack));
    expect(limit(opponent)).toBe(7);
});

test("Feldon's Cane exiles itself as a cost and shuffles the graveyard back into the library", () => {
    start();
    const cane = permanent("Feldon's Cane");
    const card = graveyard("Millstone");
    activate(cane);
    expect(cardsIn(game.exile)).toContain("Feldon's Cane");
    passPriorityRound();
    expect(player.graveyard.objects).toHaveLength(0);
    expect(player.library.objects.some(object => object.card === card.card)).toBe(true);
});

test("Golgothian Sylex sacrifices original Antiquities names across controllers and excludes tokens", () => {
    start();
    const sylex = permanent("Golgothian Sylex");
    const mine = permanent("Urza's Mine", opponent);
    const alpha = permanent("Sol Ring", opponent);
    const token = new GameEvent_CreateToken(player, { ...tokenDefinitions.Tetravite, name: "Yotian Soldier" });
    event(token);
    player.manaPool[ManaColour.Colourless] = 1;
    activate(sylex);
    passPriorityRound();
    expect([sylex.retired, mine.retired, alpha.retired, token.newObject.retired]).toEqual([true, true, false, false]);
});

test("Grapeshot Catapult deals damage only to a flying creature", () => {
    const catapult = permanent("Grapeshot Catapult");
    const flyer = permanent("Air Elemental", opponent);
    start();
    permanent("Grizzly Bears");
    actions(catapult)[0].perform(player);
    expect(targetCandidates(game.pendingTargeter)).toEqual([flyer]);
    game.pendingTargeter.onTargeted([flyer]);
    passPriorityRound();
    expect(flyer.damageTaken).toBe(1);
});

test("Ivory Tower counts the cards in hand on resolution", () => {
    start();
    permanent("Ivory Tower");
    for (let i = 0; i < 5; i++) hand("Forest");
    upkeep();
    hand("Island");
    passPriorityRound();
    expect(player.life).toBe(22);
});

test("Jalum Tome draws before the player chooses a card to discard", () => {
    start();
    const tome = permanent("Jalum Tome");
    const drawn = library("Forest");
    player.manaPool[ManaColour.Colourless] = 2;
    activate(tome);
    passPriorityRound();
    const choice = game.pendingResolutionChoice;
    expect(choice?.options.map(card => card.card)).toEqual([drawn.card]);
    choice.submit(player, [choice.options[0]]);
    expect(player.hand.objects).toHaveLength(0);
    expect(player.graveyard.objects[0].card).toBe(drawn.card);
});

test("Mightstone and Weakstone affect only attacking creatures", () => {
    const attacker = permanent("Grizzly Bears");
    const other = permanent("Grizzly Bears");
    const might = permanent("Mightstone");
    const weak = permanent("Weakstone", opponent);
    start();
    event(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerAction_DeclareAttacker(attacker).perform(player, [opponent]);
    event(new GameEvent_Advance());
    expect([attacker.power, other.power]).toEqual([2, 2]);
    event(new GameEvent_DestroyPermanent(weak));
    expect([attacker.power, other.power]).toEqual([3, 2]);
    permanent("Weakstone", opponent);
    event(new GameEvent_DestroyPermanent(might));
    expect([attacker.power, other.power]).toEqual([1, 2]);
});

test("Millstone moves the top two cards to the targeted player's graveyard", () => {
    start();
    const millstone = permanent("Millstone");
    const lower = library("Island", opponent);
    const top = library("Mountain", opponent);
    player.manaPool[ManaColour.Colourless] = 2;
    activate(millstone, { targets: [opponent] });
    passPriorityRound();
    expect(opponent.graveyard.objects.map(card => card.card)).toEqual(expect.arrayContaining([lower.card, top.card]));
    expect(opponent.graveyard.objects).toHaveLength(2);
});

test("Mishra's War Machine taps only if it actually deals damage to its controller", () => {
    start();
    const machine = permanent("Mishra's War Machine");
    const circle = permanent("Circle of Protection: Artifacts");
    player.manaPool[ManaColour.Colourless] = 2;
    activate(circle);
    passPriorityRound();
    game.pendingResolutionChoice.submit(player, [machine]);
    upkeep();
    passPriorityRound();
    expect([player.life, machine.tapped]).toEqual([20, false]);
    upkeep();
    passPriorityRound();
    expect([player.life, machine.tapped]).toEqual([17, true]);
});

test("Obelisk of Undoing targets only a permanent you both own and control", () => {
    start();
    const obelisk = permanent("Obelisk of Undoing");
    const own = permanent("Grizzly Bears");
    const opponentCard = permanent("Scryb Sprites", opponent);
    aura("Control Magic", opponentCard);
    player.manaPool[ManaColour.Colourless] = 6;
    actions(obelisk)[0].perform(player);
    expect(targetCandidates(game.pendingTargeter)).toContain(own);
    expect(targetCandidates(game.pendingTargeter)).not.toContain(opponentCard);
    game.pendingTargeter.onTargeted([own]);
    passPriorityRound();
    expect(cardsIn(player.hand)).toContain(own.name);
});

test("Onulet and Su-Chi put death triggers on the stack, then gain life and add mana", () => {
    start();
    const onulet = permanent("Onulet");
    const suChi = permanent("Su-Chi");
    event(new GameEvent_SacrificePermanent(player, onulet));
    event(new GameEvent_SacrificePermanent(player, suChi));
    expect(game.stack.objects).toHaveLength(2);
    expect(player.manaPool[ManaColour.Colourless]).toBe(0);
    passPriorityRound();
    expect(player.manaPool[ManaColour.Colourless]).toBe(4);
    passPriorityRound();
    expect(player.life).toBe(22);
});

test.each([
    [0, 3, 3, undefined],
    [1, 2, 2, Keyword.Flying],
    [2, 1, 6, Keyword.Defender],
] as const)("Primal Clay's choice %i determines copiable characteristics", (index, power, toughness, keyword) => {
    start();
    const clay = enterWithChoice("Primal Clay", index);
    const copy = permanent("Grizzly Bears");
    CopyUtility.becomeCopyOf(copy, clay);
    expect(copy.getPowerToughness()).toEqual({ power, toughness });
    if (keyword) expect(copy.hasKeyword(keyword)).toBe(true);
    if (keyword === Keyword.Defender) expect(copy.subtypes).toEqual(["Shapeshifter", "Wall"]);
});

test("Rakalite prevents one damage and returns to its owner's hand at the next end step", () => {
    start();
    const rakalite = permanent("Rakalite");
    const source = permanent("Grizzly Bears", opponent);
    player.manaPool[ManaColour.Colourless] = 2;
    activate(rakalite, { targets: [player] });
    passPriorityRound();
    event(new GameEvent_DealDamage(source, player, 2));
    expect(player.life).toBe(19);
    event(new GameEvent_GoToStep(StepIndex.End));
    passPriorityRound();
    expect(cardsIn(player.hand)).toContain("Rakalite");
});

test("Rocket Launcher needs turn-start control and destroys itself after its damage ability resolves", () => {
    start();
    const launcher = permanent("Rocket Launcher");
    player.manaPool[ManaColour.Colourless] = 2;
    expect(actions(launcher)).toEqual([]);
    nextOwnStep(StepIndex.Main);
    player.manaPool[ManaColour.Colourless] = 2;
    activate(launcher, { targets: [opponent] });
    passPriorityRound();
    expect(opponent.life).toBe(19);
    event(new GameEvent_GoToStep(StepIndex.End));
    passPriorityRound();
    expect(launcher.retired).toBe(true);
});

test("Shapeshifter chooses power on entry and may change it during its controller's upkeep", () => {
    start();
    const shifter = enterWithChoice("Shapeshifter", 4);
    expect(shifter.getPowerToughness()).toEqual({ power: 4, toughness: 3 });
    upkeep(opponent);
    expect(game.stack.objects).toHaveLength(0);
    upkeep();
    passPriorityRound();
    game.pendingOptionChoice.submit(player, 2);
    expect(shifter.getPowerToughness()).toEqual({ power: 2, toughness: 5 });
});

test("Staff of Zegon reduces only power until cleanup", () => {
    start();
    const staff = permanent("Staff of Zegon");
    const bear = permanent("Grizzly Bears", opponent);
    player.manaPool[ManaColour.Colourless] = 3;
    activate(staff, { targets: [bear] });
    passPriorityRound();
    expect(bear.getPowerToughness()).toEqual({ power: 0, toughness: 2 });
    event(new GameEvent_Cleanup(player));
    expect(bear.power).toBe(2);
});

test.each([false, true])("Tablet of Epityr sees both deaths, Urza's Miter excludes sacrifices (%s)", sacrifice => {
    start();
    permanent("Tablet of Epityr");
    permanent("Urza's Miter");
    const victim = permanent("Millstone");
    player.manaPool[ManaColour.Colourless] = 4;
    event(sacrifice ? new GameEvent_SacrificePermanent(player, victim) : new GameEvent_DestroyPermanent(victim));
    if (!sacrifice) chooseTriggerOrder();
    expect(game.stack.objects).toHaveLength(sacrifice ? 1 : 2);
    for (let n = game.stack.objects.length; n > 0; n--) {
        passPriorityRound();
        game.pendingManaPaymentChoice.submit(player, ManaPaymentDecision.Pay);
    }
    expect([player.life, player.hand.objects.length]).toEqual([21, sacrifice ? 0 : 1]);
});

test.each([false, true])("Tawnos's Coffin preserves counters and attached Auras when its delayed trigger resolves (leaves = %s)", leaves => {
    start();
    const coffin = permanent("Tawnos's Coffin");
    const victim = permanent("Grizzly Bears", opponent);
    const attached = aura("Holy Strength", victim);
    event(new GameEvent_ChangeCounters(victim, CounterKind.PlusOnePlusOne, CounterOperation.Put, 2));
    player.manaPool[ManaColour.Colourless] = 3;
    activate(coffin, { targets: [victim] });
    passPriorityRound();
    expect(cardsIn(game.exile)).toEqual(expect.arrayContaining([victim.name, attached.name]));
    event(leaves ? new GameEvent_DestroyPermanent(coffin) : new GameEvent_UntapCard(coffin));
    passPriorityRound();
    const returned = opponent.battlefield.objects.find(card => card.card === victim.card);
    expect(returned).not.toBe(victim);
    expect([returned.tapped, counter(returned, CounterKind.PlusOnePlusOne)]).toEqual([true, 2]);
    expect(player.battlefield.objects.find(card => card.card === attached.card)?.attachedTo).toBe(returned);
});

test("Tawnos's Coffin returns a creature if the Coffin's owner leaves a multiplayer game", () => {
    game.addPlayer([]);
    start();
    const coffin = permanent("Tawnos's Coffin", opponent);
    aura("Steal Artifact", coffin);
    const victim = permanent("Grizzly Bears");
    player.manaPool[ManaColour.Colourless] = 3;
    activate(coffin, { targets: [victim] });
    passPriorityRound();
    expect(cardsIn(game.exile)).toContain(victim.name);
    event(new GameEvent_LoseGame(opponent, GameLossReason.Effect));
    passPriorityRound();
    expect(player.battlefield.objects.find(card => card.card === victim.card)?.tapped).toBe(true);
});

test("Tawnos's Wand checks the power threshold at resolution and stops all blockers until cleanup", () => {
    start();
    const wand = permanent("Tawnos's Wand");
    const attacker = permanent("Grizzly Bears");
    const blocker = permanent("Grizzly Bears", opponent);
    player.manaPool[ManaColour.Colourless] = 2;
    activate(wand, { targets: [attacker] });
    passPriorityRound();
    expect(gameEventManager.checkEvent(new GameEvent_DeclareBlocker(blocker, attacker))).toBe(false);
    event(new GameEvent_Cleanup(player));
    expect(gameEventManager.checkEvent(new GameEvent_DeclareBlocker(blocker, attacker))).toBe(true);
});

test("Tetravus creates unenchanted flying tokens and can reclaim only its own tokens", () => {
    start();
    const tetravus = permanent("Tetravus");
    const unrelated = new GameEvent_CreateToken(player, tokenDefinitions.Tetravite);
    event(unrelated);
    upkeep();
    chooseTriggerOrder();
    while (game.stack.objects.length && !game.pendingCounterCountChoice) passPriorityRound();
    expect(game.pendingCounterCountChoice?.max).toBe(3);
    game.pendingCounterCountChoice.submit(player, 1);
    const token = player.battlefield.objects.find(card => card.name === "Tetravite" && card !== unrelated.newObject);
    expect(token?.hasKeyword(Keyword.Flying)).toBe(true);
    expect(hand("Holy Strength").spellTargeter.canTarget(token)).toBe(false);
    expect(counter(tetravus, CounterKind.PlusOnePlusOne)).toBe(2);
    while (game.stack.objects.length && !game.pendingResolutionChoice) passPriorityRound();
    if (!game.pendingResolutionChoice) {
        upkeep();
        chooseTriggerOrder();
        while (game.stack.objects.length && !game.pendingResolutionChoice) {
            passPriorityRound();
            game.pendingCounterCountChoice?.submit(player, 0);
        }
    }
    expect(game.pendingResolutionChoice?.options).toEqual([token]);
    game.pendingResolutionChoice.submit(player, [token]);
    expect([token.retired, unrelated.newObject.retired, counter(tetravus, CounterKind.PlusOnePlusOne)]).toEqual([true, false, 3]);
});

test("The Rack deals damage based on its chosen opponent's current hand at their upkeep", () => {
    start();
    permanent("The Rack");
    upkeep();
    expect(game.stack.objects).toHaveLength(0);
    upkeep(opponent);
    hand("Forest", opponent);
    passPriorityRound();
    expect(opponent.life).toBe(18);
});

test("Triskelion removes a +1/+1 counter as the cost of dealing one damage", () => {
    start();
    const triskelion = permanent("Triskelion");
    expect(counter(triskelion, CounterKind.PlusOnePlusOne)).toBe(3);
    activate(triskelion, { targets: [opponent] });
    expect(triskelion.power).toBe(3);
    passPriorityRound();
    expect(opponent.life).toBe(19);
});

test("Urza's Avenger chooses a keyword and takes -1/-1 until cleanup", () => {
    start();
    const avenger = permanent("Urza's Avenger");
    activate(avenger);
    passPriorityRound();
    game.pendingOptionChoice.submit(player, 2);
    expect([avenger.power, avenger.toughness, avenger.hasKeyword(Keyword.FirstStrike)]).toEqual([3, 3, true]);
    event(new GameEvent_Cleanup(player));
    expect([avenger.power, avenger.hasKeyword(Keyword.FirstStrike)]).toEqual([4, false]);
});

test("Urza's Chalice grants an optional payment when either player casts an artifact", () => {
    start();
    permanent("Urza's Chalice");
    player.manaPool[ManaColour.Colourless] = 1;
    cast(hand("Ornithopter"));
    passPriorityRound();
    game.pendingManaPaymentChoice.submit(player, ManaPaymentDecision.Pay);
    expect(player.life).toBe(21);
});

test("Mishra's Factory animates as a 2/2 Assembly-Worker artifact land and can pump itself", () => {
    const factory = permanent("Mishra's Factory");
    start();
    player.manaPool[ManaColour.Colourless] = 1;
    activate(factory, { index: 1 });
    passPriorityRound();
    expect(factory.types).toEqual([CardType.Land, CardType.Artifact, CardType.Creature]);
    expect(factory.subtypes).toEqual(["Assembly-Worker"]);
    activate(factory, { index: 2, targets: [factory] });
    passPriorityRound();
    expect(factory.getPowerToughness()).toEqual({ power: 3, toughness: 3 });
    event(new GameEvent_Cleanup(player));
    expect(factory.types).toEqual([CardType.Land]);
});

test("Mishra's Workshop can fund artifact spells automatically and leaves only restricted mana floating", () => {
    start();
    const workshop = permanent("Mishra's Workshop");
    const millstone = hand("Millstone");
    const nonartifact = hand("Erhnam Djinn");
    permanent("Forest");
    const effect = permanent("Dragon Engine");
    expect(actions(nonartifact)).toEqual([]);
    cast(millstone);
    expect(workshop.tapped).toBe(true);
    expect(player.manaPool[ManaColour.Colourless]).toBe(1);
    expect(player.spendableMana()[ManaColour.Colourless]).toBe(0);
    expect(actions(effect)).toEqual([]);
});

test("Strip Mine pays its tap and sacrifice costs before destroying the targeted land", () => {
    start();
    const mine = permanent("Strip Mine");
    const forest = permanent("Forest", opponent);
    activate(mine, { index: 1, targets: [forest] });
    expect([mine.retired, forest.retired]).toEqual([true, false]);
    passPriorityRound();
    expect(forest.retired).toBe(true);
});

test.each([
    ["Urza's Mine", NonbasicLandType.UrzasMine, 2],
    ["Urza's Power Plant", NonbasicLandType.UrzasPowerPlant, 2],
    ["Urza's Tower", NonbasicLandType.UrzasTower, 3],
] as const)("%s produces its bonus only while you control both other Urza land subtypes", (name, subtype, bonus) => {
    start();
    const land = permanent(name);
    expect(land.subtypes).toEqual([subtype]);
    const [first, second] = ["Urza's Mine", "Urza's Power Plant", "Urza's Tower"].filter(card => card !== name);
    permanent(first);
    permanent(second, opponent);
    activate(land);
    expect(player.manaPool[ManaColour.Colourless]).toBe(1);
    permanent(second);
    event(new GameEvent_UntapCard(land));
    activate(land);
    expect(player.manaPool[ManaColour.Colourless]).toBe(1 + bonus);
});
