import { AbilityPart_Landwalk } from "@engine/abilities/parts/AbilityPart_Landwalk";
import { PlayerActions } from "@engine/actions";
import type { ActionTarget } from "@engine/actions/PlayerActionManager";
import { CombatManager } from "@engine/CombatManager";
import { CounterKind,CounterOperation } from "@engine/Counters";
import { DamageKind,GameEvent_ActivateAbility,GameEvent_Advance,GameEvent_CastSpell,GameEvent_ChangeCounters,GameEvent_Cleanup,GameEvent_DealDamage,GameEvent_DestroyPermanent,GameEvent_DrawCard,GameEvent_GoToNextTurn,GameEvent_GoToStep,GameEvent_PhaseIn,GameEvent_PhaseOut,GameEvent_SacrificePermanent,GameEvent_StepStart,GameEvent_TapCard,GameEvent_UntapCard,GameEvent_UntapForTurn,ManaPaymentDecision,OptionalDecision } from "@engine/events";
import { GameEvent_AttachPermanent } from "@engine/events/GameEvent_AttachPermanent";
import { GameEvent_CreateToken } from "@engine/events/GameEvent_CreateToken";
import { GameRecordType } from "@engine/events/GameRecord";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { type Permanent,Spell } from "@engine/GameObject";
import { ManaColour } from "@engine/mana";
import type Player from "@engine/Player";
import { DecisionKind } from "@engine/PlayerDecision";
import { StepIndex } from "@engine/Step";
import { addTestCard,keepGraveyardOrder,moveTestCard,passPriorityRound,startMainPhase,stockLibrary } from "@engine/tests/testData";
import { BasicLandType,CardType,Keyword } from "~/defs";
import { cardData } from "~/index";

let player: Player;
let opponent: Player;
const definition = (name: string) => cardData.find(card => card.name === name);
const permanent = (name: string, owner = player) => addTestCard(definition(name), owner, owner.battlefield);
const event = gameEventManager.addEvent.bind(gameEventManager);
const cleanup = () => event(new GameEvent_Cleanup(player));
const destroy = (card: Permanent) => event(new GameEvent_DestroyPermanent(card));

beforeEach(() => {
    Game.init();
    player = game.addPlayer([]);
    opponent = game.addPlayer([]);
    game.infiniteMana = true;
});

function activate(source: Permanent, targets: ActionTarget[] = [], index = 0) {
    const ability = source.abilities.filter(ability => ability.activatable)[index];
    event(new GameEvent_ActivateAbility(source.controller, source, ability, targets));
    expect(game.stack.objects.at(-1)).toMatchObject({ source });
    passPriorityRound();
}

function cast(name: string, ...targets: ActionTarget[]) {
    const card = addTestCard(definition(name), player, player.hand);
    event(new GameEvent_CastSpell(player, card, targets));
    expect(game.stack.objects.at(-1)).toMatchObject({ name });
    passPriorityRound();
}

function attack(attackers: Permanent[], band: Permanent[] = []) {
    event(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const attacker of attackers)
        new PlayerActions.DeclareAttacker(attacker).perform(player, [opponent]);
    if (band.length) expect(CombatManager.setAttackingBands(player, [band])).toBe(true);
    event(new GameEvent_Advance(player));
}

function block(blocker: Permanent, attacker: Permanent) {
    passPriorityRound();
    new PlayerActions.DeclareBlocker(blocker).perform(opponent, [attacker]);
    event(new GameEvent_Advance(opponent));
    expect(CombatManager.isBlocking(blocker)).toBe(true);
}

function castOubliette(target: Permanent) {
    cast("Oubliette");
    expect(game.pendingTargeter?.player).toBe(player);
    game.pendingTargeter.onTargeted([target]);
    return player.battlefield.objects.find(permanent => permanent.name === "Oubliette");
}

test("Oubliette phases its target and Aura out until it leaves, then returns the same creature tapped", () => {
    startMainPhase();
    const bears = permanent("Grizzly Bears", opponent);
    cast("Unholy Strength", bears);
    const aura = player.battlefield.objects.find(permanent => permanent.name === "Unholy Strength");
    event(new GameEvent_ChangeCounters(bears, CounterKind.PlusOnePlusOne, CounterOperation.Put, 1));
    const oubliette = castOubliette(bears);
    expect(bears.phasedOut).toBe(false);
    passPriorityRound();
    expect(bears.phasedOut).toBe(true);
    expect(aura.phasedOut).toBe(true);
    expect(opponent.battlefield.objects).not.toContain(bears);
    expect(aura.attachedTo).toBe(bears);

    event(new GameEvent_UntapForTurn(opponent));
    expect(bears.phasedOut).toBe(true);
    const disenchant = addTestCard(definition("Disenchant"), player, player.hand);
    expect(disenchant.spellTargeter.canTarget(aura)).toBe(false);
    cast("Disenchant", oubliette);

    expect(bears.phasedOut).toBe(false);
    expect(aura.phasedOut).toBe(false);
    expect(opponent.battlefield.objects).toContain(bears);
    expect(aura.attachedTo).toBe(bears);
    expect(bears.counters.get(CounterKind.PlusOnePlusOne)).toBe(1);
    expect(bears.getPowerToughness()).toEqual({ power: 5, toughness: 4 });
    expect(bears.tapped).toBe(true);
    expect(aura.tapped).toBe(false);
    expect(gameEventManager.records.thisTurn(GameRecordType.BecomesTapped).map(record => record.permanent)).not.toContain(bears);
});

test("Oubliette does nothing if it leaves before its trigger resolves", () => {
    startMainPhase();
    const bears = permanent("Grizzly Bears", opponent);
    const raiders = permanent("Erg Raiders", opponent);
    const first = castOubliette(bears);
    destroy(first);
    moveTestCard(player.graveyard.objects.find(card => card.card === first.card), player.battlefield);
    game.pendingTargeter.onTargeted([raiders]);
    passPriorityRound();
    passPriorityRound();
    expect(bears.phasedOut).toBe(false);
    expect(bears.tapped).toBe(false);
    expect(gameEventManager.records.thisTurn(GameRecordType.PhasedOut).map(record => record.permanent)).toEqual([raiders]);
});

