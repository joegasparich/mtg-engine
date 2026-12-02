import type { ActionTarget } from "@engine/actions/PlayerActionManager";
import { CombatManager } from "@engine/CombatManager";
import { GameEvent_ActivateAbility,GameEvent_ChangeCardZone,GameEvent_DealDamage,GameEvent_DestroyPermanent,GameEvent_GoToStep,GameEvent_UntapCard } from "@engine/events";
import { GameEvent_CheckRequiredBlock,GameEvent_DeclareAttacker } from "@engine/events/GameEvent_CardInteractionChecks";
import { DamageKind } from "@engine/events/GameEvent_DealDamage";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import type { CardObject,Permanent } from "@engine/GameObject";
import { ManaColour } from "@engine/mana";
import type Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { addTestCard,passPriorityRound,startMainPhase,stockLibrary } from "@engine/tests/testData";
import { CardSupertype,CardType,Keyword } from "~/defs";
import { cardData } from "~/index";

let player: Player;
let opponent: Player;
const definition = (name: string) => cardData.find(card => card.name === name);
const put = (name: string, controller = player) => addTestCard(definition(name), controller, controller.battlefield);
const hand = (name: string, owner = player) => addTestCard(definition(name), owner, owner.hand);
const run = (action: Parameters<typeof gameEventManager.addEvent>[0]) => gameEventManager.addEvent(action);
const activate = (source: Permanent, index: number, ...targets: ActionTarget[]) =>
    run(new GameEvent_ActivateAbility(player, source, source.abilities[index], targets));
const hasKeyword = (card: CardObject, keyword: Keyword) => card.abilities.some(ability => ability.def.keyword === keyword);

function start() {
    for (const seat of game.players) stockLibrary(seat, 5);
    startMainPhase({ startingSeat: 0, openingHandSize: 0 });
}

function cast(name: string, ...targets: ActionTarget[]) {
    const card = hand(name);
    expect(game.stack.spellCast(player, card, targets)).toBe(true);
    passPriorityRound();
}

beforeEach(() => {
    Game.init();
    player = game.addPlayer([]);
    opponent = game.addPlayer([]);
    game.infiniteMana = true;
});

test("Concordant Crossroads grants both sides haste and Living Plane replaces it by the world rule", () => {
    const first = put("Grizzly Bears");
    const other = put("Grizzly Bears", opponent);
    const karakas = put("Karakas");
    const planeSource = put("Concordant Crossroads");
    expect([first, other].every(card => hasKeyword(card, Keyword.Haste))).toBe(true);
    expect(karakas.hasType(CardType.Creature)).toBe(false);

    put("Living Plane", opponent);
    expect(planeSource.retired).toBe(true);
    expect([first, other].some(card => hasKeyword(card, Keyword.Haste))).toBe(false);
    expect(karakas.types).toEqual([CardType.Land, CardType.Creature]);
    expect(karakas.hasSupertype(CardSupertype.Legendary)).toBe(true);
    expect(karakas.getPowerToughness()).toEqual({ power: 1, toughness: 1 });
});

test("Arena of the Ancients taps legendary creatures and blocks their turn-based untap", () => {
    const legend = put("Jasmine Boreal");
    const bear = put("Grizzly Bears");
    start();
    put("Arena of the Ancients");
    passPriorityRound();
    expect(legend.tapped).toBe(true);
    expect(bear.tapped).toBe(false);
    game.addExtraTurn(player);
    run(new GameEvent_GoToStep(StepIndex.Upkeep));
    expect(legend.tapped).toBe(true);
    run(new GameEvent_UntapCard(legend));
    expect(legend.tapped).toBe(false);
});

test("Bronze Horse prevents damage from spells targeting it while another creature is controlled", () => {
    const horse = put("Bronze Horse");
    const ally = put("Grizzly Bears");
    start();
    cast("Lightning Bolt", horse);
    expect(horse.damageTaken).toBe(0);
    run(new GameEvent_DestroyPermanent(ally));
    cast("Lightning Bolt", horse);
    expect(horse.damageTaken).toBe(3);
});

