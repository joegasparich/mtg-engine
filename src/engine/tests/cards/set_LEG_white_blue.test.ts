import type { ActionTarget } from "@engine/actions/PlayerActionManager";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { PlayerAction_ActivateAbility } from "@engine/actions/PlayerAction_ActivateAbility";
import { AbilityParts } from "@engine/abilities/registry";
import { CombatManager } from "@engine/CombatManager";
import { CounterKind,CounterOperation } from "@engine/Counters";
import {
    DamageKind,GameEvent_Advance,GameEvent_BecomeBlocked,GameEvent_ChangeCounters,GameEvent_Cleanup,
    GameEvent_DealDamage,GameEvent_DeclareAttacker,GameEvent_DeclareBlocker,GameEvent_DestroyPermanent,GameEvent_GoToStep,
    GameEvent_StepStart,GameEvent_TapCard,GameEvent_UntapCard,GameEvent_UntapForTurn,GameRecordType,ManaPaymentDecision,OptionalDecision,
} from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { type CardObject,Permanent,Spell } from "@engine/GameObject";
import { ManaColour } from "@engine/mana";
import type Player from "@engine/Player";
import { isPubliclyRevealed } from "@engine/PlayerObservation";
import { StepIndex } from "@engine/Step";
import { addTestCard,chooseEarliestTimestamps,moveTestCard,passPriorityRound,startMainPhase,stockLibrary } from "@engine/tests/testData";
import { CardSet,definitionColours,Keyword } from "~/defs";
import { cardData } from "~/index";

const event = gameEventManager.addEvent.bind(gameEventManager);
const definition = (name: string) => cardData.find(card => card.name === name);
let player: Player;
let opponent: Player;

const permanent = (name: string, owner = player) => addTestCard(definition(name), owner, owner.battlefield);
const hand = (name: string, owner = player) => addTestCard(definition(name), owner, owner.hand);
const library = (name: string, owner = player) => addTestCard(definition(name), owner, owner.library);
const graveyard = (name: string, owner = player) => addTestCard(definition(name), owner, owner.graveyard);
const upkeep = (active = player) => event(new GameEvent_StepStart(active, StepIndex.Upkeep));
const cleanup = () => event(new GameEvent_Cleanup(player));
const damage = (source: Permanent, recipient: Permanent | Player, amount: number, kind = DamageKind.Noncombat) =>
    event(new GameEvent_DealDamage(source, recipient, amount, kind));
const names = (zone: { objects: readonly CardObject[] }) => zone.objects.map(card => card.name);

function cast(name: string, targets: ActionTarget[] = [], { x = 0, mode, caster = player }: {
    x?: number; mode?: number; caster?: Player;
} = {}) {
    const card = hand(name, caster);
    expect(game.stack.spellCast(caster, card, targets, x, mode), name).toBe(true);
    return game.stack.objects.find(object => object instanceof Spell && object.card === card.card) as Spell;
}

function resolve() {
    expect(game.stack.objects.length).toBeGreaterThan(0);
    passPriorityRound();
}

function aura(name: string, attachment: Permanent, owner = player) {
    cast(name, [attachment], { caster: owner });
    resolve();
    return owner.battlefield.objects.find(card => card.name === name) as Permanent;
}

function activate(card: Permanent, target?: ActionTarget, actor = player) {
    const action = playerActionManager.getCardActions(card, actor).find(candidate =>
        candidate instanceof PlayerAction_ActivateAbility && (!target || candidate.ability.targeter));
    expect(action, card.name).toBeDefined();
    action.perform(actor);
    if (target) {
        expect(game.pendingTargeter?.player).toBe(actor);
        game.pendingTargeter.onTargeted([target]);
    }
}

function nextOwnMain() {
    game.addExtraTurn(player);
    event(new GameEvent_GoToStep(StepIndex.Main));
}

function declareBlock(attacker: Permanent, blocker: Permanent) {
    CombatManager.attackingCreatures.set(attacker, blocker.controller);
    CombatManager.confirmAttackers();
    CombatManager.blockingCreatures.set(blocker, new Set([attacker]));
    event(new GameEvent_BecomeBlocked(attacker, blocker));
}

beforeEach(() => {
    Game.init();
    player = game.addPlayer([]);
    opponent = game.addPlayer([]);
    stockLibrary(player, 6);
    stockLibrary(opponent, 6);
    startMainPhase({ openingHandSize: 0 });
    game.infiniteMana = true;
});

const legends = cardData.filter(card => {
    if (card.printing?.set !== CardSet.Legends) return false;
    const colours = definitionColours(card);
    return colours.length === 1 && (colours[0] === "W" || colours[0] === "U");
});
test.each(legends.map(card => [card.name, card] as const))("%s has registered Legends ability parts", (_name, card) => {
    const check = (config: unknown) => {
        if (!config || typeof config !== "object") return;
        for (const [name, value] of Object.entries(config)) {
            if (name.startsWith("AbilityPart_")) expect(AbilityParts[name], name).toBeDefined();
            check(value);
        }
    };
    check(card.abilities);
    check(card.spellModes);
});

test("Akron Legionnaire, Moat and Amrou Kithkin govern independent combat restrictions", () => {
    const akron = permanent("Akron Legionnaire");
    const bear = permanent("Grizzly Bears");
    const artifact = permanent("Juggernaut");
    const flyer = permanent("Air Elemental", opponent);
    const attackCheck = (card: Permanent, defender = opponent) => gameEventManager.checkEvent(new GameEvent_DeclareAttacker(card, defender));
    expect(attackCheck(akron)).toBe(true);
    expect(attackCheck(bear)).toBe(false);
    expect(attackCheck(artifact)).toBe(true);
    permanent("Moat");
    expect(attackCheck(akron)).toBe(false);
    expect(attackCheck(flyer, player)).toBe(true);
    const kithkin = permanent("Amrou Kithkin");
    expect(gameEventManager.checkEvent(new GameEvent_DeclareBlocker(flyer, kithkin))).toBe(false);
});