test("Oubliette ignores other entries and does not return its target from a later phase-out", () => {
    startMainPhase();
    const bears = permanent("Grizzly Bears", opponent);
    const oubliette = castOubliette(bears);
    passPriorityRound();
    event(new GameEvent_PhaseIn(bears));
    expect(bears.tapped).toBe(false);
    permanent("Erg Raiders");
    expect(game.pendingTargeter).toBeNull();
    expect(game.stack.objects).toHaveLength(0);

    event(new GameEvent_PhaseOut(bears));
    destroy(oubliette);
    expect(bears.phasedOut).toBe(true);
    expect(bears.tapped).toBe(false);
});

test("Cuombajj Witches chooses its opponent in multiplayer before paying the tap cost", () => {
    const third = game.addPlayer([]);
    const witches = permanent("Cuombajj Witches");
    for (const seat of game.players) stockLibrary(seat);
    startMainPhase({ openingHandSize: 0 });

    new PlayerActions.ActivateAbility(witches, witches.abilities[0]).perform(player);
    expect(game.pendingTargeter?.player).toBe(player);
    game.pendingTargeter.onTargeted([opponent]);
    const chooseOpponent = game.pendingOptionChoice;
    expect(chooseOpponent?.player).toBe(player);
    chooseOpponent.submit(player, game.opponentsOf(player).indexOf(third));
    expect(witches.tapped).toBe(false);
    expect(game.stack.objects).toHaveLength(0);
    expect(game.pendingTargeter?.player).toBe(third);
    const decision = game.currentDecision(third);
    if (decision?.kind !== DecisionKind.Targets) throw Error("Expected the selected opponent to choose a target");
    const target = [decision.options.findIndex(option => option.label === opponent.name)];
    expect(game.submitDecision(opponent, decision.id, target)).toBe(false);
    expect(game.submitDecision(third, decision.id, target)).toBe(true);

    expect(witches.tapped).toBe(true);
    expect(game.stack.objects.at(-1)).toMatchObject({ controller: player, targets: [opponent, opponent] });
    passPriorityRound();
    expect(opponent.life).toBe(18);
});

test("Cuombajj Witches deals damage to the surviving target after the other becomes illegal", () => {
    const witches = permanent("Cuombajj Witches");
    const creature = permanent("Grizzly Bears", opponent);
    startMainPhase();
    new PlayerActions.ActivateAbility(witches, witches.abilities[0]).perform(player);
    game.pendingTargeter.onTargeted([creature]);
    expect(game.pendingTargeter?.player).toBe(opponent);
    game.pendingTargeter.onTargeted([player]);
    moveTestCard(creature, opponent.graveyard);
    passPriorityRound();
    expect(player.life).toBe(19);
});

test("Erg Raiders deal damage only on their controller's end step if they did not attack", () => {
    const raiders = permanent("Erg Raiders");
    startMainPhase();
    event(new GameEvent_StepStart(opponent, StepIndex.End));
    expect(game.stack.objects).toHaveLength(0);
    event(new GameEvent_StepStart(player, StepIndex.End));
    expect(game.stack.objects).toMatchObject([{ source: raiders }]);
    moveTestCard(raiders, player.graveyard);
    passPriorityRound();
    expect(player.life).toBe(18);
});

test("Erg Raiders remember a declared attack after leaving combat", () => {
    const raiders = permanent("Erg Raiders");
    startMainPhase();
    attack([raiders]);
    CombatManager.removeFromCombat(raiders);
    event(new GameEvent_GoToStep(StepIndex.End));
    expect(game.stack.objects).toHaveLength(0);
    expect(player.life).toBe(20);
});

test.each(["enters", "changes controllers", "returns to the trigger's controller"])("Erg Raiders trigger without dealing damage if it %s that turn", how => {
    const raiders = how === "enters" ? undefined : permanent("Erg Raiders", how === "changes controllers" ? opponent : player);
    startMainPhase();
    if (!raiders) cast("Erg Raiders");
    if (how === "changes controllers") raiders.controller = player;
    event(new GameEvent_GoToStep(StepIndex.End));
    expect(game.stack.objects).toMatchObject([{ source: { name: "Erg Raiders" } }]);
    if (how === "returns to the trigger's controller") {
        raiders.controller = opponent;
        raiders.controller = player;
        raiders.controller = opponent;
    }
    passPriorityRound();
    expect(player.life).toBe(20);
});

test("Guardian Beast grants indestructible only to its controller's noncreature artifacts while untapped", () => {
    const guardian = permanent("Guardian Beast");
    const ring = permanent("Sol Ring");
    const lotus = permanent("Black Lotus");
    const scimitar = permanent("Dancing Scimitar");
    const otherRing = permanent("Sol Ring", opponent);
    startMainPhase();

    expect(ring.hasKeyword(Keyword.Indestructible)).toBe(true);
    ring.controller = opponent;
    expect(ring.controller).toBe(player);
    destroy(ring);
    destroy(scimitar);
    destroy(otherRing);
    event(new GameEvent_SacrificePermanent(player, lotus));
    expect(player.battlefield.objects).toEqual([guardian, ring]);
    expect(otherRing.retired).toBe(true);

    event(new GameEvent_TapCard(guardian));
    expect(ring.hasKeyword(Keyword.Indestructible)).toBe(false);
    destroy(ring);
    expect(ring.retired).toBe(true);
});

test("Guardian Beast blocks new Aura attachments without removing Auras already attached", () => {
    const guardian = permanent("Guardian Beast");
    const first = permanent("Sol Ring");
    const second = permanent("Sol Ring");
    startMainPhase();
    const warp = addTestCard(definition("Warp Artifact"), player, player.hand);
    expect(warp.spellTargeter.canTarget(first)).toBe(false);
    event(new GameEvent_TapCard(guardian));
    cast("Warp Artifact", first);
    const attached = player.battlefield.objects.find(permanent => permanent.name === "Warp Artifact");
    expect(attached.attachedTo).toBe(first);
    event(new GameEvent_UntapCard(guardian));
    event(new GameEvent_AttachPermanent(attached, second));
    expect(attached.hasLegalAttachment()).toBe(true);
    expect(attached.attachedTo).toBe(first);
});

