import type { ActionTarget } from "@engine/actions/PlayerActionManager";
import { CombatManager } from "@engine/CombatManager";
import { CounterKind,CounterOperation } from "@engine/Counters";
import { GameEvent_ActivateAbility,GameEvent_Advance,GameEvent_ChangeCardZone,GameEvent_ChangeCounters,GameEvent_DealDamage,GameEvent_DestroyPermanent,GameEvent_GoToStep,GameEvent_TapCard,GameEvent_UntapCard,ManaPaymentDecision } from "@engine/events";
import { DamageKind } from "@engine/events/GameEvent_DealDamage";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import type { Permanent } from "@engine/GameObject";
import { ManaColour } from "@engine/mana";
import type Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { addTestCard,chooseEarliestTimestamps,passPriorityRound,startMainPhase,stockLibrary } from "@engine/tests/testData";
import { CardSupertype,Keyword } from "~/defs";
import { cardData } from "~/index";

let player: Player;
let opponent: Player;
const def = (name: string) => cardData.find(card => card.name === name);
const permanent = (name: string, controller = player) => addTestCard(def(name), controller, controller.battlefield);
const inHand = (name: string, owner = player) => addTestCard(def(name), owner, owner.hand);
const event = <T extends Parameters<typeof gameEventManager.addEvent>[0]>(action: T) => {
    gameEventManager.addEvent(action);
    return action;
};
const activate = (source: Permanent, index: number, targets: ActionTarget[] = [], chosenX?: number) =>
    event(new GameEvent_ActivateAbility(player, source, source.abilities[index], targets, { chosenX }));

function start() {
    for (const seat of game.players) stockLibrary(seat, 4);
    startMainPhase({ startingSeat: 0, openingHandSize: 0 });
}

beforeEach(() => {
    Game.init();
    player = game.addPlayer([]);
    opponent = game.addPlayer([]);
    game.infiniteMana = true;
});

test("Dakkon Blackblade defines power and toughness from lands in hand and on the battlefield", () => {
    const dakkon = inHand("Dakkon Blackblade");
    permanent("Forest");
    permanent("Karakas");
    permanent("Mountain", opponent);
    expect(dakkon.getPowerToughness()).toEqual({ power: 2, toughness: 2 });
    const move = event(new GameEvent_ChangeCardZone(dakkon, player.battlefield));
    permanent("Swamp");
    expect(move.newObject.getPowerToughness()).toEqual({ power: 3, toughness: 3 });
});

test("Angus Mackenzie prevents combat damage to both sides while noncombat damage still applies", () => {
    const angus = permanent("Angus Mackenzie");
    const bear = permanent("Grizzly Bears", opponent);
    start();
    activate(angus, 0);
    passPriorityRound();
    event(new GameEvent_DealDamage(bear, player, 2, DamageKind.Combat));
    event(new GameEvent_DealDamage(angus, opponent, 2, DamageKind.Combat));
    event(new GameEvent_DealDamage(bear, player, 1));
    expect(player.life).toBe(19);
    expect(opponent.life).toBe(20);
});

test("Axelrod Gunnarson triggers for a creature it damaged earlier that turn", () => {
    start();
    const axelrod = permanent("Axelrod Gunnarson");
    const bear = permanent("Grizzly Bears", opponent);
    const other = permanent("Grizzly Bears");
    event(new GameEvent_DealDamage(axelrod, bear, 1));
    event(new GameEvent_DealDamage(other, bear, 1));
    expect(game.pendingTargeter).toBeTruthy();
    game.pendingTargeter.onTargeted([opponent]);
    passPriorityRound();
    expect(player.life).toBe(21);
    expect(opponent.life).toBe(19);
});

test("Nicol Bolas makes the damaged opponent discard their hand after noncombat damage", () => {
    start();
    const bolas = permanent("Nicol Bolas");
    inHand("Forest", opponent);
    inHand("Mountain", opponent);
    inHand("Plains");
    event(new GameEvent_DealDamage(bolas, opponent, 1));
    passPriorityRound();
    expect(opponent.hand.objects).toEqual([]);
    expect(opponent.graveyard.objects.map(card => card.name).sort()).toEqual(["Forest", "Mountain"]);
    expect(player.hand.objects.map(card => card.name)).toEqual(["Plains"]);
});