test("Alabaster Potion uses the declared X in either mode", () => {
    cast("Alabaster Potion", [player], { x: 4, mode: 0 });
    resolve();
    expect(player.life).toBe(24);

    const bear = permanent("Grizzly Bears", opponent);
    cast("Alabaster Potion", [player], { x: 3, mode: 1 });
    resolve();
    damage(bear, player, 2);
    damage(bear, player, 2);
    expect(player.life).toBe(23);
});

test("Angelic Voices and Ivory Guardians recalculate their bonuses as conditions change", () => {
    const voice = permanent("Angelic Voices");
    const guardians = permanent("Ivory Guardians");
    const second = permanent("Ivory Guardians", opponent);
    expect([guardians.power, second.power]).toEqual([4, 3]);
    const bear = permanent("Grizzly Bears");
    expect(guardians.power).toBe(3);
    permanent("Mons's Goblin Raiders", opponent);
    expect([guardians.power, second.power]).toEqual([4, 4]);
    moveTestCard(bear, player.graveyard);
    expect(guardians.power).toBe(5);
    moveTestCard(voice, player.graveyard);
    expect(guardians.power).toBe(4);
});

test("Cleanse and Acid Rain destroy only creatures and lands of the specified kind", () => {
    const black = permanent("Walking Dead", opponent);
    const white = permanent("Keepers of the Faith");
    const forest = permanent("Forest", opponent);
    const island = permanent("Island", opponent);
    cast("Cleanse");
    resolve();
    expect(black.zone).toBeUndefined();
    expect(white.zone).toBe(player.battlefield);
    cast("Acid Rain");
    resolve();
    expect(forest.zone).toBeUndefined();
    expect(island.zone).toBe(opponent.battlefield);
});

test("Clergy of the Holy Nimbus regenerates unless an opponent shuts it off this turn", () => {
    const clergy = permanent("Clergy of the Holy Nimbus");
    expect(playerActionManager.getCardActions(clergy, player)).toHaveLength(0);
    event(new GameEvent_DestroyPermanent(clergy));
    expect(clergy.tapped).toBe(true);
    expect(clergy.zone).toBe(player.battlefield);

    event(new GameEvent_Advance());
    activate(clergy, undefined, opponent);
    resolve();
    event(new GameEvent_DestroyPermanent(clergy));
    expect(names(player.graveyard)).toEqual(["Clergy of the Holy Nimbus"]);
});

test("Divine Intervention removes its entry counters, then separately triggers a draw", () => {
    const intervention = permanent("Divine Intervention");
    expect(intervention.counters.get(CounterKind.Intervention)).toBe(2);
    upkeep();
    resolve();
    expect(intervention.counters.get(CounterKind.Intervention)).toBe(1);
    upkeep();
    resolve();
    expect(game.isOver).toBe(false);
    expect(intervention.counters.has(CounterKind.Intervention)).toBe(false);
    expect(game.stack.objects).toHaveLength(1);
    resolve();
    expect(game.drawn).toBe(true);
    expect(game.winner).toBeUndefined();
    expect(game.remainingPlayers).toEqual([player, opponent]);
    expect(gameEventManager.records.thisTurn(GameRecordType.GameDrawn)).toHaveLength(1);
});

test("Divine Offering uses mana value even if the target's destruction is prevented", () => {
    const disk = permanent("Nevinyrral's Disk", opponent);
    const stop = gameEventManager.onCheck(check => check.removeWhere(action =>
        action instanceof GameEvent_DestroyPermanent && action.permanent === disk));
    cast("Divine Offering", [disk]);
    resolve();
    stop();
    expect(disk.zone).toBe(opponent.battlefield);
    expect(player.life).toBe(24);
});

test("Divine Transformation and Shield Wall update only appropriate recipients", () => {
    const first = permanent("Grizzly Bears");
    const second = permanent("Grizzly Bears", opponent);
    aura("Divine Transformation", second);
    cast("Shield Wall");
    resolve();
    expect([first.power, first.toughness, second.power, second.toughness]).toEqual([2, 4, 5, 5]);
    cleanup();
    expect(first.toughness).toBe(2);
});

test("Elder Land Wurm permanently loses defender after blocking", () => {
    const wurm = permanent("Elder Land Wurm");
    const attacker = permanent("Grizzly Bears", opponent);
    expect(wurm.hasKeyword(Keyword.Defender)).toBe(true);
    declareBlock(attacker, wurm);
    resolve();
    expect(wurm.hasKeyword(Keyword.Defender)).toBe(false);
    expect(wurm.hasKeyword(Keyword.Trample)).toBe(true);
});

test("Enchanted Being, Gaseous Form and Wall of Vapor prevent the proper damage", () => {
    const being = permanent("Enchanted Being");
    const vapor = permanent("Wall of Vapor");
    const bear = permanent("Grizzly Bears", opponent);
    const goblin = permanent("Mons's Goblin Raiders", opponent);
    const transformation = aura("Divine Transformation", bear);
    damage(bear, being, 1, DamageKind.Combat);
    damage(bear, being, 1);
    expect(being.damageTaken).toBe(1);
    moveTestCard(transformation, player.graveyard);
    aura("Gaseous Form", bear);
    damage(bear, player, 2, DamageKind.Combat);
    damage(goblin, bear, 1, DamageKind.Combat);
    expect(player.life).toBe(20);
    expect(bear.damageTaken).toBe(0);
    declareBlock(goblin, vapor);
    damage(goblin, vapor, 4);
    expect(vapor.damageTaken).toBe(0);
});