test("Gauntlets of Chaos exchanges control of matching permanent types and destroys attached Auras", () => {
    const gauntlets = put("Gauntlets of Chaos");
    const ours = put("Grizzly Bears");
    const theirs = put("Durkwood Boars", opponent);
    const auraMove = new GameEvent_ChangeCardZone(hand("Unholy Strength"), player.battlefield, { attachedTo: ours });
    run(auraMove);
    start();
    activate(gauntlets, 0, ours, theirs);
    passPriorityRound();
    expect(ours.controller).toBe(opponent);
    expect(theirs.controller).toBe(player);
    expect(auraMove.newObject.retired).toBe(true);
});

test("Kry Shield adds toughness from mana value and prevents damage dealt by that creature", () => {
    const shield = put("Kry Shield");
    const bear = put("Grizzly Bears");
    start();
    activate(shield, 0, bear);
    passPriorityRound();
    expect(bear.toughness).toBe(4);
    run(new GameEvent_DealDamage(bear, opponent, 2));
    run(new GameEvent_DealDamage(shield, bear, 1));
    expect(opponent.life).toBe(20);
    expect(bear.damageTaken).toBe(1);
});

test("Horn of Deafening prevents the targeted creature's combat damage only", () => {
    const horn = put("Horn of Deafening");
    const bear = put("Grizzly Bears", opponent);
    start();
    activate(horn, 0, bear);
    passPriorityRound();
    run(new GameEvent_DealDamage(bear, player, 2, DamageKind.Combat));
    run(new GameEvent_DealDamage(bear, player, 1));
    expect(player.life).toBe(19);
});

test("Relic Barrier taps an artifact controlled by another player", () => {
    const barrier = put("Relic Barrier");
    const tome = put("Jayemdae Tome", opponent);
    start();
    activate(barrier, 0, tome);
    passPriorityRound();
    expect(tome.tapped).toBe(true);
});

test("Storm Seeker counts the target's hand and Typhoon counts that opponent's Islands", () => {
    start();
    hand("Forest", opponent);
    hand("Plains", opponent);
    hand("Mountain", opponent);
    put("Island", opponent);
    put("Tropical Island", opponent);
    put("Island");
    cast("Storm Seeker", opponent);
    expect(opponent.life).toBe(17);
    cast("Typhoon");
    expect(opponent.life).toBe(15);
    expect(player.life).toBe(20);
});

test("Untamed Wilds can find a basic land while excluding a nonbasic with basic land types", () => {
    start();
    const nonbasic = addTestCard(definition("Tropical Island"), player, player.library);
    const island = addTestCard(definition("Island"), player, player.library);
    cast("Untamed Wilds");
    const choice = game.pendingResolutionChoice;
    expect(choice.options.some(card => card === nonbasic)).toBe(false);
    choice.submit(player, [island]);
    expect(player.battlefield.objects.map(card => card.name)).toEqual(["Island"]);
});

test("Willow Satyr only takes legendary creatures and the control effect ends as it untaps", () => {
    const willow = put("Willow Satyr");
    const legend = put("Jasmine Boreal", opponent);
    const bear = put("Grizzly Bears", opponent);
    start();
    activate(willow, 1, bear);
    expect(willow.tapped).toBe(false);
    activate(willow, 1, legend);
    passPriorityRound();
    expect(legend.controller).toBe(player);
    run(new GameEvent_UntapCard(willow));
    expect(legend.controller).toBe(opponent);
});

test("Deadfall lets legally declared creatures block an attacker with forestwalk", () => {
    const cats = put("Cat Warriors");
    const bear = put("Grizzly Bears", opponent);
    put("Forest", opponent);
    start();
    CombatManager.attackingCreatures.set(cats, opponent);
    expect(CombatManager.canBlockAttacker(bear, cats)).toBe(false);
    put("Deadfall", opponent);
    expect(CombatManager.canBlockAttacker(bear, cats)).toBe(true);
});