test("Rubinia's control ends when she untaps and when her activator loses control of her", () => {
    const rubinia = permanent("Rubinia Soulsinger");
    const bear = permanent("Grizzly Bears", opponent);
    start();
    activate(rubinia, 1, [bear]);
    passPriorityRound();
    expect(bear.controller).toBe(player);
    event(new GameEvent_UntapCard(rubinia));
    expect(bear.controller).toBe(opponent);

    activate(rubinia, 1, [bear]);
    passPriorityRound();
    expect(bear.controller).toBe(player);
    rubinia.controller = opponent;
    expect(rubinia.tapped).toBe(true);
    expect(bear.controller).toBe(opponent);
});

test("Rasputin limits dream counters, produces mana, and checks tapped status before untap", () => {
    start();
    const rasputin = permanent("Rasputin Dreamweaver");
    const total = () => rasputin.counters.get(CounterKind.Dream);
    expect(total()).toBe(7);
    activate(rasputin, 1);
    expect(player.manaPool[ManaColour.Colourless]).toBe(1);
    expect(total()).toBe(6);
    event(new GameEvent_ChangeCounters(rasputin, CounterKind.Dream, CounterOperation.Put, 4));
    expect(total()).toBe(7);

    activate(rasputin, 1);
    event(new GameEvent_TapCard(rasputin));
    game.addExtraTurn(player);
    event(new GameEvent_GoToStep(StepIndex.Upkeep));
    expect(rasputin.tapped).toBe(false);
    expect(game.stack.objects).toEqual([]);
    expect(total()).toBe(6);

    game.addExtraTurn(player);
    event(new GameEvent_GoToStep(StepIndex.Upkeep));
    passPriorityRound();
    expect(total()).toBe(7);
});

test("Rasputin applies its counter cap when a Coffin-style move supplies extra entry counters", () => {
    const rasputin = inHand("Rasputin Dreamweaver");
    const move = event(new GameEvent_ChangeCardZone(rasputin, player.battlefield, {
        entryCounters: new Map([[CounterKind.Dream, 4]]),
    }));
    expect(move.newObject.counters.get(CounterKind.Dream)).toBe(7);
});

test("Hazezon counts lands at the later upkeep and exiles Sand Warriors across controllers", () => {
    start();
    const hazezon = permanent("Hazezon Tamar");
    passPriorityRound();
    permanent("Forest");
    permanent("Plains");
    game.addExtraTurn(player);
    event(new GameEvent_GoToStep(StepIndex.Upkeep));
    passPriorityRound();

    expect(game.pendingResolutionChoice?.sourceName).toBe("Simultaneous timestamps");
    chooseEarliestTimestamps(player, game.pendingResolutionChoice.options[0]);

    const tokens = player.battlefield.objects.filter(card => card.name === "Sand Warrior");
    expect(tokens).toHaveLength(2);
    tokens[0].controller = opponent;
    event(new GameEvent_ChangeCardZone(hazezon, player.graveyard));
    passPriorityRound();
    chooseEarliestTimestamps(player, game.pendingResolutionChoice.options[0]);
    expect(tokens.every(card => card.retired)).toBe(true);
});

test("Stangg and its legendary token link their separate zone-change triggers", () => {
    start();
    const stangg = permanent("Stangg");
    passPriorityRound();
    const twin = player.battlefield.objects.find(card => card.name === "Stangg Twin");
    expect(twin.hasSupertype(CardSupertype.Legendary)).toBe(true);
    event(new GameEvent_ChangeCardZone(twin, player.graveyard));
    passPriorityRound();
    expect(stangg.retired).toBe(true);
    expect(player.graveyard.objects.map(card => card.name)).toEqual(["Stangg"]);
});

test("Livonya Silone has legendary landwalk and Jacques le Vert boosts green creatures you control", () => {
    const livonya = permanent("Livonya Silone");
    const jacques = permanent("Jacques le Vert");
    const karakas = permanent("Karakas", opponent);
    const blocker = permanent("Grizzly Bears", opponent);
    start();
    expect(livonya.toughness).toBe(def("Livonya Silone").toughness + 2);
    expect(blocker.toughness).toBe(2);
    CombatManager.attackingCreatures.set(livonya, opponent);
    expect(CombatManager.canBlockAttacker(blocker, livonya)).toBe(false);
    event(new GameEvent_ChangeCardZone(karakas, opponent.graveyard));
    expect(CombatManager.canBlockAttacker(blocker, livonya)).toBe(true);
    expect(jacques.toughness).toBe(def("Jacques le Vert").toughness + 2);
});