test("Fortified Area buffs only your Walls and Great Defender uses the recipient's mana value", () => {
    const wall = permanent("Wall of Vapor");
    const other = permanent("Wall of Light", opponent);
    permanent("Fortified Area");
    expect(wall.power).toBe(1);
    expect(wall.hasKeyword(Keyword.Banding)).toBe(true);
    expect(other.hasKeyword(Keyword.Banding)).toBe(false);
    const toughness = wall.toughness;
    cast("Great Defender", [wall]);
    resolve();
    expect(wall.toughness).toBe(toughness + 4);
});

test.each([
    ["Great Wall", "Righteous Avengers", "Plains"],
    ["Undertow", "Devouring Deep", "Island"],
    ["Undertow", "Segovian Leviathan", "Island"],
])("%s lets blockers ignore only the matching landwalk", (override, walker, land) => {
    const attacker = permanent(walker);
    const blocker = permanent("Grizzly Bears", opponent);
    permanent(land, opponent);
    const check = () => gameEventManager.checkEvent(new GameEvent_DeclareBlocker(blocker, attacker));
    expect(check()).toBe(false);
    const rules = permanent(override);
    expect(check()).toBe(true);
    moveTestCard(rules, player.graveyard);
    expect(check()).toBe(false);
});

test.each([
    ["Heaven's Gate", "W"],
    ["Sea Kings' Blessing", "U"],
])("%s requires at least one target and sets every chosen creature's colour this turn", (name, colour) => {
    const first = permanent("Grizzly Bears");
    const second = permanent("Walking Dead", opponent);
    const spell = hand(name);
    expect(game.stack.spellCast(player, spell, [])).toBe(false);
    expect(game.stack.spellCast(player, spell, [first, second])).toBe(true);
    resolve();
    expect([...first.colours]).toEqual([colour]);
    expect([...second.colours]).toEqual([colour]);
    cleanup();
    expect([...first.colours]).toEqual(["G"]);
    expect([...second.colours]).toEqual(["B"]);
});

test("Holy Day and Indestructible Aura apply their own turn-long prevention boundaries", () => {
    const attacker = permanent("Grizzly Bears", opponent);
    const bear = permanent("Grizzly Bears");
    cast("Holy Day");
    resolve();
    damage(attacker, player, 2, DamageKind.Combat);
    damage(attacker, player, 1);
    expect(player.life).toBe(19);
    cast("Indestructible Aura", [bear]);
    resolve();
    damage(attacker, bear, 5);
    expect(bear.damageTaken).toBe(0);
    cleanup();
    damage(attacker, player, 1, DamageKind.Combat);
    expect(player.life).toBe(18);
});

test("Kismet makes only opposing artifacts, creatures and lands enter tapped without tapping them", () => {
    permanent("Kismet");
    const before = gameEventManager.records.thisTurn(GameRecordType.BecomesTapped).length;
    expect(permanent("Mountain", opponent).tapped).toBe(true);
    expect(permanent("Grizzly Bears", opponent).tapped).toBe(true);
    expect(permanent("Sol Ring", opponent).tapped).toBe(true);
    expect(permanent("Angelic Voices", opponent).tapped).toBe(false);
    expect(permanent("Forest").tapped).toBe(false);
    expect(gameEventManager.records.thisTurn(GameRecordType.BecomesTapped)).toHaveLength(before);
});

test("Land Tax rechecks the land count and searches for up to three basics", () => {
    permanent("Land Tax");
    upkeep();
    expect(game.stack.objects).toHaveLength(0);
    const oppLand = permanent("Island", opponent);
    upkeep();
    const ownLand = permanent("Plains");
    resolve();
    expect(game.pendingOptionalChoice).toBeNull();
    moveTestCard(ownLand, player.graveyard);
    const nonbasic = library("Mishra's Factory");
    upkeep();
    resolve();
    game.pendingOptionalChoice.submit(player, OptionalDecision.Accept);
    const choice = game.pendingResolutionChoice;
    expect(choice.count).toBe(3);
    expect(choice.minCount).toBe(0);
    expect(choice.options).not.toContain(nonbasic);
    const picked = choice.options.slice(0, 2);
    choice.submit(player, picked);
    chooseEarliestTimestamps(player, picked[0]);
    expect(names(player.hand)).toEqual(["Forest", "Forest"]);
    expect(oppLand.zone).toBe(opponent.battlefield);
});

test("Lifeblood triggers from another player's Mountain regardless of why it tapped", () => {
    permanent("Lifeblood");
    const own = permanent("Mountain");
    const enemy = permanent("Mountain", opponent);
    event(new GameEvent_TapCard(own));
    expect(game.stack.objects).toHaveLength(0);
    event(new GameEvent_TapCard(enemy));
    resolve();
    expect(player.life).toBe(21);
});

test("Osai Vultures puts one counter on itself whether one or several creatures die that turn", () => {
    const vultures = permanent("Osai Vultures");
    for (let i = 0; i < 2; i++) event(new GameEvent_DestroyPermanent(permanent("Grizzly Bears")));
    event(new GameEvent_StepStart(player, StepIndex.End));
    resolve();
    expect(vultures.counters.get(CounterKind.Carrion)).toBe(1);
    event(new GameEvent_ChangeCounters(vultures, CounterKind.Carrion, CounterOperation.Put, 1));
    activate(vultures);
    resolve();
    expect([vultures.power, vultures.toughness]).toEqual([2, 2]);
    expect(vultures.counters.has(CounterKind.Carrion)).toBe(false);
});