test.each([
    ["Adventurers' Guildhouse", "Jasmine Boreal"], ["Cathedral of Serra", "Jasmine Boreal"],
    ["Mountain Stronghold", "Tetsuo Umezawa"], ["Seafarer's Quay", "Tetsuo Umezawa"], ["Unholy Citadel", "Tetsuo Umezawa"],
])("%s grants bands with other to %s only while you control both", (landName, legendName) => {
    const legend = put(legendName);
    const other = put(legendName, opponent);
    const unqualified = put("Grizzly Bears");
    const land = put(landName);
    expect(hasKeyword(legend, Keyword.BandsWithOther)).toBe(true);
    expect(hasKeyword(other, Keyword.BandsWithOther)).toBe(false);
    expect(hasKeyword(unqualified, Keyword.BandsWithOther)).toBe(false);
    run(new GameEvent_DestroyPermanent(land));
    expect(hasKeyword(legend, Keyword.BandsWithOther)).toBe(false);
});

test("Hammerheim strips legendary landwalk and Urborg lets the controller strip swampwalk", () => {
    const hammerheim = put("Hammerheim");
    const urborg = put("Urborg");
    const livonya = put("Livonya Silone");
    const soul = put("Lost Soul");
    const bear = put("Grizzly Bears", opponent);
    put("Karakas", opponent);
    put("Swamp", opponent);
    start();
    CombatManager.attackingCreatures.set(livonya, opponent);
    CombatManager.attackingCreatures.set(soul, opponent);
    expect(CombatManager.canBlockAttacker(bear, livonya)).toBe(false);
    expect(CombatManager.canBlockAttacker(bear, soul)).toBe(false);

    activate(hammerheim, 1, livonya);
    passPriorityRound();
    expect(CombatManager.canBlockAttacker(bear, livonya)).toBe(true);
    activate(urborg, 1, soul);
    passPriorityRound();
    const mode = game.pendingOptionChoice;
    mode.submit(player, mode.options.indexOf("Loses swampwalk"));
    expect(CombatManager.canBlockAttacker(bear, soul)).toBe(true);
});

test("Tolaria removes both banding and bands with other during an upkeep", () => {
    const tolaria = put("Tolaria");
    const ayesha = put("Ayesha Tanaka");
    put("Cathedral of Serra");
    start();
    expect(hasKeyword(ayesha, Keyword.Banding)).toBe(true);
    expect(hasKeyword(ayesha, Keyword.BandsWithOther)).toBe(true);
    activate(tolaria, 1, ayesha);
    expect(tolaria.tapped).toBe(false);
    game.addExtraTurn(player);
    run(new GameEvent_GoToStep(StepIndex.Upkeep));
    activate(tolaria, 1, ayesha);
    passPriorityRound();
    expect(hasKeyword(ayesha, Keyword.Banding)).toBe(false);
    expect(hasKeyword(ayesha, Keyword.BandsWithOther)).toBe(false);
});

test("The Tabernacle at Pendrell Vale destroys the untaxed creatures on their own upkeep", () => {
    start();
    const bear = put("Grizzly Bears");
    const theirBear = put("Grizzly Bears", opponent);
    put("The Tabernacle at Pendrell Vale");
    game.infiniteMana = false;
    game.addExtraTurn(player);
    run(new GameEvent_GoToStep(StepIndex.Upkeep));
    passPriorityRound();
    expect(bear.retired).toBe(true);
    expect(theirBear.retired).toBe(false);
});

test("Fire Sprites makes red mana and Emerald Dragonfly can gain first strike", () => {
    const sprite = put("Fire Sprites");
    const fly = put("Emerald Dragonfly");
    start();
    activate(sprite, 1);
    expect(sprite.tapped).toBe(true);
    expect(player.manaPool[ManaColour.R]).toBe(1);
    activate(fly, 1);
    passPriorityRound();
    expect(hasKeyword(fly, Keyword.FirstStrike)).toBe(true);
});