test("Guardian Beast prevents a controller change from an Aura already attached to a protected artifact", () => {
    const guardian = permanent("Guardian Beast");
    const ring = permanent("Sol Ring");
    startMainPhase();
    event(new GameEvent_TapCard(guardian));
    cast("Steal Artifact", ring);
    const aura = player.battlefield.objects.find(permanent => permanent.name === "Steal Artifact");
    event(new GameEvent_UntapCard(guardian));

    aura.controller = opponent;
    expect(ring.controller).toBe(player);
    expect(aura.attachedTo).toBe(ring);
    event(new GameEvent_TapCard(guardian));
    expect(ring.controller).toBe(opponent);
    event(new GameEvent_UntapCard(guardian));
    expect(ring.controller).toBe(opponent);
});

test("Army of Allah, Piety and Sandstorm affect only the creatures in the specified combat role", () => {
    const attacker = permanent("Grizzly Bears");
    const blocker = permanent("Grizzly Bears", opponent);
    const bystander = permanent("Grizzly Bears");
    startMainPhase();
    attack([attacker]);
    block(blocker, attacker);
    cast("Army of Allah");
    cast("Piety");
    cast("Sandstorm");
    expect(attacker).toMatchObject({ power: 4, toughness: 2, damageTaken: 1 });
    expect(blocker).toMatchObject({ power: 2, toughness: 5, damageTaken: 0 });
    expect(bystander).toMatchObject({ power: 2, toughness: 2, damageTaken: 0 });
    cleanup();
    expect(attacker.power).toBe(2);
    expect(blocker.toughness).toBe(2);
});

test("Camel protects its attacking band from Deserts, while Desert Nomads always prevents Desert damage", () => {
    const camel = permanent("Camel");
    const bears = permanent("Grizzly Bears");
    const nomads = permanent("Desert Nomads");
    const desert = permanent("Desert", opponent);
    const defender = permanent("Grizzly Bears", opponent);
    startMainPhase();
    attack([camel, bears, nomads], [camel, bears]);
    expect(CombatManager.canBlockAttacker(defender, nomads)).toBe(false);
    for (const creature of [camel, bears, nomads]) {
        event(new GameEvent_DealDamage(desert, creature, 1));
        expect(creature.damageTaken).toBe(0);
    }
    event(new GameEvent_DealDamage(defender, bears, 1));
    expect(bears.damageTaken).toBe(1);
    moveTestCard(desert, opponent.graveyard);
    expect(CombatManager.canBlockAttacker(defender, nomads)).toBe(true);
});

test("Abu Ja'far remembers only its combat opponents when it dies and prevents their regeneration", () => {
    const abu = permanent("Abu Ja'far");
    const troll = permanent("Uthden Troll", opponent);
    const bystander = permanent("Grizzly Bears", opponent);
    startMainPhase();
    attack([abu]);
    block(troll, abu);
    troll.abilities[0].fireSignal("default");
    destroy(abu);
    passPriorityRound();
    expect(opponent.battlefield.objects).toEqual([bystander]);
});

test("King Suleiman can destroy either creature type and Desert Twister can destroy a land", () => {
    const king = permanent("King Suleiman");
    startMainPhase();
    const land = permanent("Forest", opponent);
    const djinn = permanent("Juzám Djinn", opponent);
    const efreet = permanent("Serendib Efreet", opponent);
    expect(king.abilities[0].targeter.canTarget(land)).toBe(false);
    expect(king.abilities[0].targeter.canTarget(djinn)).toBe(true);
    activate(king, [efreet]);
    expect(opponent.battlefield.objects).not.toContain(efreet);
    cast("Desert Twister", land);
    expect(opponent.graveyard.objects.map(card => card.name)).toContain("Forest");
});

test("Repentant Blacksmith prevents damage from a red source", () => {
    const smith = permanent("Repentant Blacksmith");
    event(new GameEvent_DealDamage(permanent("Bird Maiden", opponent), smith, 2));
    expect(smith.damageTaken).toBe(0);
    event(new GameEvent_DealDamage(permanent("Flying Men", opponent), smith, 1));
    expect(smith.damageTaken).toBe(1);
});