test("Presence of the Master counters enchantments from any player", () => {
    permanent("Presence of the Master");
    const spell = cast("Angelic Voices", [], { caster: opponent });
    expect(game.stack.objects).toHaveLength(2);
    resolve();
    expect(spell.zone).toBeUndefined();
    expect(names(opponent.graveyard)).toEqual(["Angelic Voices"]);
});

test("Rapid Fire grants first strike and rampage only when the recipient lacks rampage", () => {
    const existing = permanent("Frost Giant");
    const bear = permanent("Grizzly Bears");
    for (const creature of [existing, bear]) {
        cast("Rapid Fire", [creature]);
        resolve();
        expect(creature.hasKeyword(Keyword.FirstStrike)).toBe(true);
        expect(creature.abilities.filter(ability => ability.def.keyword === Keyword.Rampage)).toHaveLength(1);
    }
    cleanup();
    expect(existing.hasKeyword(Keyword.Rampage)).toBe(true);
    expect(bear.hasKeyword(Keyword.Rampage)).toBe(false);
});

test("Seeker permits white creatures or artifact creatures to block", () => {
    const bear = permanent("Grizzly Bears");
    aura("Seeker", bear);
    const white = permanent("Keepers of the Faith", opponent);
    const artifact = permanent("Juggernaut", opponent);
    const green = permanent("Grizzly Bears", opponent);
    const allowed = (card: Permanent) => gameEventManager.checkEvent(new GameEvent_DeclareBlocker(card, bear));
    expect([allowed(white), allowed(artifact), allowed(green)]).toEqual([true, true, false]);
});

test("Spirit Link and Backfire trigger from a creature the Aura controller does not control", () => {
    const bear = permanent("Grizzly Bears", opponent);
    aura("Spirit Link", bear);
    damage(bear, player, 2);
    resolve();
    expect(player.life).toBe(20);
    const backfire = aura("Backfire", bear);
    expect(backfire.attachedTo).toBe(bear);
    damage(bear, player, 2);
    expect(game.pendingOptionChoice?.sourceName).toBe("Triggered abilities");
    game.pendingOptionChoice.submit(player, 0);
    resolve();
    resolve();
    expect(player.life).toBe(20);
    expect(opponent.life).toBe(18);
});

test("Spiritual Sanctuary checks whose upkeep it is and who controls a Plains", () => {
    permanent("Spiritual Sanctuary");
    permanent("Plains", opponent);
    upkeep(player);
    expect(game.stack.objects).toHaveLength(0);
    upkeep(opponent);
    resolve();
    expect([player.life, opponent.life]).toEqual([20, 21]);
});

test("Visions looks privately at up to five cards and lets the caster decline shuffling", () => {
    const top = library("Island", opponent);
    const original = [...opponent.library.objects];
    cast("Visions", [opponent]);
    resolve();
    const choice = game.pendingResolutionChoice;
    expect(choice.player).toBe(player);
    expect(choice.options).toHaveLength(5);
    expect(choice.options[0]).toBe(top);
    choice.submit(player, []);
    game.pendingOptionalChoice.submit(player, OptionalDecision.Decline);
    expect(opponent.library.objects).toEqual(original);
});

test("Anti-Magic Aura allows targeted abilities but excludes spells and other Auras", () => {
    const bear = permanent("Grizzly Bears");
    aura("Divine Transformation", bear);
    aura("Anti-Magic Aura", bear);
    expect(names(player.graveyard)).toContain("Divine Transformation");
    const unsummon = hand("Boomerang", opponent);
    expect(game.stack.spellCast(opponent, unsummon, [bear])).toBe(false);
    expect(game.stack.spellCast(opponent, unsummon, [player.battlefield.objects.find(card => card.name === "Anti-Magic Aura")])).toBe(true);
    resolve();
    expect(names(player.hand)).toContain("Anti-Magic Aura");
});

test("Brine Hag permanently sets base stats of the creatures that dealt damage to it", () => {
    const hag = permanent("Brine Hag");
    const attacker = permanent("Grizzly Bears", opponent);
    const spare = permanent("Grizzly Bears", opponent);
    damage(attacker, hag, 2);
    resolve();
    expect([attacker.power, attacker.toughness]).toEqual([0, 2]);
    expect(spare.power).toBe(2);
    cleanup();
    expect(attacker.power).toBe(0);
});

test("Dream Coat selects several colours without expiring at cleanup", () => {
    const bear = permanent("Grizzly Bears");
    const coat = aura("Dream Coat", bear);
    activate(coat);
    resolve();
    const choice = game.pendingOptionChoice;
    choice.submit(player, choice.options.indexOf("White, Blue"));
    expect([...bear.colours]).toEqual(["W", "U"]);
    expect(playerActionManager.getCardActions(coat, player)).toHaveLength(0);
    cleanup();
    expect([...bear.colours]).toEqual(["W", "U"]);
});

test("Enchantment Alteration moves an Aura to a chosen different permanent of the same type", () => {
    const bear = permanent("Grizzly Bears");
    const other = permanent("Grizzly Bears", opponent);
    const growth = aura("Divine Transformation", bear);
    cast("Enchantment Alteration", [growth]);
    resolve();
    const choice = game.pendingResolutionChoice;
    expect(choice.options).toEqual([other]);
    choice.submit(player, [other]);
    expect(growth.attachedTo).toBe(other);
    expect([bear.power, other.power]).toEqual([2, 5]);
});