test("Gabriel Angelfire gains the chosen keyword for the correct duration", () => {
    start();
    const gabriel = permanent("Gabriel Angelfire");
    game.addExtraTurn(player);
    event(new GameEvent_GoToStep(StepIndex.Upkeep));
    passPriorityRound();
    const choice = game.pendingOptionChoice;
    choice.submit(player, choice.options.indexOf("Rampage 3"));
    expect(gabriel.abilities.some(ability => ability.def.keyword === Keyword.Rampage)).toBe(true);
    game.addExtraTurn(player);
    event(new GameEvent_GoToStep(StepIndex.Upkeep));
    expect(gabriel.abilities.some(ability => ability.def.keyword === Keyword.Rampage)).toBe(false);
});

test("Nebuchadnezzar reveals an X-card random sample and discards only the named cards", () => {
    const ruler = permanent("Nebuchadnezzar");
    start();
    inHand("Forest", opponent);
    inHand("Forest", opponent);
    inHand("Island", opponent);
    activate(ruler, 0, [opponent], 3);
    passPriorityRound();
    const choice = game.pendingOptionChoice;
    choice.submit(player, choice.options.indexOf("Forest"));
    expect(opponent.hand.objects.map(card => card.name)).toEqual(["Island"]);
    expect(opponent.graveyard.objects.map(card => card.name)).toEqual(["Forest", "Forest"]);
});

test("Rohgahh taps and transfers Kobolds from every controller when upkeep isn't paid", () => {
    start();
    const rogg = permanent("Rohgahh of Kher Keep");
    const ours = permanent("Kobolds of Kher Keep");
    const theirs = permanent("Kobolds of Kher Keep", opponent);
    expect(ours.getPowerToughness()).toEqual({ power: 2, toughness: 3 });
    game.infiniteMana = false;
    game.addExtraTurn(player);
    event(new GameEvent_GoToStep(StepIndex.Upkeep));
    passPriorityRound();
    expect([rogg, ours, theirs].every(card => card.tapped && card.controller === opponent)).toBe(true);
    expect(theirs.getPowerToughness()).toEqual({ power: 2, toughness: 3 });
});

test("Adun Oakenshield returns a creature card from your own graveyard", () => {
    const adun = permanent("Adun Oakenshield");
    const creature = addTestCard(def("Grizzly Bears"), player, player.graveyard);
    const other = addTestCard(def("Grizzly Bears"), opponent, opponent.graveyard);
    start();
    activate(adun, 0, [other]);
    expect(adun.tapped).toBe(false);
    activate(adun, 0, [creature]);
    passPriorityRound();
    expect(player.hand.objects.map(card => card.card)).toEqual([creature.card]);
});

test("Arcades Sabboth buffs untapped nonattacking creatures and can boost its own toughness", () => {
    start();
    const arcades = permanent("Arcades Sabboth");
    const bear = permanent("Grizzly Bears");
    expect(bear.toughness).toBe(4);
    event(new GameEvent_TapCard(bear));
    expect(bear.toughness).toBe(2);
    event(new GameEvent_UntapCard(bear));
    CombatManager.attackingCreatures.set(bear, opponent);
    CombatManager.confirmAttackers();
    event(new GameEvent_UntapCard(bear));
    expect(bear.toughness).toBe(2);
    activate(arcades, 3);
    passPriorityRound();
    expect(arcades.toughness).toBe(def("Arcades Sabboth").toughness + 3);
});