test.each(["Dandân", "Island Fish Jasconius", "Merchant Ship"])("%s needs an Island on both sides to attack and sacrifices itself on losing its last Island", name => {
    const island = permanent("Island");
    const fish = permanent(name);
    startMainPhase();
    if (game.stack.objects.length) {
        passPriorityRound();
        game.pendingManaPaymentChoice?.submit(player, ManaPaymentDecision.Decline);
    }
    event(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    expect(CombatManager.canAttack(fish, opponent)).toBe(false);
    permanent("Island", opponent);
    expect(CombatManager.canAttack(fish, opponent)).toBe(true);
    event(new GameEvent_Advance(player));
    moveTestCard(island, player.graveyard);
    passPriorityRound();
    expect(player.graveyard.objects.map(card => card.name)).toContain(name);
});

test.each(["Brass Man", "Island Fish Jasconius"])("%s skips its untap and untaps on a paid upkeep trigger", name => {
    startMainPhase();
    permanent("Island");
    const source = permanent(name);
    event(new GameEvent_TapCard(source));
    const index = game.currentStepIndex;
    game.currentStepIndex = StepIndex.Untap;
    event(new GameEvent_UntapCard(source));
    expect(source.tapped).toBe(true);
    game.currentStepIndex = index;
    event(new GameEvent_StepStart(player, StepIndex.Upkeep));
    passPriorityRound();
    game.pendingManaPaymentChoice.submit(player, ManaPaymentDecision.Pay);
    expect(source.tapped).toBe(false);
});

test("Fishliver Oil grants islandwalk only while attached", () => {
    startMainPhase();
    const bear = permanent("Grizzly Bears");
    cast("Fishliver Oil", bear);
    expect(AbilityPart_Landwalk.hasLandwalk(bear, BasicLandType.Island)).toBe(true);
    destroy(player.battlefield.objects.find(p => p.name === "Fishliver Oil"));
    expect(AbilityPart_Landwalk.hasLandwalk(bear, BasicLandType.Island)).toBe(false);
});

test.each([false, true])("Merchant Ship's life-gain checks whether a blocker was declared (%s)", blocked => {
    permanent("Island");
    permanent("Island", opponent);
    const ship = permanent("Merchant Ship");
    const blocker = permanent("Grizzly Bears", opponent);
    startMainPhase();
    attack([ship]);
    expect(game.stack.objects).toHaveLength(0);
    expect(player.life).toBe(20);

    if (blocked) {
        block(blocker, ship);
        destroy(blocker);
        expect(game.stack.objects).toHaveLength(0);
        expect(CombatManager.isBlocked(ship)).toBe(true);
        expect(player.life).toBe(20);
    } else {
        passPriorityRound();
        event(new GameEvent_Advance(opponent));
        expect(game.currentStepIndex).toBe(StepIndex.DeclareBlockers);
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(player.life).toBe(22);
        expect(opponent.life).toBe(20);
    }
});

test("Old Man of the Sea can stay tapped during untap and releases its target when it untaps", () => {
    const djinn = permanent("Old Man of the Sea");
    const target = permanent("Grizzly Bears", opponent);
    const other = permanent("Island");
    startMainPhase();
    expect(djinn.abilities[1].targeter.canTarget(permanent("Air Elemental", opponent))).toBe(false);
    activate(djinn, [target]);
    expect(target.controller).toBe(player);

    event(new GameEvent_TapCard(other));
    stockLibrary(opponent);
    event(new GameEvent_GoToNextTurn());
    event(new GameEvent_GoToNextTurn());
    expect(game.currentStepIndex).toBe(StepIndex.Untap);
    expect(game.pendingOptionalChoice?.player).toBe(player);
    expect(other.tapped).toBe(true);
    game.pendingOptionalChoice.submit(player, OptionalDecision.Accept);
    expect(djinn.tapped).toBe(true);
    expect(other.tapped).toBe(false);
    expect(target.controller).toBe(player);

    event(new GameEvent_UntapForTurn(player));
    game.pendingOptionalChoice.submit(player, OptionalDecision.Decline);
    expect(djinn.tapped).toBe(false);
    expect(target.controller).toBe(opponent);
    event(new GameEvent_TapCard(djinn));
    expect(target.controller).toBe(opponent);
});

test("Old Man of the Sea releases a creature that grows stronger and never retakes it when it shrinks", () => {
    const djinn = permanent("Old Man of the Sea");
    const target = permanent("Grizzly Bears", opponent);
    startMainPhase();
    activate(djinn, [target]);
    expect(target.zone).toBe(player.battlefield);
    cast("Unstable Mutation", target);
    expect(target.zone).toBe(opponent.battlefield);
    destroy(player.battlefield.objects.find(card => card.name === "Unstable Mutation"));
    expect(target.power).toBe(djinn.power);
    expect(target.controller).toBe(opponent);
});

test.each(["untaps and retaps", "leaves the battlefield", "temporarily loses power"])("Old Man of the Sea cannot take its target if it %s before resolution", change => {
    const djinn = permanent("Old Man of the Sea");
    const target = permanent("Grizzly Bears", opponent);
    startMainPhase();
    event(new GameEvent_ActivateAbility(player, djinn, djinn.abilities[1], [target]));
    expect(game.stack.objects).toHaveLength(1);
    if (change === "untaps and retaps") {
        event(new GameEvent_UntapCard(djinn));
        event(new GameEvent_TapCard(djinn));
    } else if (change === "leaves the battlefield") {
        destroy(djinn);
    } else {
        djinn.power = 1;
        djinn.power = 2;
    }
    passPriorityRound();
    expect(game.stack.objects).toHaveLength(0);
    expect(target.controller).toBe(opponent);
});

test("Old Man of the Sea watches each stack occurrence independently", () => {
    const djinn = permanent("Old Man of the Sea");
    const first = permanent("Grizzly Bears", opponent);
    const second = permanent("Grizzly Bears", opponent);
    startMainPhase();
    const ability = djinn.abilities[1];
    event(new GameEvent_ActivateAbility(player, djinn, ability, [first]));
    event(new GameEvent_UntapCard(djinn));
    event(new GameEvent_ActivateAbility(player, djinn, ability, [second]));
    expect(game.stack.objects).toHaveLength(2);

    passPriorityRound();
    expect(second.controller).toBe(player);
    passPriorityRound();
    expect(first.controller).toBe(opponent);
});

test("Old Man of the Sea watches an activation that loses its source ability while paying the tap cost", () => {
    const djinn = permanent("Old Man of the Sea");
    const target = permanent("Grizzly Bears", opponent);
    startMainPhase();
    const [skipUntap, ability] = djinn.abilities;
    const stop = gameEventManager.records.on(GameRecordType.BecomesTapped, () => {
        djinn.abilities = [skipUntap];
    }, { matches: record => record.permanent === djinn });
    try {
        event(new GameEvent_ActivateAbility(player, djinn, ability, [target]));
    } finally {
        stop();
    }
    expect(game.stack.objects).toHaveLength(1);
    expect(djinn.abilities).toEqual([skipUntap]);

    event(new GameEvent_UntapCard(djinn));
    event(new GameEvent_TapCard(djinn));
    passPriorityRound();
    expect(target.controller).toBe(opponent);
});

test("Old Man of the Sea keeps control if the target stops being a creature or the source changes controllers", () => {
    const djinn = permanent("Old Man of the Sea");
    const target = permanent("Grizzly Bears", opponent);
    startMainPhase();
    activate(djinn, [target]);
    target.types = [CardType.Artifact];
    djinn.controller = opponent;
    expect(target.controller).toBe(player);
    destroy(djinn);
    expect(target.controller).toBe(opponent);
});

test.each(["Island", "Grizzly Bears"])("Sindbad publicly reveals a drawn %s and keeps it only if it is a land", name => {
    const sindbad = permanent("Sindbad");
    startMainPhase();
    const other = addTestCard(definition("Island"), player, player.hand);
    const top = addTestCard(definition(name), player, player.library);
    const outcomes: GameRecordType[] = [];
    gameEventManager.records.on(GameRecordType.CardDrawn, ({ type }) => outcomes.push(type));
    gameEventManager.records.on(GameRecordType.CardRevealed, ({ type }) => outcomes.push(type));
    gameEventManager.records.on(GameRecordType.CardDiscarded, ({ type }) => outcomes.push(type));
    activate(sindbad);

    const destination = name === "Island" ? player.hand : player.graveyard;
    expect(destination.objects.some(card => card.card === top.card)).toBe(true);
    expect(player.hand.objects).toContain(other);
    expect(outcomes).toEqual(name === "Island" ? [GameRecordType.CardDrawn, GameRecordType.CardRevealed]
        : [GameRecordType.CardDrawn, GameRecordType.CardRevealed, GameRecordType.CardDiscarded]);
    expect(game.observe(opponent).recentPublicActions).toContainEqual(expect.objectContaining({
        type: GameRecordType.CardRevealed, player: player.id, source: expect.objectContaining({ name }),
    }));
    expect(game.observe(opponent).players[player.id].hand).toBeUndefined();
});

test("Sindbad ignores a card drawn by a replacement for its draw", () => {
    const sindbad = permanent("Sindbad");
    startMainPhase();
    const top = addTestCard(definition("Grizzly Bears"), player, player.library);
    const stop = gameEventManager.onCheck({ playerOrdered: check => {
        if (check.event instanceof GameEvent_DrawCard)
            check.replace(new GameEvent_DrawCard(player), { player, label: "Replace the draw with another draw" });
    } });
    try { activate(sindbad); }
    finally { stop(); }
    expect(player.hand.objects[0].card).toBe(top.card);
    expect(gameEventManager.records.thisTurn(GameRecordType.CardDrawn)).toHaveLength(1);
    expect(gameEventManager.records.thisTurn(GameRecordType.CardRevealed)).toHaveLength(0);
    expect(gameEventManager.records.thisTurn(GameRecordType.CardDiscarded)).toHaveLength(0);
});

test("Unstable Mutation triggers on the enchanted creature's upkeep and its counters outlast the Aura", () => {
    const target = permanent("Grizzly Bears", opponent);
    startMainPhase();
    cast("Unstable Mutation", target);
    expect(target).toMatchObject({ power: 5, toughness: 5 });
    event(new GameEvent_StepStart(player, StepIndex.Upkeep));
    expect(game.stack.objects).toHaveLength(0);

    event(new GameEvent_StepStart(opponent, StepIndex.Upkeep));
    passPriorityRound();
    expect(target.counters.get(CounterKind.MinusOneMinusOne)).toBe(1);
    expect(target).toMatchObject({ power: 4, toughness: 4 });

    event(new GameEvent_StepStart(opponent, StepIndex.Upkeep));
    destroy(player.battlefield.objects.find(card => card.name === "Unstable Mutation"));
    expect(target).toMatchObject({ power: 1, toughness: 1 });
    passPriorityRound();
    expect(target.retired).toBe(true);
    expect(opponent.graveyard.objects.some(card => card.card === target.card)).toBe(true);
});

test("Giant Tortoise and Kird Ape recalculate their bonuses once per condition", () => {
    const turtle = permanent("Giant Tortoise");
    const ape = permanent("Kird Ape");
    permanent("Forest", opponent);
    expect(ape.power).toBe(1);
    const forest = permanent("Forest");
    const taiga = permanent("Taiga");
    expect(ape).toMatchObject({ power: 2, toughness: 3 });
    moveTestCard(forest, player.graveyard);
    expect(ape.power).toBe(2);
    moveTestCard(taiga, player.graveyard);
    expect(ape).toMatchObject({ power: 1, toughness: 1 });
    expect(turtle.toughness).toBe(4);
    event(new GameEvent_TapCard(turtle));
    expect(turtle.toughness).toBe(1);
});

test.each(["Serendib Efreet", "Juzám Djinn"])("%s deals damage only on its controller's upkeep", name => {
    startMainPhase();
    permanent(name);
    event(new GameEvent_StepStart(opponent, StepIndex.Upkeep));
    expect(game.stack.objects).toHaveLength(0);
    event(new GameEvent_StepStart(player, StepIndex.Upkeep));
    passPriorityRound();
    expect(player.life).toBe(19);
});

test.each(["Island", "Forest"])("Serendib Djinn sacrifices a %s and checks its land type", land => {
    startMainPhase();
    const sourceLand = permanent(land);
    const djinn = permanent("Serendib Djinn");
    event(new GameEvent_StepStart(player, StepIndex.Upkeep));
    passPriorityRound();
    expect(player.battlefield.objects).not.toContain(sourceLand);
    expect(player.life).toBe(land === "Island" ? 17 : 20);
    passPriorityRound();
    expect(player.battlefield.objects).not.toContain(djinn);
});

test("El-Hajjâj gains life once for a simultaneous damage event", () => {
    startMainPhase();
    const wizard = permanent("El-Hajjâj");
    const target = permanent("Giant Tortoise", opponent);
    gameEventManager.performSimultaneous([new GameEvent_DealDamage(wizard, target, 2), new GameEvent_DealDamage(wizard, opponent, 1)]);
    game.checkState();
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    expect(player.life).toBe(23);
});

test("Hasran Ogress triggers once when attacking with another creature", () => {
    const ogress = permanent("Hasran Ogress");
    const bear = permanent("Grizzly Bears");
    startMainPhase();
    attack([bear, ogress]);
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    game.pendingManaPaymentChoice.submit(player, ManaPaymentDecision.Decline);
    expect(player.life).toBe(17);
});

test.each([ManaPaymentDecision.Pay, ManaPaymentDecision.Decline])("Junún Efreet upkeep payment %s", decision => {
    startMainPhase();
    const efreet = permanent("Junún Efreet");
    event(new GameEvent_StepStart(player, StepIndex.Upkeep));
    passPriorityRound();
    game.pendingManaPaymentChoice.submit(player, decision);
    expect(player.battlefield.objects.includes(efreet)).toBe(decision === ManaPaymentDecision.Pay);
});

test("Khabál Ghoul counts creatures that died before it entered", () => {
    startMainPhase();
    destroy(permanent("Grizzly Bears", opponent));
    destroy(permanent("Forest"));
    const ghoul = permanent("Khabál Ghoul");
    event(new GameEvent_StepStart(opponent, StepIndex.End));
    passPriorityRound();
    expect(ghoul.counters.get(CounterKind.PlusOnePlusOne)).toBe(1);
    expect(ghoul).toMatchObject({ power: 2, toughness: 2 });
});

test("Sorceress Queen sets another creature's base stats beneath Wyluli Wolf's bonus", () => {
    const queen = permanent("Sorceress Queen");
    const wolf = permanent("Wyluli Wolf");
    const bear = permanent("Grizzly Bears");
    startMainPhase();
    expect(queen.abilities[0].targeter.canTarget(queen)).toBe(false);
    activate(wolf, [bear]);
    activate(queen, [bear]);
    expect(bear).toMatchObject({ power: 1, toughness: 3 });
    cleanup();
    expect(bear).toMatchObject({ power: 2, toughness: 2 });
});

test("Ali Baba taps a Wall and Jandor's Saddlebags untaps it", () => {
    const ali = permanent("Ali Baba");
    const bags = permanent("Jandor's Saddlebags");
    const wall = permanent("Wall of Stone", opponent);
    startMainPhase();
    expect(ali.abilities[0].targeter.canTarget(ali)).toBe(false);
    activate(ali, [wall]);
    expect(wall.tapped).toBe(true);
    activate(bags, [wall]);
    expect(wall.tapped).toBe(false);
});

test("Elephant Graveyard regenerates an Elephant and Hurr Jackal prohibits the next shield", () => {
    const land = permanent("Elephant Graveyard");
    const elephant = permanent("War Elephant");
    const jackal = permanent("Hurr Jackal");
    startMainPhase();
    expect(land.abilities[1].targeter.canTarget(jackal)).toBe(false);
    activate(land, [elephant], 1);
    destroy(elephant);
    expect(player.battlefield.objects).toContain(elephant);
    event(new GameEvent_UntapCard(land));
    activate(land, [elephant], 1);
    activate(jackal, [elephant]);
    destroy(elephant);
    expect(player.battlefield.objects).not.toContain(elephant);
});

test.each(["R", "G"] as const)("Rukh Egg creates one flying Bird of colour %s for the trigger controller at the next end step", colour => {
    startMainPhase();
    const egg = permanent("Rukh Egg", opponent);
    egg.controller = player;
    if (colour !== "R") {
        cast("Sleight of Mind", egg);
        game.pendingColourChoice.submit(player, "R");
        game.pendingColourChoice.submit(player, colour);
    }
    destroy(egg);
    passPriorityRound();
    expect(player.battlefield.objects).toHaveLength(0);
    event(new GameEvent_StepStart(opponent, StepIndex.End));
    passPriorityRound();
    const [bird] = player.battlefield.objects;
    expect(bird).toMatchObject({ name: "Bird", subtypes: ["Bird"], power: 4, toughness: 4 });
    expect([...bird.colours]).toEqual([colour]);
    expect(bird.hasKeyword(Keyword.Flying)).toBe(true);
    event(new GameEvent_StepStart(player, StepIndex.End));
    expect(game.stack.objects).toHaveLength(0);
});

test("Singing Tree targets an attacker and Island of Wak-Wak targets a flyer without changing toughness", () => {
    const tree = permanent("Singing Tree");
    const island = permanent("Island of Wak-Wak");
    const flyer = permanent("Air Elemental");
    startMainPhase();
    expect(tree.abilities[0].targeter.canTarget(flyer)).toBe(false);
    expect(island.abilities[0].targeter.canTarget(tree)).toBe(false);
    attack([flyer]);
    activate(tree, [flyer]);
    expect(flyer).toMatchObject({ power: 0, toughness: 4 });
    cleanup();
    expect(flyer.power).toBe(4);
    activate(island, [flyer]);
    expect(flyer).toMatchObject({ power: 0, toughness: 4 });
});

test("Ebony Horse untaps an attacker and prevents combat damage in both directions", () => {
    const horse = permanent("Ebony Horse");
    const attacker = permanent("Grizzly Bears");
    const blocker = permanent("Grizzly Bears", opponent);
    startMainPhase();
    attack([attacker]);
    block(blocker, attacker);
    activate(horse, [attacker]);
    expect(attacker.tapped).toBe(false);
    event(new GameEvent_DealDamage(attacker, blocker, 2, DamageKind.Combat));
    event(new GameEvent_DealDamage(blocker, attacker, 2, DamageKind.Combat));
    expect([attacker.damageTaken, blocker.damageTaken]).toEqual([0, 0]);
    event(new GameEvent_DealDamage(blocker, attacker, 1));
    expect(attacker.damageTaken).toBe(1);
});

test("Flying Carpet grants flying until cleanup and Aladdin's Ring can hit a player", () => {
    const carpet = permanent("Flying Carpet");
    const ring = permanent("Aladdin's Ring");
    const bear = permanent("Grizzly Bears");
    startMainPhase();
    activate(carpet, [bear]);
    expect(bear.hasKeyword(Keyword.Flying)).toBe(true);
    cleanup();
    expect(bear.hasKeyword(Keyword.Flying)).toBe(false);
    activate(ring, [opponent]);
    expect(opponent.life).toBe(16);
});

test.each([false, true])("Sandals of Abdallah remembers its target only this turn (cleanup first = %s)", endTurn => {
    const sandals = permanent("Sandals of Abdallah");
    const bear = permanent("Grizzly Bears", opponent);
    startMainPhase();
    activate(sandals, [bear]);
    expect(AbilityPart_Landwalk.hasLandwalk(bear, BasicLandType.Island)).toBe(true);
    if (endTurn) cleanup();
    destroy(bear);
    if (!endTurn) passPriorityRound();
    expect(player.battlefield.objects.includes(sandals)).toBe(endTurn);
});

test.each([0, 2])("Bazaar of Baghdad draws before choosing the discards with %i cards initially in hand", handSize => {
    const bazaar = permanent("Bazaar of Baghdad");
    startMainPhase();
    stockLibrary(player, 3);
    for (let i = 0; i < handSize; i++) addTestCard(definition("Island"), player, player.hand);
    activate(bazaar);
    if (handSize) {
        expect(game.pendingResolutionChoice.options).toHaveLength(4);
        for (let i = 0; i < 3; i++) {
            const choice = game.pendingResolutionChoice;
            choice.submit(player, [choice.options[0]]);
        }
    }
    if (game.pendingResolutionChoice?.sourceName === "Graveyard order") keepGraveyardOrder(player);
    expect(player.graveyard.objects).toHaveLength(Math.min(3, handSize + 2));
    expect(player.hand.objects).toHaveLength(Math.max(0, handSize - 1));
    expect(player.library.objects).toHaveLength(1);
});

test("City of Brass takes its damage trigger from tapping, including a tap without mana", () => {
    const city = permanent("City of Brass");
    startMainPhase();
    event(new GameEvent_ActivateAbility(player, city, city.abilities[1]));
    game.pendingColourChoice.submit(player, "U");
    expect(player.manaPool[ManaColour.U]).toBe(1);
    passPriorityRound();
    event(new GameEvent_UntapCard(city));
    event(new GameEvent_TapCard(city));
    passPriorityRound();
    expect(player.life).toBe(18);
});

test("City of Brass can autopay for a spell and puts its damage trigger above that spell", () => {
    game.infiniteMana = false;
    const city = permanent("City of Brass");
    startMainPhase();
    const goblins = addTestCard(definition("Mons's Goblin Raiders"), player, player.hand);
    new PlayerActions.PlayCard(goblins).perform(player);

    expect(city.tapped).toBe(true);
    expect(game.pendingColourChoice).toBeNull();
    expect(game.stack.objects.map(object => object instanceof Spell ? object.card.id : object.source.id))
        .toEqual([goblins.card.id, city.id]);
    passPriorityRound();
    expect(player.life).toBe(19);
    expect(game.stack.objects).toHaveLength(1);
});

test("Desert can deal damage only at end of combat and Oasis prevents exactly one point", () => {
    const desert = permanent("Desert");
    const oasis = permanent("Oasis");
    const bear = permanent("Grizzly Bears");
    startMainPhase();
    attack([bear]);
    expect(desert.abilities[1].canActivate()).toBe(false);
    event(new GameEvent_GoToStep(StepIndex.EndOfCombat));
    activate(oasis, [bear]);
    activate(desert, [bear], 1);
    expect(bear.damageTaken).toBe(0);
    event(new GameEvent_DealDamage(desert, bear, 1));
    expect(bear.damageTaken).toBe(1);
});

test("Library of Alexandria checks for seven cards on activation", () => {
    const library = permanent("Library of Alexandria");
    startMainPhase();
    stockLibrary(player);
    for (let i = 0; i < 6; i++) addTestCard(definition("Island"), player, player.hand);
    expect(library.abilities[1].canActivate()).toBe(false);
    addTestCard(definition("Forest"), player, player.hand);
    activate(library, [], 1);
    expect(player.hand.objects).toHaveLength(8);
    event(new GameEvent_UntapCard(library));
    expect(library.abilities[1].canActivate()).toBe(false);
});

test("Drop of Honey chooses among destructible creatures tied for least power, then sacrifices itself when the battlefield is empty", () => {
    startMainPhase();
    const first = permanent("Flying Men");
    const second = permanent("Bird Maiden", opponent);
    const protectedCreature = permanent("Stone-Throwing Devils", opponent);
    protectedCreature.grantAbility({ keyword: Keyword.Indestructible, parts: {} }, protectedCreature);
    const larger = permanent("Grizzly Bears", opponent);
    const honey = permanent("Drop of Honey");
    event(new GameEvent_StepStart(player, StepIndex.Upkeep));
    passPriorityRound();
    const choice = game.pendingResolutionChoice;
    expect(choice.options).toEqual([first, second]);
    choice.submit(player, [second]);
    expect(opponent.battlefield.objects).not.toContain(second);
    destroy(first);
    event(new GameEvent_StepStart(player, StepIndex.Upkeep));
    passPriorityRound();
    expect(opponent.battlefield.objects).toEqual([protectedCreature, larger]);
    moveTestCard(protectedCreature, opponent.hand);
    destroy(larger);
    permanent("Flying Men");
    passPriorityRound();
    expect(player.battlefield.objects).not.toContain(honey);
});

test.each([
    { winner: 0, lifeAfter: [15, 9] },
    { winner: 1, lifeAfter: [7, 18] },
    { winner: null, lifeAfter: [7, 9] },
])("Shahrazad finishes resolving after the subgame (winner $winner)", ({ winner, lifeAfter }) => {
    startMainPhase();
    player.life = 15;
    opponent.life = 18;
    const libraries = [player, opponent].map(owner => stockLibrary(owner, 8).map(object => object.card));
    const bears = permanent("Grizzly Bears");
    const turn = game.turnNumber;
    cast("Shahrazad");
    const request = game.pendingSubgame;
    expect(game.stack.resolvingObject).toMatchObject({ name: "Shahrazad" });
    expect(game.currentDecision()).toBeNull();
    expect(game.players.map(owner => owner.library.objects.length)).toEqual([0, 0]);
    expect(game.players.map(owner => owner.life)).toEqual([15, 18]);
    request.finish(winner);
    expect(game.players.map(owner => owner.life)).toEqual(lifeAfter);
    expect(game.pendingSubgame).toBeUndefined();
    expect(game.stack.isResolving).toBe(false);
    expect(player.graveyard.objects.map(object => object.name)).toEqual(["Shahrazad"]);
    expect(player.battlefield.objects).toEqual([bears]);
    expect([game.turnNumber, game.currentStepIndex, game.priorityPlayer]).toEqual([turn, StepIndex.Main, player]);
    for (const owner of game.players)
        expect(new Set(owner.library.objects.map(object => object.card))).toEqual(new Set(libraries[owner.id]));
    request.finish(null);
    expect(game.players.map(owner => owner.life)).toEqual(lifeAfter);
});

test("Shahrazad applies life loss to every multiplayer nonwinner before checking for game losses", () => {
    const third = game.addPlayer([]);
    const fourth = game.addPlayer([]);
    stockLibrary(player, 8);
    startMainPhase();
    player.life = 1;
    opponent.life = 3;
    third.life = 7;
    fourth.life = 11;
    cast("Shahrazad");
    game.pendingSubgame.finish(third.id);
    expect(game.players.map(seat => seat.life)).toEqual([0, 1, 7, 5]);
    expect(game.remainingPlayers).toEqual([opponent, third, fourth]);
    expect(game.stack.isResolving).toBe(false);
});

test("Eye for an Eye chooses a spell on the stack and deals damage simultaneously with it", () => {
    startMainPhase();
    const bolt = addTestCard(definition("Lightning Bolt"), opponent, opponent.hand);
    expect(game.stack.spellCast(opponent, bolt, [player])).toBe(true);
    const spell = game.stack.objects.at(-1);
    if (!(spell instanceof Spell)) throw new Error("Expected Lightning Bolt on the stack");
    cast("Eye for an Eye");
    expect(game.pendingResolutionChoice.options).toContain(spell);
    game.pendingResolutionChoice.submit(player, [spell]);
    expect([player.life, opponent.life]).toEqual([20, 20]);
    passPriorityRound();
    const batch = gameEventManager.records.batchesThisTurn.find(batch => batch.some(record => record.type === GameRecordType.DamageDealt));
    expect(batch).toMatchObject([
        { source: spell, recipient: player, amount: 3 },
        { source: { name: "Eye for an Eye" }, recipient: opponent, amount: 3 },
    ]);
    expect([player.life, opponent.life]).toEqual([17, 17]);
});

test("Eye for an Eye applies once, uses the source's current controller, and expires at cleanup", () => {
    const third = game.addPlayer([]);
    stockLibrary(player, 8);
    const attacker = permanent("Savannah Lions", opponent);
    const other = permanent("Savannah Lions", opponent);
    startMainPhase();
    cast("Eye for an Eye");
    game.pendingResolutionChoice.submit(player, [attacker]);
    event(new GameEvent_DealDamage(attacker, other, 1));
    event(new GameEvent_DealDamage(other, player, 1));
    attacker.controller = third;
    event(new GameEvent_DealDamage(attacker, player, 2, DamageKind.Combat));
    event(new GameEvent_DealDamage(attacker, player, 2, DamageKind.Combat));
    const reflected = gameEventManager.records.thisTurn(GameRecordType.DamageDealt)
        .filter(record => record.source.name === "Eye for an Eye");
    expect(reflected).toMatchObject([{ recipient: third, amount: 2, cause: { damageKind: DamageKind.Noncombat } }]);
    expect([player.life, opponent.life, third.life]).toEqual([15, 20, 18]);
    cast("Eye for an Eye");
    game.pendingResolutionChoice.submit(player, [attacker]);
    cleanup();
    event(new GameEvent_DealDamage(attacker, player, 1));
    expect([player.life, third.life]).toEqual([14, 18]);
});

test("Jihad tracks only the chosen opponent's nontoken permanents and boosts every white creature", () => {
    const chosen = game.addPlayer([]);
    stockLibrary(player, 8);
    const own = permanent("Savannah Lions");
    const opposing = permanent("Savannah Lions", opponent);
    const bears = permanent("Grizzly Bears", chosen);
    permanent("Grizzly Bears", opponent);
    event(new GameEvent_CreateToken(chosen, definition("Grizzly Bears")));
    startMainPhase();
    cast("Jihad");
    game.pendingColourChoice.submit(player, "G");
    expect(player.battlefield.objects.map(p => p.name)).not.toContain("Jihad");
    game.pendingOptionChoice.submit(player, 1);
    const jihad = player.battlefield.objects.find(card => card.name === "Jihad");
    expect([own.power, own.toughness, opposing.power, opposing.toughness, bears.power]).toEqual([4, 2, 4, 2, 2]);
    jihad.controller = opponent;
    moveTestCard(bears, chosen.hand);
    expect([own.power, opposing.power]).toEqual([2, 2]);
    expect(game.stack.objects).toMatchObject([{ source: jihad, controller: opponent }]);
    permanent("Grizzly Bears", chosen);
    expect(own.power).toBe(4);
    passPriorityRound();
    expect(player.graveyard.objects.map(card => card.name)).toContain("Jihad");
    expect([own.power, opposing.power]).toEqual([2, 2]);
});

test("Jihad triggers immediately if the chosen opponent controls no matching permanent on entry", () => {
    permanent("Plains", opponent);
    startMainPhase();
    cast("Jihad");
    game.pendingColourChoice.submit(player, "W");
    expect(game.stack.objects).toMatchObject([{ source: { name: "Jihad" } }]);
    passPriorityRound();
    expect(player.graveyard.objects.map(card => card.name)).toContain("Jihad");
});