test("Pixie Queen grants flying, Radjan Spirit removes it, and Pradesh Gypsies reduce power", () => {
    const queen = put("Pixie Queen");
    const radjan = put("Radjan Spirit");
    const gypsies = put("Pradesh Gypsies");
    const bear = put("Grizzly Bears");
    start();
    activate(queen, 1, bear);
    passPriorityRound();
    expect(hasKeyword(bear, Keyword.Flying)).toBe(true);
    activate(radjan, 0, bear);
    passPriorityRound();
    expect(hasKeyword(bear, Keyword.Flying)).toBe(false);
    activate(gypsies, 0, bear);
    passPriorityRound();
    expect(bear.getPowerToughness()).toEqual({ power: 0, toughness: 2 });
});

test("Aisling Leprechaun turns the blocking creature green without changing the other creatures", () => {
    const leprechaun = put("Aisling Leprechaun");
    const blocker = put("Tundra Wolves", opponent);
    const other = put("Tundra Wolves", opponent);
    start();
    CombatManager.attackingCreatures.set(leprechaun, opponent);
    CombatManager.confirmAttackers();
    CombatManager.assignBlock(blocker, leprechaun);
    CombatManager.confirmBlocks();
    passPriorityRound();
    expect([...blocker.colours]).toEqual(["G"]);
    expect([...other.colours]).toEqual(["W"]);
});

test("Elven Riders can only be blocked by a Wall or a creature with flying", () => {
    const riders = put("Elven Riders");
    const bear = put("Grizzly Bears", opponent);
    const wall = put("Wall of Earth", opponent);
    const drake = put("Azure Drake", opponent);
    start();
    CombatManager.attackingCreatures.set(riders, opponent);
    expect(CombatManager.canBlockAttacker(bear, riders)).toBe(false);
    expect(CombatManager.canBlockAttacker(wall, riders)).toBe(true);
    expect(CombatManager.canBlockAttacker(drake, riders)).toBe(true);
});

test("Killer Bees can pump repeatedly and Subdue prevents all its combat damage", () => {
    const bees = put("Killer Bees");
    start();
    activate(bees, 1);
    passPriorityRound();
    activate(bees, 1);
    passPriorityRound();
    expect(bees.getPowerToughness()).toEqual({ power: 2, toughness: 3 });
    cast("Subdue", bees);
    expect(bees.toughness).toBe(6);
    run(new GameEvent_DealDamage(bees, opponent, 2, DamageKind.Combat));
    expect(opponent.life).toBe(20);
});

test("Sylvan Paradise can turn multiple target creatures green", () => {
    const first = put("Tundra Wolves");
    const second = put("Azure Drake", opponent);
    start();
    cast("Sylvan Paradise", first, second);
    expect([...first.colours]).toEqual(["G"]);
    expect([...second.colours]).toEqual(["G"]);
});

test("Master of the Hunt creates a named Wolf with bands with other, which Shelkin Brownie can remove", () => {
    const master = put("Master of the Hunt");
    const brownie = put("Shelkin Brownie");
    start();
    activate(master, 0);
    passPriorityRound();
    const wolf = player.battlefield.objects.find(card => card.name === "Wolves of the Hunt");
    expect(wolf.subtypes).toContain("Wolf");
    expect(hasKeyword(wolf, Keyword.BandsWithOther)).toBe(true);
    activate(brownie, 0, wolf);
    passPriorityRound();
    expect(hasKeyword(wolf, Keyword.BandsWithOther)).toBe(false);
});

test("Giant Turtle cannot attack on the turn after it last attacked", () => {
    const turtle = put("Giant Turtle");
    const canAttack = () => gameEventManager.checkEvent(new GameEvent_DeclareAttacker(turtle, opponent));
    start();
    expect(canAttack()).toBe(true);
    CombatManager.attackingCreatures.set(turtle, opponent);
    CombatManager.confirmAttackers();
    CombatManager.reset();
    game.addExtraTurn(player);
    run(new GameEvent_GoToStep(StepIndex.Upkeep));
    expect(canAttack()).toBe(false);
    game.addExtraTurn(player);
    run(new GameEvent_GoToStep(StepIndex.Upkeep));
    expect(canAttack()).toBe(true);
});