test("Ayesha Tanaka counters a nonmana artifact ability when its controller declines payment", () => {
    const ayesha = permanent("Ayesha Tanaka");
    const tome = permanent("Jayemdae Tome", opponent);
    start();
    event(new GameEvent_Advance());
    event(new GameEvent_ActivateAbility(opponent, tome, tome.abilities[0], []));
    const draw = game.stack.objects.at(-1);
    event(new GameEvent_Advance());
    activate(ayesha, 1, [draw]);
    passPriorityRound();
    expect(game.pendingManaPaymentChoice?.player.id).toBe(opponent.id);
    game.pendingManaPaymentChoice.submit(opponent, ManaPaymentDecision.Decline);
    expect(draw.retired).toBe(true);
    expect(opponent.hand.objects).toEqual([]);
});

test.each(["Bartel Runeaxe", "Tetsuo Umezawa"])("%s can't be targeted by an Aura spell", name => {
    start();
    const protectedCreature = permanent(name);
    const bear = permanent("Grizzly Bears");
    const aura = inHand("Unholy Strength");
    const targeter = aura.getSpellTargeter();
    expect(targeter.validateTargets([protectedCreature])).toBe(false);
    expect(targeter.validateTargets([bear])).toBe(true);
});

test("Boris Devilboon creates a black and red Minor Demon", () => {
    const boris = permanent("Boris Devilboon");
    start();
    activate(boris, 0);
    passPriorityRound();
    const token = player.battlefield.objects.find(card => card.name === "Minor Demon");
    expect(token.getPowerToughness()).toEqual({ power: 1, toughness: 1 });
    expect([...token.colours]).toEqual(["B", "R"]);
});

test.each(["Chromium", "Palladia-Mors", "Vaevictis Asmadi"])("%s is sacrificed when its upkeep is unpaid", name => {
    start();
    const dragon = permanent(name);
    game.addExtraTurn(player);
    event(new GameEvent_GoToStep(StepIndex.Upkeep));
    passPriorityRound();
    game.pendingManaPaymentChoice.submit(player, ManaPaymentDecision.Decline);
    expect(dragon.retired).toBe(true);
    expect(player.graveyard.objects.map(card => card.name)).toEqual([name]);
});

test("Halfdane uses a snapshot of the target's stats", () => {
    start();
    const halfdane = permanent("Halfdane");
    const bear = permanent("Grizzly Bears");
    bear.power = 4;
    game.addExtraTurn(player);
    event(new GameEvent_GoToStep(StepIndex.Upkeep));
    game.pendingTargeter.onTargeted([bear]);
    passPriorityRound();
    expect(halfdane.getPowerToughness()).toEqual({ power: 4, toughness: 2 });
    bear.power = 7;
    expect(halfdane.power).toBe(4);
});

test.each([
    ["Gosta Dirk", "Devouring Deep", "Island"],
    ["Lord Magnus", "Cat Warriors", "Forest"],
    ["Lord Magnus", "Righteous Avengers", "Plains"],
    ["Ur-Drago", "Lost Soul", "Swamp"],
])("%s lets creatures block %s despite the defending %s", (legend, attackerName, landName) => {
    const attacker = permanent(attackerName);
    const block = permanent("Grizzly Bears", opponent);
    permanent(landName, opponent);
    start();
    CombatManager.attackingCreatures.set(attacker, opponent);
    expect(CombatManager.canBlockAttacker(block, attacker)).toBe(false);
    permanent(legend, opponent);
    expect(CombatManager.canBlockAttacker(block, attacker)).toBe(true);
});

test("Gwendlyn Di Corci makes the target discard at random on her controller's turn", () => {
    const gwen = permanent("Gwendlyn Di Corci");
    start();
    const discard = inHand("Mountain", opponent);
    activate(gwen, 0, [opponent]);
    passPriorityRound();
    expect(opponent.graveyard.objects.map(card => card.card)).toEqual([discard.card]);
});

test("Johan can sit out combat and let other creatures attack without tapping", () => {
    const johan = permanent("Johan");
    const bear = permanent("Grizzly Bears");
    start();
    event(new GameEvent_GoToStep(StepIndex.BeginningOfCombat));
    passPriorityRound();
    game.pendingOptionChoice.submit(player, 1);
    expect(CombatManager.canAttack(johan, opponent)).toBe(false);
    expect(CombatManager.canAttack(bear, opponent)).toBe(true);
    CombatManager.attackingCreatures.set(bear, opponent);
    CombatManager.confirmAttackers();
    expect(bear.tapped).toBe(false);
});