test("Energy Tap taps a creature you control and adds its mana value as colorless mana", () => {
    const creature = permanent("Air Elemental");
    cast("Energy Tap", [creature]);
    resolve();
    expect(creature.tapped).toBe(true);
    expect(player.manaPool[ManaColour.Colourless]).toBe(5);
});

test.each([
    ["Flash Counter", "Lightning Bolt", ["opponent"]],
    ["Remove Soul", "Grizzly Bears", []],
])("%s counters the specified type of spell", (name, targetName, targetValues) => {
    const targets = targetValues.map(() => opponent);
    const target = cast(targetName, targets, { caster: opponent });
    cast(name, [target]);
    resolve();
    expect(target.zone).toBeUndefined();
    expect(names(opponent.graveyard)).toEqual([targetName]);
});

test("Force Spike lets the targeted spell's controller pay", () => {
    const bear = cast("Grizzly Bears", [], { caster: opponent });
    cast("Force Spike", [bear]);
    resolve();
    expect(game.pendingManaPaymentChoice.player).toBe(opponent);
    game.pendingManaPaymentChoice.submit(opponent, ManaPaymentDecision.Pay);
    resolve();
    expect(names(opponent.battlefield)).toEqual(["Grizzly Bears"]);
});

test("Mana Drain adds colorless mana only when its delayed trigger resolves", () => {
    const target = cast("Air Elemental", [], { caster: opponent });
    cast("Mana Drain", [target]);
    resolve();
    expect(target.zone).toBeUndefined();
    expect(player.manaPool[ManaColour.Colourless]).toBe(0);
    event(new GameEvent_StepStart(opponent, StepIndex.SecondMain));
    expect(game.stack.objects).toHaveLength(0);
    event(new GameEvent_StepStart(player, StepIndex.SecondMain));
    resolve();
    expect(player.manaPool[ManaColour.Colourless]).toBe(5);
});

test("Part Water grants islandwalk to exactly the announced number of creatures until cleanup", () => {
    const first = permanent("Grizzly Bears");
    const second = permanent("Grizzly Bears");
    const blocker = permanent("Grizzly Bears", opponent);
    permanent("Island", opponent);
    cast("Part Water", [first, second], { x: 2 });
    resolve();
    const canBlock = () => gameEventManager.checkEvent(new GameEvent_DeclareBlocker(blocker, first));
    expect(canBlock()).toBe(false);
    cleanup();
    expect(canBlock()).toBe(true);
});

test("Recall discards before choosing what to return and exiles itself", () => {
    const older = graveyard("Grizzly Bears");
    const discarded = hand("Plains");
    cast("Recall", [], { x: 1 });
    resolve();
    game.pendingResolutionChoice.submit(player, [discarded]);
    expect(game.pendingResolutionChoice.options.map(card => card.name)).toEqual(["Grizzly Bears", "Plains"]);
    game.pendingResolutionChoice.submit(player, [older]);
    expect(names(player.hand)).toEqual(["Grizzly Bears"]);
    expect(names(game.exile)).toEqual(["Recall"]);
});

test("Relic Bind chooses its mode and target before being put on the stack", () => {
    const artifact = permanent("Sol Ring", opponent);
    aura("Relic Bind", artifact);
    event(new GameEvent_TapCard(artifact));
    expect(game.pendingModeChoice?.options).toHaveLength(2);
    game.pendingModeChoice.submit(player, 1);
    expect(game.pendingTargeter?.player).toBe(player);
    game.pendingTargeter.onTargeted([opponent]);
    resolve();
    expect(opponent.life).toBe(21);
});

test("Spectral Cloak grants shroud exactly while its host is untapped", () => {
    const bear = permanent("Grizzly Bears");
    aura("Spectral Cloak", bear);
    expect(bear.hasKeyword(Keyword.Shroud)).toBe(true);
    event(new GameEvent_TapCard(bear));
    expect(bear.hasKeyword(Keyword.Shroud)).toBe(false);
    cast("Boomerang", [bear], { caster: opponent });
    resolve();
    expect(names(player.hand)).toEqual(["Grizzly Bears"]);
});

test("Venarian Gold gives its host the chosen number of sleep counters", () => {
    const bear = permanent("Grizzly Bears", opponent);
    cast("Venarian Gold", [bear], { x: 3 });
    resolve();
    expect(game.stack.objects).toHaveLength(1);
    resolve();
    expect(bear.tapped).toBe(true);
    expect(bear.counters.get(CounterKind.Sleep)).toBe(3);
    upkeep(opponent);
    resolve();
    expect(bear.counters.get(CounterKind.Sleep)).toBe(2);
    event(new GameEvent_UntapCard(bear));
    expect(bear.tapped).toBe(false);
});

test("Teleport only casts in declare attackers and prevents any block that turn", () => {
    const bear = permanent("Grizzly Bears");
    const blocker = permanent("Grizzly Bears", opponent);
    const teleport = hand("Teleport");
    expect(teleport.canPlay()).toBe(false);
    game.currentStepIndex = StepIndex.DeclareAttackers;
    expect(teleport.canPlay()).toBe(true);
    expect(game.stack.spellCast(player, teleport, [bear])).toBe(true);
    resolve();
    expect(gameEventManager.checkEvent(new GameEvent_DeclareBlocker(blocker, bear))).toBe(false);
});