test("Arboria permits attacks against a player who put a nontoken permanent onto the battlefield last turn", () => {
    const bear = put("Grizzly Bears");
    const canAttack = () => gameEventManager.checkEvent(new GameEvent_DeclareAttacker(bear, opponent));
    put("Arboria");
    start();
    expect(canAttack()).toBe(false);
    game.addExtraTurn(opponent);
    run(new GameEvent_GoToStep(StepIndex.Upkeep));
    run(new GameEvent_GoToStep(StepIndex.Main));
    put("Forest", opponent);
    game.addExtraTurn(player);
    run(new GameEvent_GoToStep(StepIndex.Upkeep));
    expect(canAttack()).toBe(true);
});

test("Reincarnation returns a chosen creature from the dead creature's owner's graveyard", () => {
    const bear = put("Grizzly Bears", opponent);
    const card = addTestCard(definition("Durkwood Boars"), opponent, opponent.graveyard);
    start();
    cast("Reincarnation", bear);
    run(new GameEvent_DestroyPermanent(bear));
    passPriorityRound();
    const choice = game.pendingResolutionChoice;
    expect(choice.options.includes(card)).toBe(true);
    choice.submit(player, [card]);
    expect(opponent.battlefield.objects.map(object => object.card)).toEqual([card.card]);
});

test("Glyph of Reincarnation remembers what the Wall blocked and returns a creature to its owner", () => {
    const wall = put("Wall of Earth");
    const attacker = put("Grizzly Bears", opponent);
    const card = addTestCard(definition("Durkwood Boars"), opponent, opponent.graveyard);
    start();
    CombatManager.attackingCreatures.set(attacker, player);
    CombatManager.confirmAttackers();
    CombatManager.assignBlock(wall, attacker);
    CombatManager.confirmBlocks();
    CombatManager.reset();
    run(new GameEvent_GoToStep(StepIndex.SecondMain));
    cast("Glyph of Reincarnation", wall);
    expect(attacker.retired).toBe(true);
    const choice = game.pendingResolutionChoice;
    expect(choice.options.includes(card)).toBe(true);
    choice.submit(player, [card]);
    expect(opponent.battlefield.objects.map(object => object.card)).toEqual([card.card]);
});

test("Marble Priest requires a Wall to block and prevents its combat damage", () => {
    const marble = put("Marble Priest");
    const wall = put("Wall of Heat", opponent);
    start();
    CombatManager.attackingCreatures.set(marble, opponent);
    CombatManager.confirmAttackers();
    const requirement = new GameEvent_CheckRequiredBlock(wall, marble);
    gameEventManager.checkEvent(requirement);
    expect(requirement.requirements).toBe(1);
    run(new GameEvent_DealDamage(wall, marble, 2, DamageKind.Combat));
    expect(marble.damageTaken).toBe(0);
});

test("Alchor's Tomb permanently recolours a permanent controlled by its activator", () => {
    const tomb = put("Alchor's Tomb");
    const bear = put("Grizzly Bears");
    start();
    activate(tomb, 0, bear);
    passPriorityRound();
    game.pendingColourChoice.submit(player, "U");
    expect([...bear.colours]).toEqual(["U"]);
    game.addExtraTurn(player);
    run(new GameEvent_GoToStep(StepIndex.Upkeep));
    expect([...bear.colours]).toEqual(["U"]);
});

test("Al-abara's Carpet prevents damage from attackers without flying", () => {
    const carpet = put("Al-abara's Carpet");
    const bear = put("Grizzly Bears", opponent);
    const drake = put("Azure Drake", opponent);
    start();
    activate(carpet, 0);
    passPriorityRound();
    CombatManager.attackingCreatures.set(bear, player);
    CombatManager.attackingCreatures.set(drake, player);
    CombatManager.confirmAttackers();
    run(new GameEvent_DealDamage(bear, player, 2, DamageKind.Combat));
    run(new GameEvent_DealDamage(drake, player, 2, DamageKind.Combat));
    expect(player.life).toBe(18);
});