test.each([["Lady Caleria", 3], ["Tor Wauki", 2]] as const)("%s can shoot an attacking creature", (name, damage) => {
    const archer = permanent(name);
    const bull = permanent("Durkwood Boars", opponent);
    start();
    activate(archer, 0, [bull]);
    expect(archer.tapped).toBe(false);
    CombatManager.attackingCreatures.set(bull, player);
    CombatManager.confirmAttackers();
    activate(archer, 0, [bull]);
    passPriorityRound();
    expect(bull.damageTaken).toBe(damage);
});

test("Kei Takahashi prevents the next two damage to its target", () => {
    const kei = permanent("Kei Takahashi");
    const bear = permanent("Durkwood Boars");
    start();
    activate(kei, 0, [bear]);
    passPriorityRound();
    event(new GameEvent_DealDamage(kei, bear, 3));
    expect(bear.damageTaken).toBe(1);
});

test("Lady Evangela prevents combat damage from the targeted creature only", () => {
    const evangela = permanent("Lady Evangela");
    const bear = permanent("Grizzly Bears", opponent);
    start();
    activate(evangela, 0, [bear]);
    passPriorityRound();
    event(new GameEvent_DealDamage(bear, player, 2, DamageKind.Combat));
    event(new GameEvent_DealDamage(bear, player, 2));
    expect(player.life).toBe(18);
});

test.each([
    ["Princess Lucrezia", ManaColour.U, 1], ["Riven Turnbull", ManaColour.B, 1], ["Sunastian Falconer", ManaColour.Colourless, 2],
] as const)("%s produces its mana without using the stack", (name, mana, amount) => {
    const source = permanent(name);
    start();
    activate(source, 0);
    expect(player.manaPool[mana]).toBe(amount);
    expect(game.stack.objects).toEqual([]);
});

test("Ragnar's shield regenerates the targeted creature instead of destroying it", () => {
    const ragnar = permanent("Ragnar");
    const bear = permanent("Grizzly Bears");
    start();
    activate(ragnar, 0, [bear]);
    passPriorityRound();
    event(new GameEvent_DestroyPermanent(bear));
    expect(bear.retired).toBe(false);
    expect(bear.tapped).toBe(true);
});

test("Ramses Overdark destroys an enchanted creature while Tetsuo Umezawa destroys a tapped creature", () => {
    const ramses = permanent("Ramses Overdark");
    const tetsuo = permanent("Tetsuo Umezawa");
    const enchanted = permanent("Grizzly Bears");
    const tapped = permanent("Grizzly Bears");
    event(new GameEvent_ChangeCardZone(inHand("Unholy Strength"), player.battlefield, { attachedTo: enchanted }));
    start();
    event(new GameEvent_TapCard(tapped));
    activate(ramses, 0, [tapped]);
    expect(ramses.tapped).toBe(false);
    activate(ramses, 0, [enchanted]);
    passPriorityRound();
    activate(tetsuo, 1, [tapped]);
    passPriorityRound();
    expect(enchanted.retired && tapped.retired).toBe(true);
});

test("Sol'kanar gains life when an opponent casts a black spell", () => {
    start();
    permanent("Sol'kanar the Swamp King");
    const dark = inHand("Dark Ritual", opponent);
    event(new GameEvent_Advance());
    expect(game.stack.spellCast(opponent, dark, [])).toBe(true);
    passPriorityRound();
    expect(player.life).toBe(21);
});

test("Pavel Maliki boosts himself and Tuknir Deathlock boosts a target", () => {
    const pavel = permanent("Pavel Maliki");
    const tuknir = permanent("Tuknir Deathlock");
    start();
    activate(pavel, 0);
    passPriorityRound();
    activate(tuknir, 1, [pavel]);
    passPriorityRound();
    expect(pavel.getPowerToughness()).toEqual({ power: def("Pavel Maliki").power + 3, toughness: def("Pavel Maliki").toughness + 2 });
});

test("Xira Arien can make another player draw a card", () => {
    const xira = permanent("Xira Arien");
    start();
    activate(xira, 1, [opponent]);
    passPriorityRound();
    expect(opponent.hand.objects).toHaveLength(1);
    expect(player.hand.objects).toEqual([]);
});