test("D'Avenant Archer targets only an attacker or blocker", () => {
    const archer = permanent("D'Avenant Archer");
    const attacker = permanent("Grizzly Bears", opponent);
    const blocker = permanent("Wall of Light");
    const bystander = permanent("Grizzly Bears");
    nextOwnMain();
    declareBlock(attacker, blocker);
    expect(archer.abilities[0].targeter.canTarget(bystander)).toBe(false);
    expect(archer.abilities[0].targeter.canTarget(blocker)).toBe(true);
    activate(archer, attacker);
    resolve();
    expect(attacker.damageTaken).toBe(1);
});

test.each(["Sinkhole", "Armageddon"])("Equinox counters direct land destruction from %s", spellName => {
    const host = permanent("Plains");
    const threatened = permanent("Island");
    aura("Equinox", host, opponent);
    const spell = cast(spellName, spellName === "Sinkhole" ? [threatened] : [], { caster: opponent });
    activate(host, spell);
    resolve();
    expect(spell.zone).toBeUndefined();
    expect(host.tapped).toBe(true);
    expect(threatened.zone).toBe(player.battlefield);
});

test("Equinox can target any spell but ignores damage and protects the land without consuming a regeneration shield", () => {
    const host = permanent("Plains");
    const land = permanent("Forest");
    const animator = permanent("Living Lands");
    expect(animator.zone).toBe(player.battlefield);
    expect(land.power).toBe(1);
    aura("Equinox", host);
    const lightning = cast("Lightning Bolt", [land], { caster: opponent });
    activate(host, lightning);
    resolve();
    expect(lightning.zone).toBe(game.stack);
    cast("Death Ward", [land]);
    resolve();
    const sinkhole = cast("Sinkhole", [land], { caster: opponent });
    event(new GameEvent_UntapCard(host));
    activate(host, sinkhole);
    resolve();
    expect(sinkhole.zone).toBe(game.stack);
    resolve();
    expect(land.zone).toBe(player.battlefield);
    expect(land.tapped).toBe(true);
});

test("Glyph of Life turns damage dealt by an attacking creature to the targeted Wall into life", () => {
    const wall = permanent("Wall of Wonder");
    const attacker = permanent("Grizzly Bears", opponent);
    const other = permanent("Grizzly Bears", opponent);
    declareBlock(attacker, wall);
    cast("Glyph of Life", [wall]);
    resolve();
    damage(other, wall, 1);
    expect(game.stack.objects).toHaveLength(0);
    damage(attacker, wall, 2, DamageKind.Combat);
    resolve();
    expect(player.life).toBe(22);
});

test("Greater Realm of Preservation offers black and red damage sources and only prevents the first hit", () => {
    const realm = permanent("Greater Realm of Preservation");
    const red = permanent("Mons's Goblin Raiders", opponent);
    const black = permanent("Walking Dead", opponent);
    const green = permanent("Grizzly Bears", opponent);
    activate(realm);
    resolve();
    const choice = game.pendingResolutionChoice;
    expect(choice.options).toContain(red);
    expect(choice.options).toContain(black);
    expect(choice.options).not.toContain(green);
    choice.submit(player, [black]);
    damage(black, player, 3);
    damage(black, player, 1);
    expect(player.life).toBe(19);
});

test("Infinite Authority destroys the other creature at end of combat and marks its host at the end step", () => {
    const bear = permanent("Grizzly Bears");
    const other = permanent("Grizzly Bears", opponent);
    aura("Infinite Authority", bear);
    declareBlock(other, bear);
    resolve();
    expect(other.zone).toBe(opponent.battlefield);
    event(new GameEvent_StepStart(player, StepIndex.EndOfCombat));
    resolve();
    expect(other.zone).toBeUndefined();
    expect(bear.counters.has(CounterKind.PlusOnePlusOne)).toBe(false);
    event(new GameEvent_StepStart(player, StepIndex.End));
    resolve();
    expect(bear.counters.get(CounterKind.PlusOnePlusOne)).toBe(1);
});

test("Petra Sphinx lets the target name a card before revealing and moving the top card", () => {
    const sphinx = permanent("Petra Sphinx");
    const correct = library("Forest", opponent);
    nextOwnMain();
    activate(sphinx, opponent);
    resolve();
    let choice = game.pendingOptionChoice;
    expect(choice.player).toBe(opponent);
    choice.submit(opponent, choice.options.indexOf(correct.name));
    expect(names(opponent.hand)).toEqual(["Forest"]);

    const wrong = library("Island", opponent);
    event(new GameEvent_UntapCard(sphinx));
    activate(sphinx, opponent);
    resolve();
    choice = game.pendingOptionChoice;
    choice.submit(opponent, choice.options.indexOf("Mountain"));
    expect(wrong.zone).toBeUndefined();
    expect(names(opponent.graveyard)).toEqual(["Island"]);
});

test("Remove Enchantments returns owned enchantments and destroys other eligible Auras", () => {
    const own = permanent("Grizzly Bears");
    const enemy = permanent("Grizzly Bears", opponent);
    const nonattacker = permanent("Azure Drake", opponent);
    const shrine = permanent("Lifeblood");
    const owned = aura("Gaseous Form", enemy);
    const attached = aura("Spirit Link", own, opponent);
    const untouched = aura("Divine Transformation", nonattacker, opponent);
    declareBlock(enemy, own);
    cast("Remove Enchantments");
    resolve();
    chooseEarliestTimestamps(player, shrine);
    expect(names(player.hand).sort()).toEqual(["Gaseous Form", "Lifeblood"]);
    expect(owned.zone).toBeUndefined();
    expect(attached.zone).toBeUndefined();
    expect(names(opponent.graveyard)).toEqual(["Spirit Link"]);
    expect(untouched.attachedTo).toBe(nonattacker);
});

