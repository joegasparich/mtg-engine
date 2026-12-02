import { combatShortcutAction } from "~/ai/turnShortcut";
import { PlayerAction_DeclareBlocker } from "@engine/actions/PlayerAction_DeclareBlocker";
import { PlayerAction_DeclareAttacker } from "@engine/actions/PlayerAction_DeclareAttacker";
import playerActionManager,{ type ActionTarget,targetCandidates } from "@engine/actions/PlayerActionManager";
import { CombatManager } from "@engine/CombatManager";
import { CounterKind,CounterOperation } from "@engine/Counters";
import { GameEvent_ActivateAbility,GameEvent_Advance,GameEvent_CastSpell,GameEvent_Cleanup,GameEvent_ChangeCardZone,GameEvent_ChangeCounters,
    GameEvent_DealDamage,GameEvent_DestroyPermanent,GameEvent_DrawCard,GameEvent_GoToStep,GameEvent_StepStart,
    GameEvent_TapCard,GameEvent_UntapCard,ManaPaymentDecision,OptionalDecision } from "@engine/events";
import { GameEvent_BecomeBlocked } from "@engine/events/GameEvent_BecomeBlocked";
import { GameEvent_CheckRequiredAttack,GameEvent_CheckRequiredBlock,GameEvent_CheckBlockLimit,GameEvent_DeclareAttacker,GameEvent_DeclareBlocker } from "@engine/events/GameEvent_CardInteractionChecks";
import { GameEvent_CheckTappedMana } from "@engine/events/GameEvent_CheckTappedMana";
import { DamageKind } from "@engine/events/GameEvent_DealDamage";
import { GameLossReason } from "@engine/events/GameEvent_LoseGame";
import { CardChoicePresentation,ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import Game,{ game } from "@engine/Game";
import { type CardObject,type Permanent,Spell,StackAbility } from "@engine/GameObject";
import { ManaColour } from "@engine/mana";
import { ActionKind,DecisionKind } from "@engine/PlayerDecision";
import type Player from "@engine/Player";
import { isPubliclyRevealed } from "@engine/PlayerObservation";
import { StepIndex } from "@engine/Step";
import { addTestCard,chooseEarliestTimestamps,passPriorityRound,startMainPhase,stockLibrary } from "@engine/tests/testData";
import { BasicLandType,CardSet,Keyword } from "~/defs";
import { cardData } from "~/index";

let player: Player;
let opponent: Player;
const event = gameEventManager.addEvent.bind(gameEventManager);
const definition = (name: string, set = CardSet.Legends) => cardData.find(card => card.name === name && card.printing?.set === set)
    ?? cardData.find(card => card.name === name);
const permanent = (name: string, owner = player) => addTestCard(definition(name), owner, owner.battlefield);
const hand = (name: string, owner = player) => addTestCard(definition(name), owner, owner.hand);
const graveyard = (name: string, owner = player) => addTestCard(definition(name), owner, owner.graveyard);
const names = (zone: { objects: readonly CardObject[] }) => zone.objects.map(card => card.name);
const upkeep = (actor = player) => event(new GameEvent_StepStart(actor, StepIndex.Upkeep));
const start = () => {
    for (const participant of game.players) stockLibrary(participant, 6);
    startMainPhase({ openingHandSize: 0 });
    game.infiniteMana = true;
};
const cast = (name: string, targets: ActionTarget[] = [], mode?: number, actor = player) => {
    const card = hand(name, actor);
    event(new GameEvent_CastSpell(actor, card, targets, 0, mode));
    expect(game.stack.objects.some(object => object instanceof Spell && object.card === card.card), name).toBe(true);
};
const activate = (source: Permanent, index = 0, targets: ActionTarget[] = [], actor = player, costCard?: CardObject) => {
    const abilities = source.abilities.filter(ability => ability.activatable);
    event(new GameEvent_ActivateAbility(actor, source, abilities[index], targets, { costCard }));
};
const aura = (name: string, host: Permanent, owner = player) => {
    const move = new GameEvent_ChangeCardZone(hand(name, owner), owner.battlefield, { attachedTo: host });
    event(move);
    return move.newObject as Permanent;
};
const resolve = () => passPriorityRound();

beforeEach(() => {
    Game.init();
    player = game.addPlayer([]);
    opponent = game.addPlayer([]);
});

test("All Hallow's Eve exiles itself and brings back every player's creatures after two upkeeps", () => {
    start();
    graveyard("Grizzly Bears");
    graveyard("Tundra Wolves", opponent);
    graveyard("Darkness", opponent);
    cast("All Hallow's Eve");
    resolve();
    expect(game.exile.objects[0].counters.get(CounterKind.Scream)).toBe(2);
    upkeep(opponent);
    expect(game.stack.objects).toHaveLength(0);
    upkeep();
    resolve();
    expect(game.exile.objects[0].counters.get(CounterKind.Scream)).toBe(1);
    upkeep();
    resolve();
    expect(game.exile.objects).toHaveLength(0);
    expect(names(player.battlefield)).toContain("Grizzly Bears");
    expect(names(opponent.battlefield)).toContain("Tundra Wolves");
    expect(names(opponent.graveyard)).toContain("Darkness");
    expect(names(player.graveyard)).toContain("All Hallow's Eve");
});

test("Blight destroys its tapped land and Spirit Shackle gives a tapped creature a -0/-2 counter", () => {
    const land = permanent("Forest", opponent);
    const creature = permanent("Hill Giant", opponent);
    aura("Blight", land);
    aura("Spirit Shackle", creature);
    start();
    event(new GameEvent_TapCard(land));
    resolve();
    expect(names(opponent.graveyard)).toContain("Forest");
    expect(names(player.graveyard)).toContain("Blight");
    event(new GameEvent_TapCard(creature));
    resolve();
    expect(creature.counters.get(CounterKind.MinusZeroMinusTwo)).toBe(1);
    expect(creature.getPowerToughness()).toEqual({ power: 3, toughness: 1 });
});

test("Chains of Mephistopheles replaces additional draws with a mill or a discard followed by a draw", () => {
    start();
    permanent("Chains of Mephistopheles");
    const originalTop = player.library.getTopCard();
    event(new GameEvent_DrawCard(player));
    expect(player.hand.objects).toHaveLength(0);
    expect(player.graveyard.objects[0].card).toBe(originalTop.card);

    const toDiscard = hand("Walking Dead");
    event(new GameEvent_DrawCard(player));
    expect(player.graveyard.objects.at(-1).card).toBe(toDiscard.card);
    expect(player.hand.objects).toHaveLength(1);
    expect(gameEventManager.records.thisTurn(GameRecordType.CardDrawn)).toHaveLength(1);
});

test("Chains of Mephistopheles lets the first draw in a player's draw step through", () => {
    start();
    permanent("Chains of Mephistopheles");
    event(new GameEvent_GoToStep(StepIndex.Draw));
    expect(game.currentTurnPlayer()).toBe(opponent);
    expect(opponent.hand.objects).toHaveLength(1);
    event(new GameEvent_DrawCard(opponent));
    expect(opponent.hand.objects).toHaveLength(1);
    expect(opponent.graveyard.objects).toHaveLength(1);
});

test("Cyclopean Mummy exiles the graveyard object created when it dies", () => {
    const mummy = permanent("Cyclopean Mummy");
    start();
    event(new GameEvent_DestroyPermanent(mummy));
    expect(names(player.graveyard)).toContain("Cyclopean Mummy");
    resolve();
    expect(names(game.exile)).toContain("Cyclopean Mummy");
});

test("Cosmic Horror deals damage only if its upkeep ability destroys it", () => {
    const horror = permanent("Cosmic Horror");
    start();
    upkeep();
    resolve();
    game.pendingManaPaymentChoice.submit(player, ManaPaymentDecision.Pay);
    expect(horror.zone).toBe(player.battlefield);
    expect(player.life).toBe(20);

    upkeep();
    resolve();
    game.pendingManaPaymentChoice.submit(player, ManaPaymentDecision.Decline);
    expect(names(player.graveyard)).toContain("Cosmic Horror");
    expect(player.life).toBe(13);
});

test("Darkness prevents combat damage and leaves noncombat damage possible", () => {
    const striker = permanent("Grizzly Bears");
    start();
    cast("Darkness");
    resolve();
    event(new GameEvent_DealDamage(striker, opponent, 2, DamageKind.Combat));
    expect(opponent.life).toBe(20);
    event(new GameEvent_DealDamage(striker, opponent, 1));
    expect(opponent.life).toBe(19);
});

test("Demonic Torment suppresses both attacking and combat damage from its host", () => {
    const creature = permanent("Grizzly Bears", opponent);
    aura("Demonic Torment", creature);
    start();
    expect(gameEventManager.checkEvent(new GameEvent_DeclareAttacker(creature, player))).toBe(false);
    event(new GameEvent_DealDamage(creature, player, 2, DamageKind.Combat));
    expect(player.life).toBe(20);
});

test("Evil Eye of Orms-by-Gore restricts its controller's attackers and its own blockers", () => {
    const eye = permanent("Evil Eye of Orms-by-Gore");
    const other = permanent("Grizzly Bears");
    const wall = permanent("Wall of Earth", opponent);
    const blocker = permanent("Grizzly Bears", opponent);
    start();
    expect(gameEventManager.checkEvent(new GameEvent_DeclareAttacker(eye, opponent))).toBe(true);
    expect(gameEventManager.checkEvent(new GameEvent_DeclareAttacker(other, opponent))).toBe(false);
    expect(gameEventManager.checkEvent(new GameEvent_DeclareBlocker(wall, eye))).toBe(true);
    expect(gameEventManager.checkEvent(new GameEvent_DeclareBlocker(blocker, eye))).toBe(false);
});

test("Fallen Angel sacrifices a creature as a cost and gains power and toughness on resolution", () => {
    const angel = permanent("Fallen Angel");
    const offering = permanent("Grizzly Bears");
    start();
    activate(angel, 0, [], player, offering);
    expect(offering.retired).toBe(true);
    expect(angel.power).toBe(3);
    resolve();
    expect(angel.getPowerToughness()).toEqual({ power: 5, toughness: 4 });
});

test("Greed pays life before it draws", () => {
    const greed = permanent("Greed");
    start();
    activate(greed);
    expect(player.life).toBe(18);
    expect(player.hand.objects).toHaveLength(0);
    resolve();
    expect(player.hand.objects).toHaveLength(1);
});

test("Hellfire counts creatures it actually destroyed before dealing damage", () => {
    const bears = permanent("Grizzly Bears");
    const black = permanent("Cyclopean Mummy", opponent);
    start();
    cast("Hellfire");
    resolve();
    expect(bears.retired).toBe(true);
    expect(black.zone).toBe(opponent.battlefield);
    expect(player.life).toBe(16);
});

test("Jovial Evil counts the target opponent's white creatures", () => {
    permanent("Tundra Wolves");
    permanent("Tundra Wolves", opponent);
    permanent("Thunder Spirit", opponent);
    permanent("Grizzly Bears", opponent);
    start();
    cast("Jovial Evil", [opponent]);
    resolve();
    expect(opponent.life).toBe(16);
});

test("Nether Void counters a spell when its caster declines the tax", () => {
    permanent("Nether Void");
    start();
    cast("Grizzly Bears");
    expect(game.stack.objects.at(-1)).toBeInstanceOf(StackAbility);
    resolve();
    expect(game.pendingManaPaymentChoice.player).toBe(player);
    game.pendingManaPaymentChoice.submit(player, ManaPaymentDecision.Decline);
    expect(names(player.graveyard)).toContain("Grizzly Bears");
    expect(game.stack.objects).toHaveLength(0);
});

test("Pit Scorpion poisons players and the tenth poison counter causes a loss", () => {
    const scorpion = permanent("Pit Scorpion");
    const creature = permanent("Hill Giant", opponent);
    start();
    event(new GameEvent_DealDamage(scorpion, creature, 1));
    expect(game.stack.objects).toHaveLength(0);
    event(new GameEvent_ChangeCounters(opponent, CounterKind.Poison, CounterOperation.Put, 9));
    event(new GameEvent_DealDamage(scorpion, opponent, 1));
    resolve();
    expect(opponent.counters.get(CounterKind.Poison)).toBe(10);
    expect(opponent.lossReason).toBe(GameLossReason.Poison);
});

test.each([["Quagmire", "Lost Soul", "Swamp"], ["Crevasse", "Mountain Yeti", "Mountain"]])(
    "%s allows blocking despite its matching landwalk", (enchantment, attacker, landName) => {
        const walker = permanent(attacker);
        const blocker = permanent("Grizzly Bears", opponent);
        permanent(landName, opponent);
        start();
        expect(gameEventManager.checkEvent(new GameEvent_DeclareBlocker(blocker, walker))).toBe(false);
        permanent(enchantment);
        expect(gameEventManager.checkEvent(new GameEvent_DeclareBlocker(blocker, walker))).toBe(true);
    },
);

test("Syphon Soul gains life equal to the damage actually dealt", () => {
    const third = game.addPlayer([]);
    start();
    cast("Syphon Soul");
    resolve();
    expect([player.life, opponent.life, third.life]).toEqual([24, 18, 18]);
});

test("The Abyss makes the active player choose their own nonartifact creature", () => {
    const bears = permanent("Grizzly Bears", opponent);
    permanent("Ornithopter", opponent);
    permanent("Hill Giant");
    start();
    permanent("The Abyss");
    upkeep(opponent);
    expect(game.pendingTargeter?.player.id).toBe(opponent.id);
    expect(targetCandidates(game.pendingTargeter)).toEqual([bears]);
    game.pendingTargeter.onTargeted([bears]);
    resolve();
    expect(bears.retired).toBe(true);
});

test("Transmutation applies in the switch layer after other power and toughness modifications", () => {
    const creature = permanent("Hill Giant");
    aura("Unholy Strength", creature, opponent);
    start();
    cast("Transmutation", [creature]);
    resolve();
    expect(creature.getPowerToughness()).toEqual({ power: 4, toughness: 5 });
});

test("Underworld Dreams triggers only for an opponent's draws", () => {
    permanent("Underworld Dreams");
    start();
    event(new GameEvent_DrawCard(player));
    expect(game.stack.objects).toHaveLength(0);
    event(new GameEvent_DrawCard(opponent));
    resolve();
    expect(opponent.life).toBe(19);
});

test("Vampire Bats can activate twice in one turn but not three times", () => {
    const bats = permanent("Vampire Bats");
    start();
    const ability = bats.abilities.find(candidate => candidate.activatable);
    activate(bats);
    resolve();
    activate(bats);
    resolve();
    expect(bats.power).toBe(2);
    expect(bats.canActivate(ability, player)).toBe(false);
});

test("Wall of Putrid Flesh prevents damage from enchanted attackers or noncombat sources", () => {
    const wall = permanent("Wall of Putrid Flesh");
    const enchanted = permanent("Hill Giant", opponent);
    aura("Giant Strength", enchanted, opponent);
    start();
    event(new GameEvent_DealDamage(enchanted, wall, 3));
    expect(wall.damageTaken).toBe(0);
});

test("Wall of Shadows is illegal for a Wall-only target, but can be the target of a creature removal spell", () => {
    const wall = permanent("Wall of Shadows");
    const demolition = permanent("Dwarven Demolition Team", opponent);
    start();
    const demolitionTarget = demolition.abilities.find(candidate => candidate.activatable).targeter;
    expect(demolitionTarget.canTarget(wall)).toBe(false);
    expect(hand("Swords to Plowshares", opponent).spellTargeter.canTarget(wall)).toBe(true);
});

test("Wall of Tombstones sets base toughness using the creature cards in its controller's graveyard", () => {
    const wall = permanent("Wall of Tombstones");
    graveyard("Grizzly Bears");
    graveyard("Hill Giant");
    graveyard("Darkness");
    start();
    upkeep();
    resolve();
    expect(wall.getPowerToughness()).toEqual({ power: 0, toughness: 3 });
});

test("Active Volcano can destroy a blue permanent or return an Island", () => {
    const blue = permanent("Azure Drake", opponent);
    const island = permanent("Island", opponent);
    start();
    cast("Active Volcano", [blue], 0);
    resolve();
    expect(blue.retired).toBe(true);
    cast("Active Volcano", [island], 1);
    resolve();
    expect(names(opponent.hand)).toContain("Island");
});

test("Chain Lightning lets the player dealt damage pay and control the copy", () => {
    start();
    cast("Chain Lightning", [opponent]);
    resolve();
    expect(opponent.life).toBe(17);
    game.pendingManaPaymentChoice.submit(opponent, ManaPaymentDecision.Pay);
    game.pendingOptionalChoice.submit(opponent, OptionalDecision.Accept);
    game.pendingTargeter.onTargeted([player]);
    expect(game.stack.objects.at(-1).controller).toBe(opponent);
    resolve();
    game.pendingManaPaymentChoice.submit(player, ManaPaymentDecision.Decline);
    expect(player.life).toBe(17);
});

test("Falling Star uses the shared throw decision and taps only damaged creatures", () => {
    const creature = permanent("Wall of Heat", opponent);
    const protectedFromRed = permanent("Beasts of Bogardan", opponent);
    start();
    cast("Falling Star");
    resolve();
    const choice = game.pendingResolutionChoice;
    expect(choice.presentation).toBe(CardChoicePresentation.ChaosOrbThrow);
    choice.submit(player, [creature, protectedFromRed]);
    expect(creature.damageTaken).toBe(3);
    expect(creature.tapped).toBe(true);
    expect(protectedFromRed.damageTaken).toBe(0);
    expect(protectedFromRed.tapped).toBe(false);
});

test("Firestorm Phoenix returns instead of dying and stays revealed until its owner's next turn", () => {
    const phoenix = permanent("Firestorm Phoenix");
    start();
    event(new GameEvent_DestroyPermanent(phoenix));
    expect(player.graveyard.objects).toHaveLength(0);
    const returned = player.hand.objects.find(card => card.card === phoenix.card);
    expect(returned).toBeTruthy();
    expect(isPubliclyRevealed(returned)).toBe(true);
    expect(returned.canPlay()).toBe(false);
    game.addExtraTurn(player);
    event(new GameEvent_GoToStep(StepIndex.Main));
    expect(isPubliclyRevealed(returned)).toBe(false);
    expect(returned.canPlay()).toBe(true);
});

test("Gravity Sphere suppresses flying while it is on the battlefield", () => {
    const drake = permanent("Azure Drake");
    start();
    const sphere = permanent("Gravity Sphere");
    expect(drake.hasKeyword(Keyword.Flying)).toBe(false);
    event(new GameEvent_DestroyPermanent(sphere));
    expect(drake.hasKeyword(Keyword.Flying)).toBe(true);
});

test("Kobold lords modify only other Kobolds controlled by the same player", () => {
    const kobold = permanent("Crimson Kobolds");
    const rival = permanent("Crookshank Kobolds", opponent);
    const sergeant = permanent("Kobold Drill Sergeant");
    const overlord = permanent("Kobold Overlord");
    const taskmaster = permanent("Kobold Taskmaster");
    start();
    expect(kobold.getPowerToughness()).toEqual({ power: 1, toughness: 2 });
    expect(kobold.hasKeyword(Keyword.FirstStrike)).toBe(true);
    expect(kobold.hasKeyword(Keyword.Trample)).toBe(true);
    expect(sergeant.hasKeyword(Keyword.Trample)).toBe(false);
    expect(taskmaster.power).toBe(taskmaster.card.def.power);
    expect(overlord.hasKeyword(Keyword.FirstStrike)).toBe(true);
    expect(rival.power).toBe(0);
});

test("Land's Edge deals damage only after discarding a land card", () => {
    const edge = permanent("Land's Edge");
    start();
    activate(edge, 0, [opponent], player, hand("Grizzly Bears"));
    resolve();
    expect(opponent.life).toBe(20);
    activate(edge, 0, [opponent], player, hand("Island"));
    resolve();
    expect(opponent.life).toBe(18);
    expect(names(player.graveyard)).toEqual(["Grizzly Bears", "Island"]);
});

test("Primordial Ooze grows and hurts its controller when the payment is declined", () => {
    const ooze = permanent("Primordial Ooze");
    start();
    upkeep();
    resolve();
    game.pendingManaPaymentChoice.submit(player, ManaPaymentDecision.Decline);
    expect(ooze.counters.get(CounterKind.PlusOnePlusOne)).toBe(1);
    expect(ooze.tapped).toBe(true);
    expect(player.life).toBe(19);
});

test("Pyrotechnics sets damage divisions while casting, and a later-illegal target loses its share", () => {
    const doomed = permanent("Hill Giant", opponent);
    start();
    const spell = hand("Pyrotechnics");
    playerActionManager.getCardActions(spell, player)[0].perform(player);
    expect(game.pendingTargetCountChoice.min).toBe(1);
    game.pendingTargetCountChoice.submit(player, 2);
    game.pendingTargeter.onTargeted([opponent, doomed]);
    expect(game.pendingOptionChoice.options).toHaveLength(3);
    game.pendingOptionChoice.submit(player, 0);
    expect((game.stack.objects.at(-1) as Spell).targetDivision).toEqual([1, 3]);
    event(new GameEvent_DestroyPermanent(doomed));
    resolve();
    expect(opponent.life).toBe(19);
});

test("Quarum Trench Gnomes changes both the mana preview and produced mana", () => {
    const gnomes = permanent("Quarum Trench Gnomes");
    const plains = permanent("Plains", player);
    start();
    activate(gnomes, 0, [plains]);
    resolve();
    const ability = plains.abilities.find(candidate => candidate.def.isManaAbility);
    expect(GameEvent_CheckTappedMana.plans(plains, ability)[0].mana[ManaColour.Colourless]).toBe(1);
    activate(plains);
    expect(player.manaPool[ManaColour.W]).toBe(0);
    expect(player.manaPool[ManaColour.Colourless]).toBe(1);
});

test("Storm World damages the upkeep player according to their hand size", () => {
    permanent("Storm World");
    start();
    hand("Island", opponent);
    hand("Forest", opponent);
    upkeep(opponent);
    resolve();
    expect([player.life, opponent.life]).toEqual([20, 18]);
});

test("Winds of Change puts each hand back into its own library and replaces those cards with draws", () => {
    start();
    hand("Hill Giant");
    const bears = hand("Grizzly Bears", opponent);
    hand("Island", opponent);
    cast("Winds of Change");
    resolve();
    chooseEarliestTimestamps(opponent, bears);
    expect([player.hand.objects.length, opponent.hand.objects.length]).toEqual([1, 2]);
    expect(gameEventManager.records.thisTurn(GameRecordType.CardDrawn).map(record => record.player.id)).toEqual([0, 1, 1]);
    expect(names(player.graveyard)).toContain("Winds of Change");
    expect(gameEventManager.records.thisTurn(GameRecordType.CardDrawn)).toHaveLength(3);
});

test("Takklemaggot returns as a curse when there is no eligible creature to enchant", () => {
    const host = permanent("Grizzly Bears", opponent);
    permanent("Wall of Light", opponent);
    const maggot = aura("Takklemaggot", host);
    start();
    upkeep(opponent);
    resolve();
    expect(host.counters.get(CounterKind.MinusZeroMinusOne)).toBe(1);
    event(new GameEvent_DestroyPermanent(host));
    resolve();
    expect(game.pendingResolutionChoice).toBeNull();
    const returned = player.battlefield.objects.find(card => card.card === maggot.card);
    expect(returned.subtypes).not.toContain("Aura");
    upkeep(opponent);
    resolve();
    expect(opponent.life).toBe(19);
});

test("Abomination destroys its opposing green combatant at the end of combat", () => {
    const abomination = permanent("Abomination");
    const blocker = permanent("Grizzly Bears", opponent);
    start();
    CombatManager.attackingCreatures.set(abomination, opponent);
    event(new GameEvent_BecomeBlocked(abomination, blocker));
    resolve();
    expect(blocker.zone).toBe(opponent.battlefield);
    event(new GameEvent_StepStart(player, StepIndex.EndOfCombat));
    resolve();
    expect(blocker.retired).toBe(true);
});

test("Hyperion Blacksmith taps or untaps an opposing artifact", () => {
    const blacksmith = permanent("Hyperion Blacksmith");
    const artifact = permanent("Ornithopter", opponent);
    start();
    activate(blacksmith, 0, [artifact]);
    resolve();
    game.pendingOptionChoice.submit(player, 0);
    expect(artifact.tapped).toBe(true);
    event(new GameEvent_UntapCard(blacksmith));
    activate(blacksmith, 0, [artifact]);
    resolve();
    game.pendingOptionChoice.submit(player, 1);
    expect(artifact.tapped).toBe(false);
});

test("Mold Demon can sacrifice two Swamps to stay on the battlefield", () => {
    permanent("Swamp");
    permanent("Swamp");
    start();
    cast("Mold Demon");
    resolve();
    resolve();
    game.pendingOptionalChoice.submit(player, OptionalDecision.Accept);
    expect(names(player.battlefield)).toContain("Mold Demon");
    expect(names(player.graveyard)).toEqual(["Swamp", "Swamp"]);
});

test.each([
    ["Carrion Ants", 1, 1],
    ["Wall of Opposition", 1, 0],
])("%s gets its activated combat bonus", (name, power, toughness) => {
    const source = permanent(name);
    start();
    const before = source.getPowerToughness();
    activate(source);
    resolve();
    expect(source.getPowerToughness()).toEqual({ power: before.power + power, toughness: before.toughness + toughness });
});

test("Ghosts of the Damned and Hell Swarm reduce power without changing toughness", () => {
    const ghosts = permanent("Ghosts of the Damned");
    const bears = permanent("Grizzly Bears", opponent);
    start();
    activate(ghosts, 0, [bears]);
    resolve();
    expect(bears.getPowerToughness()).toEqual({ power: 1, toughness: 2 });
    cast("Hell Swarm");
    resolve();
    expect(bears.getPowerToughness()).toEqual({ power: 0, toughness: 2 });
    expect(ghosts.getPowerToughness()).toEqual({ power: -1, toughness: 2 });
});

test("Giant Slug grants the chosen landwalk beginning on the player's next upkeep", () => {
    const slug = permanent("Giant Slug");
    const blocker = permanent("Grizzly Bears", opponent);
    permanent("Forest", opponent);
    start();
    activate(slug);
    resolve();
    expect(gameEventManager.checkEvent(new GameEvent_DeclareBlocker(blocker, slug))).toBe(true);
    upkeep();
    resolve();
    game.pendingBasicLandTypeChoice.submit(player, BasicLandType.Forest);
    expect(gameEventManager.checkEvent(new GameEvent_DeclareBlocker(blocker, slug))).toBe(false);
    event(new GameEvent_Cleanup(player));
    expect(gameEventManager.checkEvent(new GameEvent_DeclareBlocker(blocker, slug))).toBe(true);
});

test("Glyph of Doom destroys creatures the chosen Wall blocked even after it leaves combat", () => {
    const wall = permanent("Wall of Heat");
    const attacker = permanent("Hill Giant", opponent);
    start();
    CombatManager.attackingCreatures.set(attacker, player);
    event(new GameEvent_BecomeBlocked(attacker, wall));
    cast("Glyph of Doom", [wall]);
    resolve();
    CombatManager.removeFromCombat(wall);
    event(new GameEvent_StepStart(player, StepIndex.EndOfCombat));
    resolve();
    expect(attacker.retired).toBe(true);
});

test("Hell's Caretaker can raise a creature from its controller's graveyard only during that controller's upkeep", () => {
    const caretaker = permanent("Hell's Caretaker");
    const offering = permanent("Tundra Wolves");
    const dead = graveyard("Hill Giant");
    start();
    const ability = caretaker.abilities.find(candidate => candidate.activatable);
    expect(caretaker.canActivate(ability, player)).toBe(false);
    game.addExtraTurn(player);
    event(new GameEvent_GoToStep(StepIndex.Upkeep));
    activate(caretaker, 0, [dead], player, offering);
    expect(offering.retired).toBe(true);
    resolve();
    expect(names(player.battlefield)).toContain("Hill Giant");
});

test.each([
    ["Horror of Horrors", true],
    ["The Brute", false],
    ["Walking Dead", false],
])("%s sets a regeneration shield on the instructed creature", (name, sacrificeSwamp) => {
    const target = permanent("Walking Dead");
    const swamp = permanent("Swamp");
    const source = sacrificeSwamp ? permanent(name) : name === "The Brute" ? aura(name, target) : target;
    start();
    activate(source, 0, sacrificeSwamp ? [target] : [], player, sacrificeSwamp ? swamp : undefined);
    resolve();
    event(new GameEvent_DestroyPermanent(target));
    expect(target.zone).toBe(player.battlefield);
    expect(target.tapped).toBe(true);
    expect(swamp.retired).toBe(sacrificeSwamp);
});

test("Imprison counters a nonmana tap ability if its controller pays", () => {
    const assassin = permanent("Royal Assassin");
    const victim = permanent("Hill Giant", opponent);
    aura("Imprison", assassin, opponent);
    start();
    event(new GameEvent_TapCard(victim));
    activate(assassin, 0, [victim]);
    expect(game.stack.objects).toHaveLength(2);
    resolve();
    game.pendingManaPaymentChoice.submit(opponent, ManaPaymentDecision.Pay);
    expect(game.stack.objects).toHaveLength(0);
    expect(victim.retired).toBe(false);
});

test("Infernal Medusa destroys any creatures it blocks, and non-Wall creatures that block it", () => {
    const medusa = permanent("Infernal Medusa");
    const wall = permanent("Wall of Heat", opponent);
    const bears = permanent("Grizzly Bears", opponent);
    start();
    CombatManager.attackingCreatures.set(medusa, opponent);
    gameEventManager.performSimultaneous([new GameEvent_BecomeBlocked(medusa, wall), new GameEvent_BecomeBlocked(medusa, bears)]);
    game.checkState();
    expect(game.stack.objects).toHaveLength(1);
    resolve();
    event(new GameEvent_StepStart(player, StepIndex.EndOfCombat));
    resolve();
    expect(wall.retired).toBe(false);
    expect(bears.retired).toBe(true);
});

test("Lesser Werewolf can weaken only a creature blocking or blocked by it", () => {
    const werewolf = permanent("Lesser Werewolf");
    const blocker = permanent("Hill Giant", opponent);
    const other = permanent("Grizzly Bears", opponent);
    start();
    event(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerAction_DeclareAttacker(werewolf).perform(player, [opponent]);
    event(new GameEvent_Advance());
    event(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
    CombatManager.assignBlock(blocker, werewolf);
    event(new GameEvent_Advance());
    const targeter = werewolf.abilities.find(candidate => candidate.activatable).targeter;
    expect(targeter.canTarget(blocker)).toBe(true);
    expect(targeter.canTarget(other)).toBe(false);
    activate(werewolf, 0, [blocker]);
    resolve();
    expect(werewolf.power).toBe(1);
    expect(blocker.counters.get(CounterKind.MinusZeroMinusOne)).toBe(1);
});

test("Shimian Night Stalker redirects all damage to you from the chosen attacking creature", () => {
    const stalker = permanent("Shimian Night Stalker");
    const attacker = permanent("Grizzly Bears", opponent);
    start();
    CombatManager.attackingCreatures.set(attacker, player);
    CombatManager.confirmAttackers();
    activate(stalker, 0, [attacker]);
    resolve();
    event(new GameEvent_DealDamage(attacker, player, 1, DamageKind.Combat));
    event(new GameEvent_DealDamage(attacker, player, 1));
    expect(player.life).toBe(20);
    expect(stalker.damageTaken).toBe(2);
});

test("The Wretched steals creatures blocking it until it leaves your control", () => {
    const source = permanent("The Wretched");
    const blocker = permanent("Hill Giant", opponent);
    start();
    CombatManager.attackingCreatures.set(source, opponent);
    CombatManager.confirmAttackers();
    CombatManager.blockingCreatures.set(blocker, new Set([source]));
    CombatManager.confirmBlocks();
    event(new GameEvent_StepStart(player, StepIndex.EndOfCombat));
    resolve();
    expect(blocker.controller.id).toBe(player.id);
    event(new GameEvent_DestroyPermanent(source));
    expect(blocker.controller.id).toBe(opponent.id);
});

test.each([["Touch of Darkness", "B"], ["Dwarven Song", "R"]])(
    "%s requires at least one target and colours all chosen creatures until cleanup", (name, colour) => {
        const first = permanent("Grizzly Bears");
        const second = permanent("Hill Giant");
        start();
        const source = hand(name);
        playerActionManager.getCardActions(source, player)[0].perform(player);
        expect(game.pendingTargetCountChoice.min).toBe(1);
        expect(game.pendingTargetCountChoice.canChoose(0)).toBe(false);
        game.pendingTargetCountChoice.submit(player, 2);
        game.pendingTargeter.onTargeted([first, second]);
        resolve();
        expect([...first.colours]).toEqual([colour]);
        expect([...second.colours]).toEqual([colour]);
        event(new GameEvent_Cleanup(player));
        expect([...first.colours]).toEqual(["G"]);
    },
);

test.each([["Aerathi Berserker", 3], ["Frost Giant", 2]])(
    "%s gains its rampage bonus only for blockers beyond the first", (name, amount) => {
        const source = permanent(name);
        const first = permanent("Grizzly Bears", opponent);
        const second = permanent("Hill Giant", opponent);
        start();
        const before = source.power;
        CombatManager.attackingCreatures.set(source, opponent);
        CombatManager.blockingCreatures.set(first, new Set([source]));
        CombatManager.blockingCreatures.set(second, new Set([source]));
        CombatManager.confirmBlocks();
        resolve();
        expect(source.power).toBe(before + amount);
    },
);

test("Backdraft uses half the damage actually dealt by the chosen player's sorcery", () => {
    start();
    const sorcery = hand("Disintegrate");
    const def = sorcery.def;
    expect(def).toBeDefined();
    event(new GameEvent_CastSpell(player, sorcery, [opponent], 5));
    resolve();
    expect(opponent.life).toBe(15);
    cast("Backdraft");
    resolve();
    expect(player.life).toBe(18);
});

test("Blazing Effigy adds damage actually dealt to it by a different Blazing Effigy", () => {
    const dying = permanent("Blazing Effigy", player);
    const other = permanent("Blazing Effigy", player);
    const target = permanent("Wall of Earth", opponent);
    start();
    event(new GameEvent_DealDamage(other, dying, 1));
    event(new GameEvent_DestroyPermanent(dying));
    game.pendingTargeter.onTargeted([target]);
    resolve();
    expect(target.damageTaken).toBe(4);
});

test("Blood Lust grants 4 power and leaves a small creature with at least 1 toughness", () => {
    const target = permanent("Grizzly Bears");
    start();
    cast("Blood Lust", [target]);
    resolve();
    expect(target.getPowerToughness()).toEqual({ power: 6, toughness: 1 });
});

test("Crimson Manticore can damage an attacker but cannot target a creature outside combat", () => {
    const manticore = permanent("Crimson Manticore");
    const attacker = permanent("Hill Giant", opponent);
    const other = permanent("Grizzly Bears", opponent);
    start();
    CombatManager.attackingCreatures.set(attacker, player);
    CombatManager.confirmAttackers();
    expect(manticore.abilities.find(candidate => candidate.activatable).targeter.canTarget(other)).toBe(false);
    activate(manticore, 0, [attacker]);
    resolve();
    expect(attacker.damageTaken).toBe(1);
});

test("Disharmony untaps an attacker, removes it from combat, and changes control until cleanup", () => {
    const attacker = permanent("Hill Giant", opponent);
    start();
    game.addExtraTurn(opponent);
    event(new GameEvent_GoToStep(StepIndex.Upkeep));
    event(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerAction_DeclareAttacker(attacker).perform(opponent, [player]);
    event(new GameEvent_Advance());
    event(new GameEvent_Advance());
    cast("Disharmony", [attacker]);
    resolve();
    expect(attacker.controller.id).toBe(player.id);
    expect(CombatManager.isAttacking(attacker)).toBe(false);
    expect(attacker.tapped).toBe(false);
    event(new GameEvent_Cleanup(player));
    expect(attacker.controller.id).toBe(opponent.id);
});

test("Eternal Warrior grants vigilance and Immolation modifies power and toughness", () => {
    const creature = permanent("Hill Giant");
    aura("Eternal Warrior", creature);
    aura("Immolation", creature, opponent);
    start();
    expect(creature.hasKeyword(Keyword.Vigilance)).toBe(true);
    expect(creature.getPowerToughness()).toEqual({ power: 5, toughness: 1 });
});

test("Feint taps a creature's blockers and prevents combat damage from both sides of that block", () => {
    const attacker = permanent("Hill Giant");
    const blocker = permanent("Hill Giant", opponent);
    start();
    CombatManager.attackingCreatures.set(attacker, opponent);
    CombatManager.confirmAttackers();
    CombatManager.blockingCreatures.set(blocker, new Set([attacker]));
    CombatManager.confirmBlocks();
    cast("Feint", [attacker]);
    resolve();
    expect(blocker.tapped).toBe(true);
    event(new GameEvent_DealDamage(blocker, attacker, 3, DamageKind.Combat));
    event(new GameEvent_DealDamage(attacker, blocker, 3, DamageKind.Combat));
    expect([attacker.damageTaken, blocker.damageTaken]).toEqual([0, 0]);
});

test("Glyph of Destruction pumps a blocking Wall, protects it, and destroys it next end step", () => {
    const wall = permanent("Wall of Heat");
    const attacker = permanent("Hill Giant", opponent);
    start();
    CombatManager.attackingCreatures.set(attacker, player);
    CombatManager.confirmAttackers();
    event(new GameEvent_BecomeBlocked(attacker, wall));
    cast("Glyph of Destruction", [wall]);
    resolve();
    expect(wall.power).toBe(wall.card.def.power + 10);
    event(new GameEvent_DealDamage(attacker, wall, 2));
    expect(wall.damageTaken).toBe(0);
    event(new GameEvent_StepStart(player, StepIndex.End));
    resolve();
    expect(wall.retired).toBe(true);
});

test("Spinal Villain destroys a target blue creature", () => {
    const villain = permanent("Spinal Villain");
    const drake = permanent("Azure Drake", opponent);
    start();
    activate(villain, 0, [drake]);
    resolve();
    expect(drake.retired).toBe(true);
});

test("Wall of Dust bars an attacker during its controller's following turn", () => {
    const wall = permanent("Wall of Dust");
    const attacker = permanent("Hill Giant", opponent);
    start();
    game.addExtraTurn(opponent);
    event(new GameEvent_GoToStep(StepIndex.Upkeep));
    event(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerAction_DeclareAttacker(attacker).perform(opponent, [player]);
    event(new GameEvent_Advance());
    event(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
    new PlayerAction_DeclareBlocker(wall).perform(player, [attacker]);
    event(new GameEvent_Advance());
    resolve();
    expect(gameEventManager.checkEvent(new GameEvent_DeclareAttacker(attacker, player))).toBe(true);
    game.addExtraTurn(opponent);
    event(new GameEvent_GoToStep(StepIndex.Upkeep));
    expect(gameEventManager.checkEvent(new GameEvent_DeclareAttacker(attacker, player))).toBe(false);
    event(new GameEvent_Cleanup(opponent));
    expect(gameEventManager.checkEvent(new GameEvent_DeclareAttacker(attacker, player))).toBe(true);
});

test("Imprison taps and removes the enchanted blocker and unblocks its sole attacker", () => {
    const attacker = permanent("Grizzly Bears");
    const blocker = permanent("Hill Giant", opponent);
    aura("Imprison", blocker);
    start();
    event(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerAction_DeclareAttacker(attacker).perform(player, [opponent]);
    event(new GameEvent_Advance());
    event(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
    new PlayerAction_DeclareBlocker(blocker).perform(opponent, [attacker]);
    event(new GameEvent_Advance());

    expect(CombatManager.isBlocked(attacker)).toBe(true);
    resolve();
    game.pendingManaPaymentChoice.submit(player, ManaPaymentDecision.Pay);
    expect(blocker.tapped).toBe(true);
    expect(CombatManager.isBlocking(blocker)).toBe(false);
    expect(CombatManager.isBlocked(attacker)).toBe(false);
});

test("Caverns of Despair caps attackers and allows the best achievable set of attack requirements", () => {
    const optional = permanent("Grizzly Bears");
    const first = permanent("Juggernaut");
    const second = permanent("Juggernaut");
    const highest = permanent("Juggernaut");
    const cavern = permanent("Caverns of Despair");
    start();
    event(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    gameEventManager.onCheck(({ events }) => {
        for (const event of events)
            if (event instanceof GameEvent_CheckRequiredAttack && event.attacker === highest) event.requirements++;
    });
    const attack = (creature: Permanent) => new PlayerAction_DeclareAttacker(creature).perform(player, [opponent]);
    attack(optional);
    attack(first);
    attack(second);
    expect([...CombatManager.attackingCreatures.keys()].map(creature => creature.id)).toEqual([optional.id, first.id]);
    expect(CombatManager.canConfirmAttackers()).toBe(false);

    const decision = game.currentDecision();
    if (decision.kind !== DecisionKind.Actions) throw new Error("Expected an attack declaration menu");
    expect(decision.options.some(option => option.kind === ActionKind.Attack)).toBe(false);
    expect(decision.options[combatShortcutAction(game, decision)]).toMatchObject({ kind: ActionKind.Withdraw, source: optional.id });
    expect(game.submitDecision(decision.chooser, decision.id, combatShortcutAction(game, decision))).toBe(true);

    attack(second);
    expect(CombatManager.canConfirmAttackers()).toBe(false);
    new PlayerAction_DeclareAttacker(second).withdraw(player);
    attack(highest);
    expect(CombatManager.canConfirmAttackers()).toBe(true);
    expect(CombatManager.canConfirmAttackers(new Map([[first, opponent], [second, opponent], [highest, opponent]]))).toBe(false);

    event(new GameEvent_DestroyPermanent(cavern));
    attack(second);
    expect(CombatManager.canConfirmAttackers()).toBe(true);
});

test("Caverns of Despair counts distinct blockers and maximizes block requirements across them", () => {
    const attacker = permanent("Grizzly Bears");
    const other = permanent("Hill Giant");
    const multi = permanent("Wall of Heat", opponent);
    const required = permanent("Wall of Earth", opponent);
    const optional = permanent("Wall of Opposition", opponent);
    permanent("Caverns of Despair");
    start();

    event(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerAction_DeclareAttacker(attacker).perform(player, [opponent]);
    new PlayerAction_DeclareAttacker(other).perform(player, [opponent]);
    event(new GameEvent_Advance());
    event(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
    gameEventManager.onCheck(({ events }) => {
        for (const event of events) {
            if (event instanceof GameEvent_CheckBlockLimit && event.blocker === multi) event.maxAttackers = 2;
            if (event instanceof GameEvent_CheckRequiredBlock && (event.blocker === multi || event.blocker === required))
                event.requirements++;
        }
    });

    const tryBlock = (blocker: Permanent, creature: Permanent) => new PlayerAction_DeclareBlocker(blocker).perform(opponent, [creature]);
    tryBlock(multi, attacker);
    tryBlock(multi, other);
    tryBlock(optional, attacker);
    tryBlock(required, attacker);
    expect(CombatManager.blockingCreatures.size).toBe(2);
    expect(CombatManager.blockingCreatures.get(multi).size).toBe(2);
    expect(CombatManager.canConfirmBlocks()).toBe(false);
    const decision = game.currentDecision();
    if (decision.kind !== DecisionKind.Actions) throw new Error("Expected a block declaration menu");
    expect(decision.options[combatShortcutAction(game, decision)]).toMatchObject({ kind: ActionKind.Withdraw, source: optional.id });

    new PlayerAction_DeclareBlocker(optional).withdraw(opponent);
    tryBlock(required, attacker);
    expect(CombatManager.canConfirmBlocks()).toBe(true);
});

test("Caverns of Despair lets each defending player declare up to two blockers independently", () => {
    const defender = game.addPlayer([]);
    const first = permanent("Grizzly Bears");
    const second = permanent("Grizzly Bears");
    const left = [permanent("Wall of Heat", opponent), permanent("Wall of Earth", opponent)];
    const right = [permanent("Wall of Heat", defender), permanent("Wall of Earth", defender)];
    permanent("Caverns of Despair");
    start();
    event(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerAction_DeclareAttacker(first).perform(player, [opponent]);
    new PlayerAction_DeclareAttacker(second).perform(player, [defender]);
    event(new GameEvent_Advance());
    event(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
    for (const blocker of left) new PlayerAction_DeclareBlocker(blocker).perform(opponent, [first]);
    event(new GameEvent_Advance());
    for (const blocker of right) new PlayerAction_DeclareBlocker(blocker).perform(defender, [second]);
    expect(CombatManager.canConfirmBlocks()).toBe(true);
    event(new GameEvent_Advance());
    expect(CombatManager.blockingCreatures.size).toBe(4);
});

test("Quarum Trench Gnomes changes the mana type Mana Flare sees in its preview and trigger", () => {
    permanent("Mana Flare");
    const gnomes = permanent("Quarum Trench Gnomes");
    const plains = permanent("Plains");
    start();
    activate(gnomes, 0, [plains]);
    resolve();

    const plan = GameEvent_CheckTappedMana.plans(plains, plains.abilities[0])[0];
    expect(plan.mana[ManaColour.W]).toBe(0);
    expect(plan.mana[ManaColour.Colourless]).toBe(2);
    activate(plains);
    expect(player.manaPool[ManaColour.W]).toBe(0);
    expect(player.manaPool[ManaColour.Colourless]).toBe(2);
});

test("The Abyss can destroy a creature with a prepared regeneration shield", () => {
    const target = permanent("Walking Dead");
    start();
    permanent("The Abyss", opponent);
    upkeep();
    game.pendingTargeter.onTargeted([target]);
    activate(target);
    resolve();
    expect(target.zone).toBe(player.battlefield);
    resolve();
    expect(target.retired).toBe(true);
});

test("Takklemaggot requires a legal creature when it can reattach, even one controlled by the Aura's owner", () => {
    const host = permanent("Grizzly Bears", opponent);
    const ownCreature = permanent("Grizzly Bears");
    const otherCreature = permanent("Hill Giant", opponent);
    const protectedFromBlack = permanent("Wall of Light", opponent);
    const maggot = aura("Takklemaggot", host);
    start();

    event(new GameEvent_DestroyPermanent(host));
    resolve();
    const choice = game.pendingResolutionChoice;
    expect(choice.player.id).toBe(opponent.id);
    expect(choice.canChoose([])).toBe(false);
    expect(choice.canChoose([protectedFromBlack])).toBe(false);
    expect(choice.canChoose([otherCreature])).toBe(true);
    choice.submit(opponent, [ownCreature]);
    const returned = player.battlefield.objects.find(card => card.card === maggot.card);
    expect(returned.attachedTo?.id).toBe(ownCreature.id);
    expect(returned.subtypes).toContain("Aura");
});

test("two Chains of Mephistopheles each replace the same additional draw once", () => {
    start();
    permanent("Chains of Mephistopheles");
    permanent("Chains of Mephistopheles", opponent);
    const first = hand("Walking Dead");
    const second = hand("Wall of Earth");
    event(new GameEvent_DrawCard(player));
    const order = game.pendingReplacementChoice;
    if (order?.kind !== ResolutionChoiceKind.ReplacementOrder) throw new Error("Expected a replacement order choice");
    expect(order.options).toHaveLength(2);
    order.submit(player, 0);
    game.pendingResolutionChoice.submit(player, [first]);
    expect(player.graveyard.objects.map(card => card.card.id)).toEqual([first.card.id, second.card.id]);
    expect(gameEventManager.records.thisTurn(GameRecordType.CardDrawn)).toHaveLength(1);
    expect(player.hand.objects).toHaveLength(1);
});