test("Wall of Caltrops gains banding only if another Wall and no non-Wall blocks its attacker", () => {
    const caltrops = permanent("Wall of Caltrops");
    const wall = permanent("Wall of Light");
    const other = permanent("Grizzly Bears");
    const attacker = permanent("Grizzly Bears", opponent);
    declareBlock(attacker, caltrops);
    expect(game.stack.objects).toHaveLength(0);
    CombatManager.reset();
    CombatManager.attackingCreatures.set(attacker, player);
    CombatManager.blockingCreatures.set(caltrops, new Set([attacker]));
    CombatManager.blockingCreatures.set(wall, new Set([attacker]));
    CombatManager.blockingCreatures.set(other, new Set([attacker]));
    CombatManager.confirmBlocks();
    game.checkState();
    expect(game.stack.objects).toHaveLength(0);
    CombatManager.reset();
    CombatManager.attackingCreatures.set(attacker, player);
    CombatManager.blockingCreatures.set(caltrops, new Set([attacker]));
    CombatManager.blockingCreatures.set(wall, new Set([attacker]));
    CombatManager.confirmBlocks();
    game.checkState();
    resolve();
    expect(caltrops.hasKeyword(Keyword.Banding)).toBe(true);
    cleanup();
    expect(caltrops.hasKeyword(Keyword.Banding)).toBe(false);
});

test("Elder Spawn accepts an Island, then sacrifices itself and deals damage without one", () => {
    const spawn = permanent("Elder Spawn");
    const island = permanent("Island");
    upkeep();
    resolve();
    game.pendingOptionalChoice.submit(player, OptionalDecision.Accept);
    game.pendingResolutionChoice.submit(player, [island]);
    expect(spawn.zone).toBe(player.battlefield);
    expect(island.zone).toBeUndefined();
    upkeep();
    resolve();
    expect(spawn.zone).toBeUndefined();
    expect(player.life).toBe(14);
});

test("Field of Dreams reveals only each library's current top card", () => {
    const before = library("Island");
    const enemy = library("Swamp", opponent);
    const field = permanent("Field of Dreams");
    expect(isPubliclyRevealed(before)).toBe(true);
    expect(isPubliclyRevealed(enemy)).toBe(true);
    const top = library("Mountain");
    expect(isPubliclyRevealed(top)).toBe(true);
    expect(isPubliclyRevealed(before)).toBe(false);
    moveTestCard(field, player.graveyard);
    expect(isPubliclyRevealed(top)).toBe(false);
});

test("Flash Flood supports either chosen mode", () => {
    const red = permanent("Mons's Goblin Raiders", opponent);
    const land = permanent("Mountain", opponent);
    cast("Flash Flood", [red], { mode: 0 });
    resolve();
    expect(red.zone).toBeUndefined();
    cast("Flash Flood", [land], { mode: 1 });
    resolve();
    expect(names(opponent.hand)).toEqual(["Mountain"]);
});

test("Glyph of Delusion targets a Wall and a creature it blocked this turn", () => {
    const wall = permanent("Wall of Vapor");
    const target = permanent("Air Elemental", opponent);
    const bystander = permanent("Grizzly Bears", opponent);
    declareBlock(target, wall);
    const glyph = hand("Glyph of Delusion");
    expect(game.stack.spellCast(player, glyph, [wall, bystander])).toBe(false);
    expect(game.stack.spellCast(player, glyph, [wall, target])).toBe(true);
    resolve();
    expect(target.counters.get(CounterKind.Glyph)).toBe(4);
    upkeep(opponent);
    resolve();
    expect(target.counters.get(CounterKind.Glyph)).toBe(3);
});

test("In the Eye of Chaos taxes an instant according to its mana value", () => {
    permanent("In the Eye of Chaos");
    const spell = cast("Indestructible Aura", [permanent("Grizzly Bears")]);
    resolve();
    const payment = game.pendingManaPaymentChoice;
    expect(payment.cost).toBe("{1}");
    payment.submit(player, ManaPaymentDecision.Decline);
    expect(spell.zone).toBeUndefined();
});

test("Invoke Prejudice taxes a creature spell that shares no colour with its controller's creatures", () => {
    permanent("Azure Drake");
    permanent("Invoke Prejudice");
    const blue = cast("Azure Drake", [], { caster: opponent });
    expect(game.stack.objects).toEqual([blue]);
    resolve();
    const green = cast("Grizzly Bears", [], { caster: opponent });
    resolve();
    const payment = game.pendingManaPaymentChoice;
    expect(payment.player).toBe(opponent);
    expect(payment.cost).toBe("{2}");
    payment.submit(opponent, ManaPaymentDecision.Decline);
    expect(green.zone).toBeUndefined();
});

test("Juxtapose exchanges highest-mana-value creatures and then artifacts, allowing ties to be chosen", () => {
    const first = permanent("Azure Drake");
    const second = permanent("Wall of Wonder");
    const other = permanent("Air Elemental", opponent);
    const ring = permanent("Sol Ring");
    const disk = permanent("Nevinyrral's Disk", opponent);
    cast("Juxtapose", [opponent]);
    resolve();
    expect(game.pendingResolutionChoice.options).toEqual([first, second]);
    game.pendingResolutionChoice.submit(player, [second]);
    expect(second.controller).toBe(opponent);
    expect(other.controller).toBe(player);
    expect(first.controller).toBe(player);
    expect(ring.controller).toBe(opponent);
    expect(disk.controller).toBe(player);
});

test("Land Equilibrium applies to an opponent who already controls as many lands", () => {
    permanent("Plains");
    const original = permanent("Island", opponent);
    permanent("Land Equilibrium");
    const entrant = moveTestCard(hand("Swamp", opponent), opponent.battlefield);
    const choice = game.pendingResolutionChoice;
    expect(choice.player).toBe(opponent);
    expect(choice.options).toEqual([original, entrant]);
    choice.submit(opponent, [entrant]);
    expect(entrant.zone).toBeUndefined();
    expect(names(opponent.graveyard)).toEqual(["Swamp"]);
});

test("Psionic Entity deals damage to its target and to itself", () => {
    const entity = permanent("Psionic Entity");
    nextOwnMain();
    activate(entity, opponent);
    resolve();
    expect(opponent.life).toBe(18);
    expect(names(player.graveyard)).toEqual(["Psionic Entity"]);
});

test("Psychic Purge damages its target and punishes opposing discard effects", () => {
    const purge = hand("Psychic Purge");
    cast("Mind Twist", [player], { x: 1, caster: opponent });
    resolve();
    expect(purge.zone).toBeUndefined();
    resolve();
    expect(opponent.life).toBe(15);

    cast("Psychic Purge", [opponent]);
    resolve();
    expect(opponent.life).toBe(14);
});

test("Puppet Master returns the dead creature before offering to recover itself", () => {
    const bear = permanent("Grizzly Bears", opponent);
    aura("Puppet Master", bear);
    event(new GameEvent_DestroyPermanent(bear));
    resolve();
    expect(names(opponent.hand)).toEqual(["Grizzly Bears"]);
    expect(game.pendingManaPaymentChoice?.cost).toBe("{U}{U}{U}");
    game.pendingManaPaymentChoice.submit(player, ManaPaymentDecision.Pay);
    expect(names(player.hand)).toEqual(["Puppet Master"]);
});

test("Reset can cast only after an opponent's upkeep and untaps its controller's lands", () => {
    const own = permanent("Island");
    const enemy = permanent("Swamp", opponent);
    event(new GameEvent_TapCard(own));
    event(new GameEvent_TapCard(enemy));
    const reset = hand("Reset");
    expect(reset.canPlay()).toBe(false);
    game.currentTurnPlayerID = opponent.id;
    game.currentStepIndex = StepIndex.Upkeep;
    expect(reset.canPlay()).toBe(false);
    game.currentStepIndex = StepIndex.Draw;
    expect(reset.canPlay()).toBe(true);
    expect(game.stack.spellCast(player, reset)).toBe(true);
    resolve();
    expect(own.tapped).toBe(false);
    expect(enemy.tapped).toBe(true);
});

test("Reverberation redirects all of a chosen sorcery's damage to that spell's controller", () => {
    const source = cast("Chain Lightning", [player], { caster: opponent });
    cast("Reverberation", [source]);
    resolve();
    resolve();
    expect([player.life, opponent.life]).toEqual([20, 17]);
    game.pendingManaPaymentChoice?.submit(player, ManaPaymentDecision.Decline);
});

test("Silhouette only prevents damage instructed by a spell or ability targeting the selected creature", () => {
    const bear = permanent("Grizzly Bears");
    const source = permanent("Grizzly Bears", opponent);
    cast("Silhouette", [bear]);
    resolve();
    cast("Lightning Bolt", [bear], { caster: opponent });
    resolve();
    expect(bear.damageTaken).toBe(0);
    damage(source, bear, 1, DamageKind.Combat);
    expect(bear.damageTaken).toBe(1);
});

test("Telekinesis taps and prevents combat damage, then skips the next two untaps", () => {
    const bear = permanent("Grizzly Bears", opponent);
    cast("Telekinesis", [bear]);
    resolve();
    expect(bear.tapped).toBe(true);
    damage(bear, player, 2, DamageKind.Combat);
    expect(player.life).toBe(20);

    game.currentTurnPlayerID = opponent.id;
    game.currentStepIndex = StepIndex.Untap;
    event(new GameEvent_UntapForTurn(opponent));
    expect(bear.tapped).toBe(true);
    event(new GameEvent_UntapForTurn(opponent));
    expect(bear.tapped).toBe(true);
    event(new GameEvent_UntapForTurn(opponent));
    expect(bear.tapped).toBe(false);
});

test("Time Elemental bounces an unenchanted permanent and sacrifices itself after blocking", () => {
    const elemental = permanent("Time Elemental");
    const land = permanent("Forest", opponent);
    const enchanted = permanent("Grizzly Bears", opponent);
    aura("Divine Transformation", enchanted);
    nextOwnMain();
    expect(elemental.abilities[1].targeter.canTarget(enchanted)).toBe(false);
    activate(elemental, land);
    resolve();
    expect(names(opponent.hand)).toContain("Forest");

    declareBlock(enchanted, elemental);
    resolve();
    event(new GameEvent_StepStart(player, StepIndex.EndOfCombat));
    resolve();
    expect(names(player.graveyard)).toEqual(["Time Elemental"]);
    expect(player.life).toBe(15);
});

test("Wall of Wonder keeps defender and can attack only for the activation's duration", () => {
    const wall = permanent("Wall of Wonder");
    const canAttack = () => gameEventManager.checkEvent(new GameEvent_DeclareAttacker(wall, opponent));
    expect(canAttack()).toBe(false);
    activate(wall);
    resolve();
    expect([wall.power, wall.toughness]).toEqual([5, 1]);
    expect(wall.hasKeyword(Keyword.Defender)).toBe(true);
    expect(canAttack()).toBe(true);
    cleanup();
    expect(canAttack()).toBe(false);
});
