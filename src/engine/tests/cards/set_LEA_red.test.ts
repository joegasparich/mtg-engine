import { AbilityPart_Landwalk } from "@engine/abilities/parts/AbilityPart_Landwalk";
import { PlayerActions } from "@engine/actions";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { CombatManager } from "@engine/CombatManager";
import { CounterKind } from "@engine/Counters";
import { GameEvent_DeclareBlocker } from "@engine/events/GameEvent_CardInteractionChecks";
import { GameEvent_Advance,GameEvent_Cleanup,GameEvent_DealDamage,GameEvent_DestroyPermanent,GameEvent_DiscardCard,GameEvent_DrawCard,GameEvent_GoToNextTurn,GameEvent_GoToStep,GameEvent_SacrificePermanent,GameEvent_TapCard,GameLossReason } from "@engine/events";
import { ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import Game,{ game } from "@engine/Game";
import type { Permanent,Spell } from "@engine/GameObject";
import { ManaColour,ManaUtility } from "@engine/mana";
import type Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { addTestCard,chooseEarliestTimestamps,moveTestCard,passPriorityRound,startMainPhase,startTestGame,stockLibrary } from "@engine/tests/testData";
import { BasicLandType,Keyword } from "~/defs";
import { cardData } from "~/index";

const def = (name: string) => cardData.find(card => card.name === name);
let caster: Player;
let opponent: Player;

beforeEach(() => {
    Game.init();
    caster = game.addPlayer([]);
    opponent = game.addPlayer([]);
});

function permanent(name: string, owner = caster) {
    return addTestCard(def(name), owner, owner.battlefield);
}

function inHand(name: string, owner = caster) {
    return addTestCard(def(name), owner, owner.hand);
}

function declareAttackers(...attackers: Permanent[]) {
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const attacker of attackers)
        new PlayerActions.DeclareAttacker(attacker).perform(caster, [opponent]);
    gameEventManager.addEvent(new GameEvent_Advance(caster));
}

function enchant(name: string, target: Permanent) {
    const aura = inHand(name);
    expect(game.stack.spellCast(caster, aura, [target])).toBe(true);
    passPriorityRound();
    return caster.battlefield.objects.find(object => object.card === aura.card);
}

test("Burrowing grants mountainwalk for as long as it enchants the creature", () => {
    startMainPhase();
    const creature = permanent("Gray Ogre", opponent);
    const aura = enchant("Burrowing", creature);
    expect(AbilityPart_Landwalk.hasLandwalk(creature, BasicLandType.Mountain)).toBe(true);
    moveTestCard(aura, caster.graveyard);
    expect(AbilityPart_Landwalk.hasLandwalk(creature, BasicLandType.Mountain)).toBe(false);
});

test("Chaoslace changes a permanent spell to red and the permanent keeps that colour", () => {
    startMainPhase();
    const blue = inHand("Air Elemental", opponent);
    expect(game.stack.spellCast(opponent, blue)).toBe(true);
    const [target] = game.stack.objects;
    expect(game.stack.spellCast(caster, inHand("Chaoslace"), [target])).toBe(true);
    passPriorityRound();
    expect(target).toMatchObject({ colours: new Set(["R"]) });
    passPriorityRound();
    expect(opponent.battlefield.objects[0].colours).toEqual(new Set(["R"]));
});

describe("Disintegrate", () => {
    beforeEach(() => startMainPhase());

    test("pays {X}{R} and deals the announced X to a player", () => {
        caster.manaPool[ManaColour.R] = 1;
        caster.manaPool[ManaColour.G] = 3;
        new PlayerActions.PlayCard(inHand("Disintegrate")).perform(caster);
        expect(game.pendingSpellXChoice.max).toBe(3);
        game.pendingSpellXChoice.submit(caster, 3);
        expect(game.pendingTargeter.validateTargets([permanent("Mountain")])).toBe(false);
        game.pendingTargeter.onTargeted([opponent]);
        passPriorityRound();
        expect(opponent.life).toBe(17);
        expect(caster.manaPool.every(amount => amount === 0)).toBe(true);
    });

    test("lethal damage exiles the target through Death Ward without triggering its dies ability", () => {
        const target = permanent("Gray Ogre", opponent);
        target.grantAbility({ parts: { AbilityPart_Trigger_Dies: {} } }, target);
        expect(game.stack.spellCast(caster, inHand("Disintegrate"), [target], 2)).toBe(true);
        expect(game.stack.spellCast(opponent, inHand("Death Ward", opponent), [target])).toBe(true);
        passPriorityRound();
        passPriorityRound();
        expect(game.exile.objects.map(card => card.card)).toEqual([target.card]);
        expect(game.stack.objects).toHaveLength(0);
    });

    test("fully prevented damage still stops regeneration from a later shield", () => {
        const target = permanent("Gray Ogre", opponent);
        expect(game.stack.spellCast(caster, inHand("Disintegrate"), [target], 2)).toBe(true);
        expect(game.stack.spellCast(opponent, inHand("Healing Salve", opponent), [target], undefined, 1)).toBe(true);
        passPriorityRound();
        passPriorityRound();
        expect(opponent.battlefield.objects).toContain(target);
        expect(target.damageTaken).toBe(0);
        expect(game.stack.spellCast(opponent, inHand("Death Ward", opponent), [target])).toBe(true);
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(target));
        expect(game.exile.objects.map(card => card.card)).toEqual([target.card]);
    });

    test("X of zero still exiles the target if it is sacrificed later that turn", () => {
        const target = permanent("Gray Ogre", opponent);
        expect(game.stack.spellCast(caster, inHand("Disintegrate"), [target], 0)).toBe(true);
        passPriorityRound();
        expect(opponent.battlefield.objects).toContain(target);
        gameEventManager.addEvent(new GameEvent_SacrificePermanent(opponent, target));
        expect(game.exile.objects.map(card => card.card)).toEqual([target.card]);
    });

    test("after cleanup the creature can regenerate and die normally", () => {
        const target = permanent("Gray Ogre", opponent);
        expect(game.stack.spellCast(caster, inHand("Disintegrate"), [target], 1)).toBe(true);
        passPriorityRound();
        expect(target.damageTaken).toBe(1);
        gameEventManager.addEvent(new GameEvent_Cleanup(caster));
        expect(game.stack.spellCast(opponent, inHand("Death Ward", opponent), [target])).toBe(true);
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(target));
        expect(opponent.battlefield.objects).toContain(target);
        expect(target.tapped).toBe(true);
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(target));
        expect(opponent.graveyard.objects.map(card => card.card)).toContain(target.card);
    });
});

describe("Dragon Whelp", () => {
    beforeEach(() => startMainPhase());

    function pump(whelp: Permanent) {
        playerActionManager.getCardActions(whelp, caster)[0].perform(caster);
    }

    test("three pumps on one Whelp and one on another keep both alive", () => {
        const first = permanent("Dragon Whelp");
        const second = permanent("Dragon Whelp");
        expect(first.hasKeyword(Keyword.Flying)).toBe(true);
        caster.manaPool[ManaColour.R] = 4;
        for (const whelp of [first, first, first, second]) {
            pump(whelp);
            passPriorityRound();
        }
        expect(caster.manaPool[ManaColour.R]).toBe(0);
        expect(first).toMatchObject({ power: 5, toughness: 3 });
        expect(second.power).toBe(3);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(0);
        expect(caster.battlefield.objects).toEqual([first, second]);
        gameEventManager.addEvent(new GameEvent_Cleanup(caster));
        expect([first.power, second.power]).toEqual([2, 2]);
    });

    test("an identical ability granted to the same Whelp has its own activation count", () => {
        const whelp = permanent("Dragon Whelp");
        const printed = whelp.abilities.find(ability => ability.activatable);
        const granted = whelp.grantAbility(printed.def, whelp).ability;
        caster.manaPool[ManaColour.R] = 4;
        for (const ability of [printed, printed, printed, granted]) {
            new PlayerActions.ActivateAbility(whelp, ability).perform(caster);
            passPriorityRound();
        }
        expect(whelp.power).toBe(6);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(0);
    });

    test.each([false, true])("counts activations at resolution (stack all four = %s)", stacked => {
        const whelp = permanent("Dragon Whelp");
        caster.manaPool[ManaColour.R] = 4;
        for (let i = 0; i < 4; i++) {
            pump(whelp);
            if (!stacked) passPriorityRound();
        }
        if (stacked) {
            expect(game.stack.objects).toHaveLength(4);
            for (let i = 0; i < 4; i++) passPriorityRound();
        }
        expect(whelp.power).toBe(6);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(stacked ? 4 : 1);
        expect(caster.battlefield.objects).toContain(whelp);
        passPriorityRound();
        expect(caster.graveyard.objects.map(card => card.card)).toEqual([whelp.card]);
    });

    test("pumping during the end step waits for the following end step and a new turn starts a fresh count", () => {
        const first = permanent("Dragon Whelp");
        const second = permanent("Dragon Whelp");
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        caster.manaPool[ManaColour.R] = 7;
        for (const whelp of [first, first, first, first, second, second, second]) {
            pump(whelp);
            passPriorityRound();
        }
        expect(game.stack.objects).toHaveLength(0);
        stockLibrary(opponent);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));
        gameEventManager.addEvent(new GameEvent_Advance(opponent));
        caster.manaPool[ManaColour.R] = 1;
        pump(second);
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(caster.battlefield.objects).toEqual([second]);
        expect(caster.graveyard.objects.map(card => card.card)).toEqual([first.card]);
    });
});

test("Dwarven Demolition Team taps to destroy a Wall", () => {
    const team = permanent("Dwarven Demolition Team");
    startMainPhase();
    const wall = permanent("Wall of Stone", opponent);
    playerActionManager.getCardActions(team, caster)[0].perform(caster);
    expect(game.pendingTargeter.validateTargets([team])).toBe(false);
    game.pendingTargeter.onTargeted([wall]);
    expect(team.tapped).toBe(true);
    passPriorityRound();
    expect(opponent.graveyard.objects.map(object => object.card)).toEqual([wall.card]);
});

describe("Dwarven Warriors", () => {
    test.each([false, true])("checks power on resolution and lets the creature grow afterward (pump in response = %s)", inResponse => {
        const warriors = permanent("Dwarven Warriors");
        const attacker = permanent("Gray Ogre", opponent);
        const blocker = permanent("Hill Giant");
        startMainPhase();
        playerActionManager.getCardActions(warriors, caster)[0].perform(caster);
        expect(game.pendingTargeter.validateTargets([blocker])).toBe(false);
        expect(game.pendingTargeter.validateTargets([permanent("Mountain")])).toBe(false);
        expect(game.pendingTargeter.validateTargets([attacker])).toBe(true);
        game.pendingTargeter.onTargeted([attacker]);
        expect(warriors.tapped).toBe(true);
        if (inResponse) attacker.power = 3;
        passPriorityRound();
        attacker.power = 4;
        moveTestCard(warriors, caster.graveyard);
        const block = new GameEvent_DeclareBlocker(blocker, attacker);
        expect(gameEventManager.checkEvent(block)).toBe(inResponse);
        gameEventManager.addEvent(new GameEvent_Cleanup(caster));
        expect(gameEventManager.checkEvent(block)).toBe(true);
    });

    test("activating after blockers are declared leaves the attacker blocked", () => {
        const warriors = permanent("Dwarven Warriors");
        const attacker = permanent("Gray Ogre");
        const blocker = permanent("Hill Giant", opponent);
        startMainPhase();
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        new PlayerActions.DeclareAttacker(attacker).perform(caster, [opponent]);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
        new PlayerActions.DeclareBlocker(blocker).perform(opponent, [attacker]);
        gameEventManager.addEvent(new GameEvent_Advance(opponent));
        playerActionManager.getCardActions(warriors, caster)[0].perform(caster);
        game.pendingTargeter.onTargeted([attacker]);
        passPriorityRound();
        expect(CombatManager.isBlocking(blocker)).toBe(true);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));
        expect(opponent.life).toBe(20);
        expect(caster.graveyard.objects.map(object => object.card)).toContain(attacker.card);
    });
});

describe("Earthbind", () => {
    beforeEach(() => startMainPhase());

    test("its trigger deals 2 and removes flying until a newer grant or the Aura leaves", () => {
        const flyer = permanent("Air Elemental", opponent);
        const aura = enchant("Earthbind", flyer);
        expect(game.stack.objects).toHaveLength(1);
        expect(flyer.damageTaken).toBe(0);
        expect(flyer.hasKeyword(Keyword.Flying)).toBe(true);
        passPriorityRound();
        expect(flyer.damageTaken).toBe(2);
        expect(flyer.hasKeyword(Keyword.Flying)).toBe(false);

        const flight = enchant("Flight", flyer);
        expect(flyer.hasKeyword(Keyword.Flying)).toBe(true);
        moveTestCard(flight, caster.graveyard);
        expect(flyer.hasKeyword(Keyword.Flying)).toBe(false);
        moveTestCard(aura, caster.graveyard);
        expect(flyer.hasKeyword(Keyword.Flying)).toBe(true);
    });

    test("enchanting a creature without flying creates no trigger", () => {
        const giant = permanent("Hill Giant");
        expect(enchant("Earthbind", giant).attachedTo).toBe(giant);
        expect(game.stack.objects).toHaveLength(0);
        enchant("Flight", giant);
        expect(giant.hasKeyword(Keyword.Flying)).toBe(true);
        expect(giant.damageTaken).toBe(0);
    });

    test("losing flying in response to the trigger prevents both effects", () => {
        const giant = permanent("Hill Giant");
        const flight = enchant("Flight", giant);
        const aura = enchant("Earthbind", giant);
        const originalAbilities = [...aura.abilities];
        expect(game.stack.objects).toHaveLength(1);
        moveTestCard(flight, caster.graveyard);
        passPriorityRound();
        expect(giant.damageTaken).toBe(0);
        expect(aura.abilities).toEqual(originalAbilities);
    });

    test("removing the Aura in response still deals damage to its last enchanted creature", () => {
        const flyer = permanent("Dragon Whelp");
        const aura = enchant("Earthbind", flyer);
        moveTestCard(aura, caster.graveyard);
        passPriorityRound();
        expect(flyer.damageTaken).toBe(2);
        expect(flyer.hasKeyword(Keyword.Flying)).toBe(true);
    });
});

describe("Earthquake", () => {
    beforeEach(() => startMainPhase());

    test("pays the announced X and damages each player and each creature without flying on resolution", () => {
        const giant = permanent("Hill Giant");
        const ogre = permanent("Gray Ogre", opponent);
        const whelp = permanent("Dragon Whelp", opponent);
        const jumping = permanent("Earth Elemental");
        caster.manaPool[ManaColour.R] = 1;
        caster.manaPool[ManaColour.G] = 2;
        new PlayerActions.PlayCard(inHand("Earthquake")).perform(caster);
        expect(game.pendingSpellXChoice.max).toBe(2);
        game.pendingSpellXChoice.submit(caster, 2);
        expect(caster.manaPool.every(amount => amount === 0)).toBe(true);
        expect(game.stack.spellCast(opponent, inHand("Jump", opponent), [jumping])).toBe(true);
        passPriorityRound();
        passPriorityRound();
        expect([caster.life, opponent.life]).toEqual([18, 18]);
        expect(giant.damageTaken).toBe(2);
        expect(opponent.graveyard.objects.map(object => object.card)).toContain(ogre.card);
        expect([whelp.damageTaken, jumping.damageTaken]).toEqual([0, 0]);
    });

    test("X of zero deals no damage", () => {
        const giant = permanent("Hill Giant");
        expect(game.stack.spellCast(caster, inHand("Earthquake"), [], 0)).toBe(true);
        passPriorityRound();
        expect([caster.life, opponent.life, giant.damageTaken]).toEqual([20, 20, 0]);
    });
});

describe("Fireball", () => {
    beforeEach(() => startMainPhase());

    test("pays {7}{R} for X of five and three targets, then deals one to each simultaneously", () => {
        const giant = permanent("Hill Giant");
        const ogre = permanent("Gray Ogre", opponent);
        const mountain = permanent("Mountain");
        caster.manaPool[ManaColour.G] = 7;
        new PlayerActions.PlayCard(inHand("Fireball")).perform(caster);
        game.pendingSpellXChoice.submit(caster, 5);
        const counts = game.pendingTargetCountChoice;
        expect(counts.max).toBe(3);
        counts.submit(caster, 4);
        expect(game.pendingTargetCountChoice).toBe(counts);
        counts.submit(caster, 3);
        const targets = game.pendingTargeter;
        for (const invalid of [[giant, giant, opponent], [mountain, giant, opponent], [giant, opponent]]) {
            targets.onTargeted(invalid);
            expect(game.pendingTargeter).toBe(targets);
        }
        targets.onTargeted([giant, ogre, opponent]);
        expect(mountain.tapped).toBe(true);
        expect(caster.manaPool[ManaColour.G]).toBe(0);
        expect(ManaUtility.getManaValue((game.stack.objects[0] as Spell).cost)).toBe(6);
        passPriorityRound();
        expect([giant.damageTaken, ogre.damageTaken, opponent.life]).toEqual([1, 1, 19]);
        const batches = gameEventManager.records.batchesThisTurn.filter(batch => batch.some(e => e.type === GameRecordType.DamageDealt));
        expect(batches.map(batch => batch.length)).toEqual([3]);
    });

    test("divides damage among the targets still legal after Unsummon", () => {
        const ogre = permanent("Gray Ogre", opponent);
        expect(game.stack.spellCast(caster, inHand("Fireball"), [ogre, opponent], 5)).toBe(true);
        expect(game.stack.spellCast(opponent, inHand("Unsummon", opponent), [ogre])).toBe(true);
        passPriorityRound();
        passPriorityRound();
        expect(opponent.life).toBe(15);
        expect(opponent.hand.objects.map(object => object.card)).toContain(ogre.card);
    });

    test("a nonzero X can be paid with zero targets", () => {
        caster.manaPool[ManaColour.R] = 4;
        const fireball = inHand("Fireball");
        new PlayerActions.PlayCard(fireball).perform(caster);
        game.pendingSpellXChoice.submit(caster, 3);
        game.pendingTargetCountChoice.submit(caster, 0);
        expect(caster.manaPool[ManaColour.R]).toBe(0);
        expect(game.stack.objects[0]).toMatchObject({ chosenX: 3, targets: [] });
        passPriorityRound();
        expect(caster.graveyard.objects.map(object => object.card)).toContain(fireball.card);
        expect(gameEventManager.records.thisTurn(GameRecordType.DamageDealt)).toEqual([]);
    });

    test.each([0, 1])("two targets with X of %i take no damage", x => {
        caster.manaPool[ManaColour.R] = x + 2;
        new PlayerActions.PlayCard(inHand("Fireball")).perform(caster);
        game.pendingSpellXChoice.submit(caster, x);
        game.pendingTargetCountChoice.submit(caster, 2);
        game.pendingTargeter.onTargeted([caster, opponent]);
        expect(caster.manaPool[ManaColour.R]).toBe(0);
        passPriorityRound();
        expect(gameEventManager.records.thisTurn(GameRecordType.DamageDealt)).toEqual([]);
    });

    test("one target takes all of X at the base cost", () => {
        caster.manaPool[ManaColour.R] = 4;
        new PlayerActions.PlayCard(inHand("Fireball")).perform(caster);
        game.pendingSpellXChoice.submit(caster, 3);
        expect(game.pendingTargetCountChoice.max).toBe(1);
        game.pendingTargetCountChoice.submit(caster, 1);
        game.pendingTargeter.onTargeted([opponent]);
        expect(caster.manaPool[ManaColour.R]).toBe(0);
        passPriorityRound();
        expect(opponent.life).toBe(17);
    });
});

test("Ironclaw Orcs can block only attackers whose current power is below two", () => {
    const attacker = permanent("Gray Ogre");
    const orcs = permanent("Ironclaw Orcs", opponent);
    const other = permanent("Gray Ogre", opponent);
    startMainPhase();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerActions.DeclareAttacker(attacker).perform(caster, [opponent]);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
    expect(CombatManager.canBlockAttacker(orcs, attacker)).toBe(false);
    expect(CombatManager.canBlockAttacker(other, attacker)).toBe(true);
    attacker.power = 1;
    new PlayerActions.DeclareBlocker(orcs).perform(opponent, [attacker]);
    expect(CombatManager.blockingCreatures.get(orcs)).toEqual(new Set([attacker]));
    expect(CombatManager.canConfirmBlocks()).toBe(true);
    attacker.power = 3;
    expect(CombatManager.canConfirmBlocks()).toBe(false);
});

describe("Stone Giant", () => {
    let giant: Permanent;
    let creature: Permanent;

    beforeEach(() => {
        giant = permanent("Stone Giant");
        creature = permanent("Gray Ogre");
        startMainPhase();
    });

    function activate() {
        playerActionManager.getCardActions(giant, caster)[0].perform(caster);
        game.pendingTargeter.onTargeted([creature]);
        expect(giant.tapped).toBe(true);
    }

    test("uses the Giant's current power and the activating player's creatures", () => {
        const targeter = giant.abilities[0].targeter;
        expect(targeter.canTarget(permanent("Gray Ogre", opponent))).toBe(false);
        expect(targeter.canTarget(permanent("Hill Giant"))).toBe(false);
        expect(targeter.canTarget(giant)).toBe(false);
        giant.power = 5;
        expect(targeter.canTarget(giant)).toBe(true);
        activate();
        giant.controller = opponent;
        passPriorityRound();
        expect(creature.hasKeyword(Keyword.Flying)).toBe(true);
        creature.toughness = 6;
        creature.controller = opponent;
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(caster.graveyard.objects.map(object => object.card)).toContain(creature.card);
    });

    test.each(["power", "toughness", "controller"])("rechecks %s on resolution before granting flying or scheduling destruction", change => {
        activate();
        if (change === "power") giant.power = 2;
        if (change === "toughness") creature.toughness = 3;
        if (change === "controller") creature.controller = opponent;
        passPriorityRound();
        expect(creature.hasKeyword(Keyword.Flying)).toBe(false);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(0);
    });

    test("uses the departed Giant's last known power and leaves a returned target alone", () => {
        creature.toughness = 3;
        giant.power = 4;
        activate();
        moveTestCard(giant, caster.graveyard);
        passPriorityRound();
        expect(creature.hasKeyword(Keyword.Flying)).toBe(true);
        const returned = moveTestCard(moveTestCard(creature, caster.hand), caster.battlefield);
        expect(returned.hasKeyword(Keyword.Flying)).toBe(false);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(caster.battlefield.objects).toContain(returned);
    });

    test("activating during the end step grants flying until cleanup and destroys at the following end step", () => {
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        activate();
        passPriorityRound();
        expect(creature.hasKeyword(Keyword.Flying)).toBe(true);
        expect(game.stack.objects).toHaveLength(0);
        stockLibrary(opponent);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        expect(creature.hasKeyword(Keyword.Flying)).toBe(false);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(caster.graveyard.objects.map(object => object.card)).toContain(creature.card);
    });
});

describe("False Orders", () => {
    test("removes a sole blocker and lets the caster move it to a flyer even while tapped", () => {
        const ogre = permanent("Gray Ogre");
        const flyer = permanent("Dragon Whelp");
        const blocker = permanent("Hill Giant", opponent);
        const land = permanent("Mountain", opponent);
        const spell = inHand("False Orders");
        startMainPhase();
        game.infiniteMana = true;
        declareAttackers(ogre, flyer);
        expect(playerActionManager.getCardActions(spell, caster)).toEqual([]);
        passPriorityRound();
        new PlayerActions.DeclareBlocker(blocker).perform(opponent, [ogre]);
        gameEventManager.addEvent(new GameEvent_Advance(opponent));
        blocker.tapped = true;
        caster.manaPool[ManaColour.R] = 1;
        game.infiniteMana = false;
        new PlayerActions.PlayCard(spell).perform(caster);
        expect(game.pendingTargeter.validateTargets([ogre])).toBe(false);
        expect(game.pendingTargeter.validateTargets([land])).toBe(false);
        game.pendingTargeter.onTargeted([blocker]);
        expect(caster.manaPool[ManaColour.R]).toBe(0);
        passPriorityRound();
        const choice = game.pendingResolutionChoice;
        expect(choice.options).toEqual([ogre, flyer]);
        expect(CombatManager.isUnblocked(ogre)).toBe(true);
        expect(CombatManager.isBlocking(blocker)).toBe(false);
        choice.submit(caster, [flyer]);
        expect([...CombatManager.blockRelationships()]).toEqual([[blocker, flyer]]);
        expect(gameEventManager.records.thisTurn(GameRecordType.BecomesBlockedBy).map(event => event.attacker)).toEqual([ogre, flyer]);
        passPriorityRound();
        expect(opponent.life).toBe(18);
        expect(flyer.retired).toBe(true);
        expect(blocker.damageTaken).toBe(2);
    });

    test("removing the last of two blockers leaves the attacker blocked even if the first blocker left", () => {
        const attacker = permanent("Hill Giant");
        const first = permanent("Gray Ogre", opponent);
        const second = permanent("Gray Ogre", opponent);
        startMainPhase();
        declareAttackers(attacker);
        passPriorityRound();
        for (const creature of [first, second])
            new PlayerActions.DeclareBlocker(creature).perform(opponent, [attacker]);
        gameEventManager.addEvent(new GameEvent_Advance(opponent));
        moveTestCard(first, opponent.hand);
        expect(game.stack.spellCast(opponent, inHand("False Orders", opponent), [second])).toBe(true);
        passPriorityRound();
        expect(game.pendingResolutionChoice.player).toBe(opponent);
        game.pendingResolutionChoice.submit(opponent, []);
        expect(CombatManager.isBlocked(attacker)).toBe(true);
        expect([...CombatManager.blockRelationships()]).toEqual([]);
        passPriorityRound();
        expect(opponent.life).toBe(20);
    });

    test("can choose a creature that never blocked, and rechecks its controller at resolution", () => {
        const attacker = permanent("Gray Ogre");
        const bystander = permanent("Gray Ogre", opponent);
        startMainPhase();
        declareAttackers(attacker);
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_Advance(opponent));
        expect(game.stack.spellCast(caster, inHand("False Orders"), [bystander])).toBe(true);
        bystander.controller = caster;
        passPriorityRound();
        expect(game.pendingResolutionChoice).toBeNull();
        expect(CombatManager.isUnblocked(attacker)).toBe(true);
    });
});

describe("Raging River", () => {
    test("triggers once per attack and lets the attacker choose after seeing the defender’s piles", () => {
        const river = permanent("Raging River");
        permanent("Raging River", opponent);
        const one = permanent("Gray Ogre");
        const two = permanent("Hill Giant");
        const left = permanent("Mons's Goblin Raiders", opponent);
        const right = permanent("Goblin Balloon Brigade", opponent);
        const flying = permanent("Dragon Whelp", opponent);
        permanent("Mountain", opponent);
        startMainPhase();
        declareAttackers(one, two);
        expect(game.stack.objects).toHaveLength(1);
        moveTestCard(river, caster.graveyard);
        const tapped = permanent("Gray Ogre", opponent);
        tapped.tapped = true;
        passPriorityRound();
        const piles = game.pendingResolutionChoice;
        expect(piles.player).toBe(opponent);
        expect(piles.options).toEqual([left, right, tapped]);
        piles.preview([right]);
        expect([...CombatManager.labels]).toEqual([new Map([[left, "Right"], [right, "Left"], [tapped, "Right"]])]);
        piles.submit(opponent, [left]);
        const routes = game.pendingResolutionChoice;
        expect(routes.player).toBe(caster);
        expect(routes.options).toEqual([one, two]);
        expect(routes).toMatchObject({ earlierChoices: [
            { label: "Left", cards: [left] }, { label: "Right", cards: [right, tapped] },
        ] });
        routes.submit(caster, [one]);
        routes.preview([]);
        piles.preview([]);
        expect([...CombatManager.labels]).toEqual([
            new Map([[left, "Left"], [right, "Right"], [tapped, "Right"]]),
            new Map([[one, "Left"], [two, "Right"]]),
        ]);
        passPriorityRound();
        expect(CombatManager.potentialBlockTargetsFor(left)).toEqual([one]);
        expect(CombatManager.potentialBlockTargetsFor(right)).toEqual([two]);
        expect(CombatManager.potentialBlockTargetsFor(flying)).toEqual([one, two]);
        expect(CombatManager.potentialBlockTargetsFor(permanent("Gray Ogre", opponent))).toEqual([]);
        const flight = right.grantAbility({ keyword: Keyword.Flying, parts: {} }, right);
        expect(CombatManager.potentialBlockTargetsFor(right)).toEqual([one, two]);
        flight.revoke();
        expect(CombatManager.potentialBlockTargetsFor(right)).toEqual([two]);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.SecondMain));
        expect([...CombatManager.labels]).toEqual([]);
        expect(gameEventManager.checkEvent(new GameEvent_DeclareBlocker(right, one))).toBe(true);
    });

    test("each copy resolves separately and both restrictions apply, even with empty piles", () => {
        permanent("Raging River");
        permanent("Raging River");
        const attacker = permanent("Gray Ogre");
        const blocker = permanent("Hill Giant", opponent);
        startMainPhase();
        declareAttackers(attacker);
        expect(game.stack.objects).toHaveLength(2);
        passPriorityRound();
        game.pendingResolutionChoice.submit(opponent, []);
        game.pendingResolutionChoice.submit(caster, [attacker]);
        expect(CombatManager.canBlockAttacker(blocker, attacker)).toBe(false);
        passPriorityRound();
        game.pendingResolutionChoice.submit(opponent, []);
        game.pendingResolutionChoice.submit(caster, []);
        expect(CombatManager.canBlockAttacker(blocker, attacker)).toBe(false);
    });

    test("applies only to creatures attacking as the trigger resolves", () => {
        permanent("Raging River");
        const declared = permanent("Gray Ogre");
        const beforeResolution = permanent("Hill Giant");
        const afterResolution = permanent("Mons's Goblin Raiders");
        const blocker = permanent("Gray Ogre", opponent);
        startMainPhase();
        declareAttackers(declared);
        moveTestCard(declared, caster.hand);
        CombatManager.attackingCreatures.set(beforeResolution, opponent);
        passPriorityRound();
        game.pendingResolutionChoice.submit(opponent, [blocker]);
        expect(game.pendingResolutionChoice.options).toEqual([beforeResolution]);
        game.pendingResolutionChoice.submit(caster, []);
        CombatManager.attackingCreatures.set(afterResolution, opponent);
        expect(CombatManager.potentialBlockTargetsFor(blocker)).toEqual([afterResolution]);
    });
});

test("Firebreathing's controller can pump the enchanted creature across the battlefield", () => {
    startMainPhase();
    const creature = permanent("Hill Giant", opponent);
    const aura = enchant("Firebreathing", creature);
    caster.manaPool[ManaColour.R] = 1;
    playerActionManager.getCardActions(aura, caster)[0].perform(caster);
    passPriorityRound();
    expect(caster.manaPool[ManaColour.R]).toBe(0);
    expect(creature).toMatchObject({ power: 4, toughness: 3 });
    gameEventManager.addEvent(new GameEvent_Cleanup(caster));
    expect(creature.power).toBe(3);
});

test("Flashfires destroys Plains on both sides and leaves other lands in play", () => {
    startMainPhase();
    const first = permanent("Plains");
    const second = permanent("Plains", opponent);
    const mountain = permanent("Mountain", opponent);
    expect(game.stack.spellCast(caster, inHand("Flashfires"))).toBe(true);
    passPriorityRound();
    expect(caster.graveyard.objects.map(card => card.card)).toContain(first.card);
    expect(opponent.graveyard.objects.map(card => card.card)).toEqual([second.card]);
    expect(opponent.battlefield.objects).toEqual([mountain]);
});

test("Goblin Balloon Brigade spends red mana to fly until cleanup", () => {
    startMainPhase();
    const goblin = permanent("Goblin Balloon Brigade");
    expect(goblin.hasKeyword(Keyword.Flying)).toBe(false);
    caster.manaPool[ManaColour.R] = 1;
    playerActionManager.getCardActions(goblin, caster)[0].perform(caster);
    passPriorityRound();
    expect(caster.manaPool[ManaColour.R]).toBe(0);
    expect(goblin.hasKeyword(Keyword.Flying)).toBe(true);
    gameEventManager.addEvent(new GameEvent_Cleanup(caster));
    expect(goblin.hasKeyword(Keyword.Flying)).toBe(false);
});

test("Goblin King gives every other Goblin +1/+1 and mountainwalk", () => {
    startMainPhase();
    const king = permanent("Goblin King");
    const ally = permanent("Goblin Balloon Brigade");
    const enemy = permanent("Mons's Goblin Raiders", opponent);
    for (const goblin of [ally, enemy]) {
        expect(goblin).toMatchObject({ power: 2, toughness: 2 });
        expect(AbilityPart_Landwalk.hasLandwalk(goblin, BasicLandType.Mountain)).toBe(true);
    }
    expect(king).toMatchObject({ power: 2, toughness: 2 });
    expect(AbilityPart_Landwalk.hasLandwalk(king, BasicLandType.Mountain)).toBe(false);
    moveTestCard(king, caster.graveyard);
    expect(enemy).toMatchObject({ power: 1, toughness: 1 });
    expect(AbilityPart_Landwalk.hasLandwalk(enemy, BasicLandType.Mountain)).toBe(false);
});

test.each([
    { name: "Granite Gargoyle", keyword: Keyword.Flying, power: 2, toughness: 3 },
    { name: "Shivan Dragon", keyword: Keyword.Flying, power: 6, toughness: 5 },
    { name: "Wall of Fire", keyword: Keyword.Defender, power: 1, toughness: 5 },
])("$name spends one red mana to pump the appropriate stat until cleanup", ({ name, keyword, power, toughness }) => {
    startMainPhase();
    const creature = permanent(name);
    const base = { power: creature.power, toughness: creature.toughness };
    expect(creature.hasKeyword(keyword)).toBe(true);
    caster.manaPool[ManaColour.R] = 1;
    playerActionManager.getCardActions(creature, caster)[0].perform(caster);
    expect(caster.manaPool[ManaColour.R]).toBe(0);
    passPriorityRound();
    expect(creature).toMatchObject({ power, toughness });
    gameEventManager.addEvent(new GameEvent_Cleanup(caster));
    expect(creature).toMatchObject(base);
});

test("Keldon Warlord counts only its controller's non-Wall creatures, including itself in play", () => {
    startMainPhase();
    const ogre = permanent("Gray Ogre");
    permanent("Wall of Fire");
    permanent("Gray Ogre", opponent);
    const card = inHand("Keldon Warlord");
    expect(card).toMatchObject({ power: 1, toughness: 1 });
    const warlord = moveTestCard(card, caster.battlefield);
    expect(warlord).toMatchObject({ power: 2, toughness: 2 });
    moveTestCard(ogre, caster.graveyard);
    expect(warlord).toMatchObject({ power: 1, toughness: 1 });
});

test("Lightning Bolt deals three damage to either a player or a creature", () => {
    startMainPhase();
    const creature = permanent("Earth Elemental", opponent);
    const land = permanent("Plains", opponent);
    const bolt = inHand("Lightning Bolt");
    expect(game.stack.spellCast(caster, bolt, [land])).toBe(false);
    expect(game.stack.spellCast(caster, bolt, [creature])).toBe(true);
    passPriorityRound();
    expect(creature.damageTaken).toBe(3);
    expect(game.stack.spellCast(caster, inHand("Lightning Bolt"), [opponent])).toBe(true);
    passPriorityRound();
    expect(opponent.life).toBe(17);
});

test("Orcish Artillery deals its backlash to the activating player even if it changes sides", () => {
    const artillery = permanent("Orcish Artillery");
    startMainPhase();
    playerActionManager.getCardActions(artillery, caster)[0].perform(caster);
    game.pendingTargeter.onTargeted([opponent]);
    expect(artillery.tapped).toBe(true);
    artillery.controller = opponent;
    passPriorityRound();
    expect([opponent.life, caster.life]).toEqual([18, 17]);
});

describe("Orcish Oriflamme", () => {
    test("costs {3}{R} and boosts only its controller's attackers through combat damage", () => {
        const blocked = permanent("Gray Ogre");
        const unblocked = permanent("Mons's Goblin Raiders");
        const idle = permanent("Gray Ogre");
        const blocker = permanent("Wall of Stone", opponent);
        permanent("Orcish Oriflamme", opponent);
        startMainPhase();
        const oriflamme = inHand("Orcish Oriflamme");
        caster.manaPool[ManaColour.Colourless] = 4;
        expect(playerActionManager.getCardActions(oriflamme, caster)).toHaveLength(0);
        caster.manaPool[ManaColour.Colourless] = 3;
        caster.manaPool[ManaColour.R] = 1;
        new PlayerActions.PlayCard(oriflamme).perform(caster);
        passPriorityRound();
        expect(caster.manaPool.every(amount => amount === 0)).toBe(true);
        expect(blocked.power).toBe(2);

        declareAttackers(blocked, unblocked);
        expect(game.stack.objects).toHaveLength(0);
        expect([blocked.power, unblocked.power, idle.power]).toEqual([3, 2, 2]);
        passPriorityRound();
        new PlayerActions.DeclareBlocker(blocker).perform(opponent, [blocked]);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));
        expect(blocker.damageTaken).toBe(3);
        expect(opponent.life).toBe(18);
        expect(blocked).toMatchObject({ power: 3, toughness: 2, damageTaken: 0 });
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.SecondMain));
        expect([blocked.power, unblocked.power]).toEqual([2, 1]);
    });

    test("copies stack and update immediately when one changes control or leaves play", () => {
        const first = permanent("Orcish Oriflamme");
        const second = permanent("Orcish Oriflamme", opponent);
        const attacker = permanent("Gray Ogre");
        startMainPhase();
        declareAttackers(attacker);
        expect(attacker.power).toBe(3);
        second.controller = caster;
        expect(attacker.power).toBe(4);
        moveTestCard(first, caster.graveyard);
        expect(attacker.power).toBe(3);
        second.controller = opponent;
        expect(attacker.power).toBe(2);
    });
});

describe("Power Surge", () => {
    test("casts for {R}{R} and damages the upkeep player using the count before untapping", () => {
        startMainPhase();
        const surge = inHand("Power Surge");
        caster.manaPool[ManaColour.R] = 1;
        caster.manaPool[ManaColour.Colourless] = 1;
        expect(playerActionManager.getCardActions(surge, caster)).toHaveLength(0);
        caster.manaPool[ManaColour.Colourless] = 0;
        caster.manaPool[ManaColour.R] = 2;
        new PlayerActions.PlayCard(surge).perform(caster);
        passPriorityRound();
        const [source] = caster.battlefield.objects;
        expect(caster.manaPool[ManaColour.R]).toBe(0);
        const forest = permanent("Forest", opponent);
        const mountain = permanent("Mountain", opponent);
        const island = permanent("Island", opponent);
        island.tapped = true;
        permanent("Swamp");
        permanent("Gray Ogre", opponent);

        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        expect(island.tapped).toBe(false);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects).toHaveLength(1);
        expect(opponent.life).toBe(20);
        gameEventManager.addEvent(new GameEvent_TapCard(forest));
        moveTestCard(mountain, opponent.hand);
        moveTestCard(source, caster.graveyard);
        passPriorityRound();
        expect([opponent.life, caster.life]).toEqual([18, 20]);
        expect(gameEventManager.records.thisTurn(GameRecordType.DamageDealt)).toMatchObject([
            { source, recipient: opponent, amount: 2 },
        ]);
    });

    test("can damage its own controller even when it entered after the turn started", () => {
        const land = permanent("Mountain");
        startTestGame();
        moveTestCard(land, caster.hand);
        permanent("Power Surge");
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        passPriorityRound();
        expect([caster.life, opponent.life]).toEqual([19, 20]);
    });

    test("triggers for zero untapped lands and deals no damage", () => {
        permanent("Mountain").tapped = true;
        permanent("Power Surge");
        startTestGame();
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(caster.life).toBe(20);
        expect(gameEventManager.records.thisTurn(GameRecordType.DamageDealt)).toEqual([]);
    });
});

test.each([0, 1])("Red Elemental Blast mode %i accepts only blue targets of the chosen kind", mode => {
    startMainPhase();
    const blue = permanent("Air Elemental", opponent);
    const red = permanent("Gray Ogre", opponent);
    const blueCard = inHand("Air Elemental", opponent);
    expect(game.stack.spellCast(opponent, blueCard)).toBe(true);
    expect(game.stack.spellCast(opponent, inHand("Gray Ogre", opponent))).toBe(true);
    const [blueSpell, redSpell] = game.stack.objects;
    const blast = inHand("Red Elemental Blast");
    caster.manaPool[ManaColour.R] = 1;
    playerActionManager.getCardActions(blast, caster)[0].perform(caster);
    game.pendingSpellModeChoice.submit(caster, mode);
    const picker = game.pendingTargeter;
    expect(picker.validateTargets([mode === 0 ? redSpell : red])).toBe(false);
    expect(picker.validateTargets([mode === 0 ? blue : blueSpell])).toBe(false);
    picker.onTargeted([mode === 0 ? blueSpell : blue]);
    passPriorityRound();
    expect(opponent.graveyard.objects.map(object => object.card)).toEqual([mode === 0 ? blueCard.card : blue.card]);
    expect(caster.manaPool[ManaColour.R]).toBe(0);
});

describe("Wheel of Fortune", () => {
    test("casts for {2}{R}, discards all hands together, then draws seven per player in turn order", () => {
        startMainPhase();
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        stockLibrary(opponent);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));
        const keptGrave = addTestCard(def("Mountain"), caster, caster.graveyard);
        const oldCard = inHand("Gray Ogre");
        const wheel = inHand("Wheel of Fortune", opponent);
        opponent.manaPool[ManaColour.Colourless] = 3;
        expect(playerActionManager.canPayForSpell(wheel, opponent)).toBe(false);
        opponent.manaPool[ManaColour.Colourless] = 2;
        opponent.manaPool[ManaColour.R] = 1;
        new PlayerActions.PlayCard(wheel).perform(opponent);
        const [spell] = game.stack.objects;
        expect(spell).toMatchObject({ card: wheel.card });
        expect(opponent.manaPool.every(amount => amount === 0)).toBe(true);
        const lateCard = inHand("Lightning Bolt");
        const discarded = game.players.flatMap(player => player.hand.objects);
        const libraries = game.players.map(player => stockLibrary(player, 8).map(card => card.card));
        const batches: GameEvent_DiscardCard[][] = [];
        gameEventManager.records.onBatch(records => {
            const discards = records.flatMap(record => record.type === GameRecordType.ZoneChanged
                && record.cause instanceof GameEvent_DiscardCard ? [record.cause] : []);
            if (discards.length) batches.push(discards);
        });
        const draws: Player[] = [];
        gameEventManager.onGamePerformed<GameEvent_DrawCard>(GameEventType.DrawCard, draw => {
            expect(spell.zone).toBe(game.stack);
            expect(batches).toHaveLength(1);
            draws.push(draw.player);
        });

        passPriorityRound();
        expect(batches.map(batch => batch.map(event => event.cardObject))).toEqual([discarded]);
        expect(draws.map(player => player.id)).toEqual([...Array(7).fill(opponent.id), ...Array(7).fill(caster.id)]);
        for (const player of game.players) {
            expect(player.hand.objects.map(card => card.card)).toEqual(libraries[player.id].slice(1).reverse());
            expect(player.library.objects.map(card => card.card)).toEqual(libraries[player.id].slice(0, 1));
        }
        expect(caster.graveyard.objects.map(card => card.card)).toEqual([keptGrave.card, oldCard.card, lateCard.card]);
        expect(opponent.graveyard.objects.at(-1).card).toBe(wheel.card);
    });

    test("waits for the graveyard order before either player draws", () => {
        startMainPhase();
        gameEventManager.manualGraveyardOrdering = true;
        const ogre = inHand("Gray Ogre", opponent);
        const bolt = inHand("Lightning Bolt", opponent);
        stockLibrary(caster, 7);
        stockLibrary(opponent, 7);
        expect(game.stack.spellCast(caster, inHand("Wheel of Fortune"))).toBe(true);
        passPriorityRound();
        chooseEarliestTimestamps(opponent, ogre);
        const order = game.pendingResolutionChoice;
        expect(order?.sourceName).toBe("Graveyard order");
        expect(game.players.map(player => player.library.objects.length)).toEqual([7, 7]);
        order.submit(opponent, [order.options.find(option => option.card === bolt.card)]);
        expect(opponent.graveyard.objects.map(card => card.card)).toEqual([bolt.card, ogre.card]);
        expect(game.players.map(player => player.hand.objects.length)).toEqual([7, 7]);
    });

    test.each([[7, 7], [3, 7], [7, 0], [0, 3]])("empty hands still draw from libraries of %i and %i cards", (first, second) => {
        startMainPhase();
        stockLibrary(caster, first);
        stockLibrary(opponent, second);
        const wheel = inHand("Wheel of Fortune");
        const losses: Player[][] = [];
        gameEventManager.records.onBatch(records => {
            const lost = records.filter(record => record.type === GameRecordType.PlayerLost);
            if (lost.length) {
                expect(caster.graveyard.objects.at(-1).card).toBe(wheel.card);
                expect(game.players.map(player => player.hand.objects.length)).toEqual([first, second]);
                losses.push(lost.map(record => record.player));
            }
        });
        expect(game.stack.spellCast(caster, wheel)).toBe(true);
        passPriorityRound();
        expect(game.players.map(player => player.hand.objects.length)).toEqual([first, second]);
        const expected = game.players.filter((_, i) => [first, second][i] < 7);
        expect(losses).toEqual(expected.length ? [expected] : []);
        for (const player of game.players)
            expect(player.lossReason).toBe(expected.includes(player) ? GameLossReason.EmptyLibrary : undefined);
    });
});

describe("Two-Headed Giant of Foriys", () => {
    test("casts for {4}{R}, blocks two of three attackers, and divides four damage between them", () => {
        const raiders = permanent("Mons's Goblin Raiders", opponent);
        const bears = permanent("Grizzly Bears", opponent);
        const ogre = permanent("Gray Ogre", opponent);
        startMainPhase();
        const card = inHand("Two-Headed Giant of Foriys");
        caster.manaPool[ManaColour.Colourless] = 5;
        expect(playerActionManager.canPayForSpell(card, caster)).toBe(false);
        caster.manaPool[ManaColour.Colourless] = 4;
        caster.manaPool[ManaColour.R] = 1;
        new PlayerActions.PlayCard(card).perform(caster);
        passPriorityRound();
        const [giant] = caster.battlefield.objects;
        expect(giant).toMatchObject({ card: card.card, power: 4, toughness: 4 });
        expect(caster.manaPool.every(amount => amount === 0)).toBe(true);

        stockLibrary(opponent);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        for (const attacker of [raiders, bears, ogre])
            new PlayerActions.DeclareAttacker(attacker).perform(opponent, [caster]);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
        const block = new PlayerActions.DeclareBlocker(giant);
        block.perform(caster, [raiders]);
        expect(CombatManager.canConfirmBlocks()).toBe(true);
        block.perform(caster, [bears]);
        block.perform(caster, [ogre]);
        expect(CombatManager.blockingCreatures.get(giant)).toEqual(new Set([raiders, bears]));

        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.CombatDamage));
        const split = game.pendingCombatDamageChoice;
        expect(split).toMatchObject({ player: caster, source: giant, recipients: [raiders, bears], total: 4 });
        split.submit(caster, [1, 3]);
        expect(raiders.retired && bears.retired).toBe(true);
        expect(giant.damageTaken).toBe(3);
        expect([caster.life, opponent.life]).toEqual([18, 20]);
    });

    test("tramples over a blocker after assigning lethal damage", () => {
        const giant = permanent("Two-Headed Giant of Foriys");
        const bears = permanent("Grizzly Bears", opponent);
        startMainPhase();
        declareAttackers(giant);
        passPriorityRound();
        new PlayerActions.DeclareBlocker(bears).perform(opponent, [giant]);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.CombatDamage));
        const split = game.pendingCombatDamageChoice;
        expect(split.recipients).toEqual([bears, opponent]);
        expect(split.canAssign([1, 3])).toBe(false);
        split.submit(caster, [2, 2]);
        expect(bears.retired).toBe(true);
        expect(opponent.life).toBe(18);
    });
});

describe("Smoke", () => {
    test("casts for {R}{R} and lets each active player choose their one creature to untap", () => {
        startMainPhase();
        const smoke = inHand("Smoke");
        caster.manaPool[ManaColour.R] = 1;
        caster.manaPool[ManaColour.Colourless] = 1;
        expect(playerActionManager.getCardActions(smoke, caster)).toHaveLength(0);
        caster.manaPool[ManaColour.R] = 2;
        new PlayerActions.PlayCard(smoke).perform(caster);
        passPriorityRound();
        expect(caster.manaPool[ManaColour.R]).toBe(0);

        const mine = [permanent("Gray Ogre"), permanent("Dwarven Warriors")];
        const theirs = [permanent("Ironclaw Orcs", opponent), permanent("Gray Ogre", opponent)];
        const land = permanent("Mountain", opponent);
        for (const card of [...mine, ...theirs, land]) card.tapped = true;
        permanent("Shivan Dragon", opponent);
        stockLibrary(opponent);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        const choice = game.pendingResolutionChoice;
        expect(choice.player).toBe(opponent);
        expect(choice.options).toEqual(theirs);
        expect(game.currentStepIndex).toBe(StepIndex.Untap);
        expect(game.priorityPlayer).toBeNull();
        expect(game.advance(null)).toBe(false);
        choice.submit(caster, [theirs[1]]);
        choice.submit(opponent, []);
        choice.submit(opponent, [land]);
        expect(game.pendingResolutionChoice).toBe(choice);
        expect(land.tapped).toBe(true);
        choice.submit(opponent, [theirs[1]]);
        expect([land, ...theirs, ...mine].map(card => card.tapped)).toEqual([false, true, false, true, true]);

        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        expect(game.pendingResolutionChoice.options).toEqual(mine);
        game.pendingResolutionChoice.submit(caster, [mine[0]]);
        expect(mine.map(card => card.tapped)).toEqual([false, true]);
    });

    test("two copies give one choice, including animated artifacts, and Twiddle can untap the other creature", () => {
        startMainPhase();
        permanent("Smoke");
        permanent("Smoke", opponent);
        const prism = permanent("Celestial Prism", opponent);
        enchant("Animate Artifact", prism);
        const ogre = permanent("Gray Ogre", opponent);
        prism.tapped = ogre.tapped = true;
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        expect(game.pendingResolutionChoice.options).toEqual([prism, ogre]);
        game.pendingResolutionChoice.submit(opponent, [prism]);
        expect(game.pendingResolutionChoice).toBeNull();
        expect([prism.tapped, ogre.tapped]).toEqual([false, true]);

        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.spellCast(caster, inHand("Twiddle"), [ogre])).toBe(true);
        passPriorityRound();
        const choice = game.pendingOptionChoice;
        choice.submit(caster, choice.options.indexOf("Untap"));
        expect(ogre.tapped).toBe(false);
    });

    test("Paralyze leaves only one eligible creature and removing Smoke restores the normal untap", () => {
        startMainPhase();
        const smoke = permanent("Smoke");
        const locked = permanent("Gray Ogre", opponent);
        const free = permanent("Ironclaw Orcs", opponent);
        const paralyze = enchant("Paralyze", locked);
        passPriorityRound();
        free.tapped = true;
        stockLibrary(opponent);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        expect(game.pendingResolutionChoice).toBeNull();
        expect([locked.tapped, free.tapped]).toEqual([true, false]);

        moveTestCard(smoke, caster.graveyard);
        const first = permanent("Gray Ogre");
        const second = permanent("Dwarven Warriors");
        first.tapped = second.tapped = true;
        moveTestCard(paralyze, caster.graveyard);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        expect(game.pendingResolutionChoice).toBeNull();
        expect([first.tapped, second.tapped]).toEqual([false, false]);
    });
});

describe("Rock Hydra", () => {
    beforeEach(() => startMainPhase());

    function castHydra(x: number) {
        const card = inHand("Rock Hydra");
        caster.manaPool[ManaColour.R] = 2;
        caster.manaPool[ManaColour.Colourless] = x;
        new PlayerActions.PlayCard(card).perform(caster);
        expect(game.pendingSpellXChoice.max).toBe(x);
        game.pendingSpellXChoice.submit(caster, x);
        passPriorityRound();
        expect(caster.manaPool.every(amount => amount === 0)).toBe(true);
        return caster.battlefield.objects.find(object => object.card === card.card);
    }

    test("enters with the announced X counters and returns from the graveyard with none", () => {
        const hydra = castHydra(3);
        expect(hydra).toMatchObject({ power: 3, toughness: 3 });
        expect(hydra.counters.get(CounterKind.PlusOnePlusOne)).toBe(3);
        const entry = gameEventManager.records.thisTurn(GameRecordType.ZoneChanged).find(move => move.newObject === hydra);
        expect(entry.after).toMatchObject({ power: 3, toughness: 3 });
        expect(game.stack.objects).toHaveLength(0);
        const buried = moveTestCard(hydra, caster.graveyard);
        moveTestCard(buried, caster.battlefield);
        expect(caster.battlefield.objects).toHaveLength(0);
        expect(caster.graveyard.objects.map(object => object.card)).toContain(hydra.card);
        expect(castHydra(0)).toBeUndefined();
    });

    test("each head absorbs one damage; excess damage is dealt and the last head can be lethal", () => {
        const hydra = castHydra(3);
        const source = permanent("Gray Ogre", opponent);
        gameEventManager.addEvent(new GameEvent_DealDamage(source, hydra, 1));
        expect(hydra).toMatchObject({ power: 2, toughness: 2, damageTaken: 0 });
        expect(gameEventManager.records.thisTurn(GameRecordType.DamageDealt)).toHaveLength(0);
        gameEventManager.addEvent(new GameEvent_DealDamage(source, hydra, 3));
        expect(gameEventManager.records.thisTurn(GameRecordType.DamageDealt)).toMatchObject([{ recipient: hydra, amount: 1 }]);
        expect(caster.graveyard.objects.map(object => object.card)).toContain(hydra.card);
    });

    test("the controller can use the {R} shield before losing a head", () => {
        const hydra = castHydra(3);
        const bolt = inHand("Lightning Bolt", opponent);
        expect(game.stack.spellCast(opponent, bolt, [hydra])).toBe(true);
        caster.manaPool[ManaColour.R] = 1;
        playerActionManager.getCardActions(hydra, caster)[0].perform(caster);
        passPriorityRound();
        passPriorityRound();
        const choice = game.pendingDamagePreventionChoice;
        if (choice?.kind !== ResolutionChoiceKind.DamagePreventionOrder) throw new Error("Expected a prevention choice");
        expect(choice.player).toBe(caster);
        choice.submit(caster, choice.options.findIndex(label => label.includes("1-point shield")));
        expect(hydra).toMatchObject({ power: 1, toughness: 1, damageTaken: 0 });
        expect(gameEventManager.records.thisTurn(GameRecordType.DamageDealt)).toHaveLength(0);
    });

    test("can grow a head for {R}{R}{R} only during its controller's upkeep", () => {
        const hydra = castHydra(1);
        const actions = () => playerActionManager.getCardActions(hydra, caster);
        caster.manaPool[ManaColour.R] = 3;
        expect(actions()).toHaveLength(1);
        stockLibrary(opponent);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        gameEventManager.addEvent(new GameEvent_Advance(opponent));
        caster.manaPool[ManaColour.R] = 3;
        expect(actions()).toHaveLength(1);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        caster.manaPool[ManaColour.R] = 2;
        expect(actions()).toHaveLength(1);
        caster.manaPool[ManaColour.R] = 3;
        const grow = actions().find(action => action.label().startsWith("{R}{R}{R}"));
        grow.perform(caster);
        expect(caster.manaPool[ManaColour.R]).toBe(0);
        expect(hydra.power).toBe(1);
        passPriorityRound();
        expect(hydra).toMatchObject({ power: 2, toughness: 2 });
    });

    test("can lose one head and use Healing Salve for the remaining damage", () => {
        const hydra = castHydra(3);
        expect(game.stack.spellCast(caster, inHand("Healing Salve"), [hydra], 0, 1)).toBe(true);
        passPriorityRound();
        const source = permanent("Gray Ogre", opponent);
        gameEventManager.addEvent(new GameEvent_DealDamage(source, hydra, 3));
        const choose = (label: string) => {
            const choice = game.pendingDamagePreventionChoice;
            if (choice?.kind !== ResolutionChoiceKind.DamagePreventionOrder) throw new Error("Expected a prevention choice");
            choice.submit(caster, choice.options.findIndex(option => option.includes(label)));
        };
        choose("Remove a +1/+1 counter");
        choose("Healing Salve");
        expect(hydra).toMatchObject({ power: 2, damageTaken: 0 });
        gameEventManager.addEvent(new GameEvent_DealDamage(source, hydra, 1));
        choose("Healing Salve");
        expect(hydra).toMatchObject({ power: 2, damageTaken: 0 });
    });

    test("unpreventable damage still removes heads and leaves its paid shield available", () => {
        const hydra = castHydra(5);
        caster.manaPool[ManaColour.R] = 1;
        playerActionManager.getCardActions(hydra, caster)[0].perform(caster);
        passPriorityRound();
        const source = permanent("Gray Ogre", opponent);
        const hit = new GameEvent_DealDamage(source, hydra, 2);
        const unpreventable = (event: unknown) => event === hit;
        gameEventManager.onCheckRemovalOverride(unpreventable);
        try {
            expect(gameEventManager.checkEvent(hit)).toBe(true);
            expect(hydra.power).toBe(5);
            gameEventManager.addEvent(hit);
        } finally { gameEventManager.offCheckRemovalOverride(unpreventable); }
        expect(hydra).toMatchObject({ power: 3, toughness: 3, damageTaken: 2 });
        gameEventManager.addEvent(new GameEvent_DealDamage(source, hydra, 1));
        const choice = game.pendingDamagePreventionChoice;
        if (choice?.kind !== ResolutionChoiceKind.DamagePreventionOrder) throw new Error("Expected a prevention choice");
        choice.submit(caster, choice.options.findIndex(label => label.includes("1-point shield")));
        expect(hydra).toMatchObject({ power: 3, damageTaken: 2 });
    });
});

test("Sedge Troll gets a single +1/+1 bonus while its controller has any Swamps", () => {
    startMainPhase();
    const troll = permanent("Sedge Troll");
    permanent("Swamp", opponent);
    expect(troll).toMatchObject({ power: 2, toughness: 2 });
    const first = permanent("Swamp");
    const second = permanent("Swamp");
    expect(troll).toMatchObject({ power: 3, toughness: 3 });
    moveTestCard(first, caster.graveyard);
    expect(troll.power).toBe(3);
    moveTestCard(second, caster.graveyard);
    expect(troll).toMatchObject({ power: 2, toughness: 2 });
    troll.controller = opponent;
    expect(troll).toMatchObject({ power: 3, toughness: 3 });
});

test.each([
    { name: "Sedge Troll", colour: ManaColour.B },
    { name: "Uthden Troll", colour: ManaColour.R },
] as const)("$name can regenerate once per activation", ({ name, colour }) => {
    startMainPhase();
    const troll = permanent(name);
    caster.manaPool[colour] = 1;
    playerActionManager.getCardActions(troll, caster)[0].perform(caster);
    expect(caster.manaPool[colour]).toBe(0);
    passPriorityRound();
    gameEventManager.addEvent(new GameEvent_DestroyPermanent(troll));
    expect(troll.zone).toBe(caster.battlefield);
    expect(troll.tapped).toBe(true);
    gameEventManager.addEvent(new GameEvent_DestroyPermanent(troll));
    expect(caster.graveyard.objects.map(object => object.card)).toContain(troll.card);
});

test.each([
    { name: "Shatter", legal: "Celestial Prism", illegal: "Bad Moon" },
    { name: "Stone Rain", legal: "Mountain", illegal: "Wall of Stone" },
])("$name destroys only its specified permanent type", ({ name, legal, illegal }) => {
    startMainPhase();
    const target = permanent(legal, opponent);
    const wrongType = permanent(illegal);
    const spell = inHand(name);
    expect(game.stack.spellCast(caster, spell, [wrongType])).toBe(false);
    expect(game.stack.spellCast(caster, spell, [target])).toBe(true);
    passPriorityRound();
    expect(opponent.graveyard.objects.map(object => object.card)).toEqual([target.card]);
});

test("Tunnel destroys a Wall through its regeneration shield", () => {
    startMainPhase();
    const wall = permanent("Wall of Bone");
    caster.manaPool[ManaColour.B] = 1;
    playerActionManager.getCardActions(wall, caster)[0].perform(caster);
    passPriorityRound();
    const tunnel = inHand("Tunnel");
    expect(game.stack.spellCast(caster, tunnel, [permanent("Uthden Troll")])).toBe(false);
    expect(game.stack.spellCast(caster, tunnel, [wall])).toBe(true);
    passPriorityRound();
    expect(caster.graveyard.objects.map(object => object.card)).toContain(wall.card);
});

describe("Fork", () => {
    beforeEach(() => startMainPhase());

    test("casts for {R}{R}, copies the opponent's selected mode, and lets the copy be countered independently", () => {
        const fork = inHand("Fork");
        expect(fork.canPlay()).toBe(false);
        expect(game.stack.spellCast(opponent, inHand("Healing Salve", opponent), [opponent], 0, 0)).toBe(true);
        const [salve] = game.stack.objects as Spell[];
        caster.manaPool[ManaColour.R] = 2;
        new PlayerActions.PlayCard(fork).perform(caster);
        game.pendingTargeter.onTargeted([salve]);
        expect(caster.manaPool[ManaColour.R]).toBe(0);
        passPriorityRound();

        const choice = game.pendingTargeter;
        expect(choice.originalTargets).toEqual([opponent]);
        expect([caster, opponent].every(choice.canSelectTarget)).toBe(true);
        choice.onTargeted([caster], opponent);
        expect(game.pendingTargeter).toBe(choice);
        choice.onTargeted([caster], caster);
        const copy = game.stack.objects.at(-1) as Spell;
        expect(copy.owner).toBe(caster);
        expect(copy.controller).toBe(caster);
        expect(copy.colours).toEqual(new Set(["R"]));
        expect(copy.cost).toEqual(salve.cost);
        expect(copy.chosenMode).toBe(0);
        expect(copy.targets).toEqual([caster]);
        expect(salve.targets).toEqual([opponent]);
        expect(caster.graveyard.objects.map(card => card.card)).toEqual([fork.card]);

        expect(game.stack.spellCast(opponent, inHand("Blue Elemental Blast", opponent), [copy], 0, 0)).toBe(true);
        passPriorityRound();
        expect(game.stack.objects).toEqual([salve]);
        expect(caster.graveyard.objects.map(card => card.card)).toEqual([fork.card]);
        passPriorityRound();
        expect([caster.life, opponent.life]).toEqual([20, 23]);
    });

    test("a copied Fireball keeps X and its target count, and may keep an illegal target while changing another", () => {
        const ogre = permanent("Gray Ogre");
        expect(game.stack.spellCast(opponent, inHand("Fireball", opponent), [ogre, caster], 5)).toBe(true);
        const [fireball] = game.stack.objects as Spell[];
        expect(game.stack.spellCast(caster, inHand("Fork"), [fireball])).toBe(true);
        moveTestCard(ogre, caster.graveyard);
        passPriorityRound();

        const choice = game.pendingTargeter;
        expect(choice.originalTargets).toEqual([ogre, caster]);
        expect(choice.canSelectTarget(ogre)).toBe(false);
        for (const invalid of [[opponent], [opponent, opponent], [opponent, ogre]]) {
            choice.onTargeted(invalid, caster);
            expect(game.pendingTargeter).toBe(choice);
        }
        choice.onTargeted([ogre, opponent], caster);
        const copy = game.stack.objects.at(-1) as Spell;
        expect(copy.chosenX).toBe(5);
        expect(copy.cost).toEqual(fireball.cost);
        expect(fireball.targets).toEqual([ogre, caster]);
        passPriorityRound();
        expect(opponent.life).toBe(15);
        passPriorityRound();
        expect(caster.life).toBe(15);
    });

    test("a copied Counterspell can target the original Counterspell or the resolving Fork", () => {
        expect(game.stack.spellCast(caster, inHand("Lightning Bolt"), [opponent])).toBe(true);
        const [bolt] = game.stack.objects;
        expect(game.stack.spellCast(opponent, inHand("Counterspell", opponent), [bolt])).toBe(true);
        const counter = game.stack.objects.at(-1);
        expect(game.stack.spellCast(caster, inHand("Fork"), [counter])).toBe(true);
        const fork = game.stack.objects.at(-1);
        passPriorityRound();
        expect([bolt, counter, fork].every(game.pendingTargeter.canSelectTarget)).toBe(true);
        game.pendingTargeter.onTargeted([counter], caster);
        passPriorityRound();
        expect(game.stack.objects).toEqual([bolt]);
        passPriorityRound();
        expect(opponent.life).toBe(17);
    });

    test("uses the copy's colour when checking protection, including a colour word changed on Fork", () => {
        const ogre = permanent("Gray Ogre");
        const giant = permanent("Hill Giant");
        const alternative = permanent("Ironclaw Orcs");
        enchant("Red Ward", ogre);
        expect(game.stack.spellCast(opponent, inHand("Death Ward", opponent), [giant])).toBe(true);
        const [ward] = game.stack.objects;
        expect(game.stack.spellCast(caster, inHand("Fork"), [ward])).toBe(true);
        const firstFork = game.stack.objects.at(-1);
        expect(game.stack.spellCast(caster, inHand("Fork"), [ward])).toBe(true);
        passPriorityRound();
        expect([giant, alternative].every(game.pendingTargeter.canSelectTarget)).toBe(true);
        expect(game.pendingTargeter.canSelectTarget(ogre)).toBe(false);
        game.pendingTargeter.onTargeted([giant], caster);
        passPriorityRound();

        expect(game.stack.spellCast(opponent, inHand("Sleight of Mind", opponent), [firstFork])).toBe(true);
        passPriorityRound();
        game.pendingColourChoice.submit(opponent, "R");
        game.pendingColourChoice.submit(opponent, "G");
        passPriorityRound();
        expect(game.pendingTargeter.canSelectTarget(ogre)).toBe(true);
        game.pendingTargeter.onTargeted([ogre], caster);
        expect((game.stack.objects.at(-1) as Spell).colours).toEqual(new Set(["G"]));
    });

    test("a copied Raise Dead uses its controller's graveyard for replacement targets", () => {
        const oldTarget = addTestCard(def("Gray Ogre"), opponent, opponent.graveyard);
        const other = addTestCard(def("Hill Giant"), opponent, opponent.graveyard);
        const replacement = addTestCard(def("Ironclaw Orcs"), caster, caster.graveyard);
        expect(game.stack.spellCast(opponent, inHand("Raise Dead", opponent), [oldTarget])).toBe(true);
        expect(game.stack.spellCast(caster, inHand("Fork"), [game.stack.objects[0]])).toBe(true);
        passPriorityRound();
        const picker = game.pendingTargeter;
        expect(picker.validateTargets([oldTarget])).toBe(true);
        expect(picker.validateTargets([other])).toBe(false);
        picker.onTargeted([replacement], caster);
        passPriorityRound();
        expect(caster.hand.objects.map(card => card.card)).toContain(replacement.card);
        expect(opponent.graveyard.objects).toContain(oldTarget);
    });

    test("a zero-target Fireball is copied without opening a targeting choice", () => {
        expect(game.stack.spellCast(caster, inHand("Fireball"), [], 3)).toBe(true);
        const [fireball] = game.stack.objects;
        expect(game.stack.spellCast(caster, inHand("Fork"), [fireball])).toBe(true);
        passPriorityRound();
        expect(game.hasPendingPlayerInput).toBe(false);
        const copy = game.stack.objects.at(-1) as Spell;
        expect(copy.targets).toEqual([]);
        expect(copy.chosenX).toBe(3);
        expect(game.stack.objects).toHaveLength(2);
    });

    test("rejects permanent spells and produces no copy if its target leaves the stack", () => {
        expect(game.stack.spellCast(opponent, inHand("Gray Ogre", opponent))).toBe(true);
        const [creature] = game.stack.objects;
        const fork = inHand("Fork");
        expect(game.stack.spellCast(caster, fork, [creature])).toBe(false);
        expect(game.stack.spellCast(opponent, inHand("Counterspell", opponent), [creature])).toBe(true);
        const counter = game.stack.objects.at(-1) as Spell;
        expect(game.stack.spellCast(caster, fork, [counter])).toBe(true);
        moveTestCard(counter, opponent.graveyard);
        passPriorityRound();
        expect(game.stack.objects).toEqual([creature]);
        expect(gameEventManager.records.thisTurn(GameRecordType.SpellCopied)).toHaveLength(0);
    });
});

describe("Mana Flare and Manabarbs", () => {
    beforeEach(() => startMainPhase());

    function mixedManaLand() {
        return addTestCard({ ...def("Mountain"), subtypes: [], abilities: [{ isManaAbility: true, parts: {
            AbilityPart_Activate_Tap: {},
            AbilityPart_Effect_AddMana: { target: "THIS.controller", mana: "{R}{C}{C}" },
        } }] }, caster, caster.battlefield);
    }

    test("each Flare gives the tapping player one independent choice among the types actually produced", () => {
        permanent("Mana Flare", opponent);
        permanent("Mana Flare");
        const land = mixedManaLand();
        new PlayerActions.ActivateAbility(land, land.abilities[0]).perform(caster);
        const first = game.pendingOptionChoice;
        expect(first.options).toEqual(["{R}", "{C}"]);
        first.submit(opponent, 0);
        expect(game.pendingOptionChoice).toBe(first);
        first.submit(caster, 1);
        game.pendingOptionChoice.submit(caster, 0);
        expect(caster.manaPool).toEqual([0, 0, 0, 2, 0, 3]);
        expect(game.stack.objects).toHaveLength(0);
        expect(gameEventManager.records.thisTurn(GameRecordType.TappedForMana)).toHaveLength(1);
    });

    test("autopay can choose a Flare's colour to pay a spell with a single mixed-mana land", () => {
        permanent("Mana Flare", opponent);
        const land = mixedManaLand();
        const whelp = inHand("Dragon Whelp");
        expect(playerActionManager.canPayForSpell(whelp, caster)).toBe(true);
        new PlayerActions.PlayCard(whelp).perform(caster);
        expect(land.tapped).toBe(true);
        expect(caster.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        expect(game.hasPendingPlayerInput).toBe(false);
        passPriorityRound();
        expect(caster.battlefield.objects.map(object => object.card)).toContain(whelp.card);
    });

    test("Flare pays for the spell immediately and each tapped land puts one Manabarbs trigger above it", () => {
        const barbs = permanent("Manabarbs", opponent);
        permanent("Mana Flare", opponent);
        const lands = [permanent("Mountain"), permanent("Mountain"), permanent("Mountain")];
        const giant = inHand("Hill Giant");
        new PlayerActions.PlayCard(giant).perform(caster);
        expect(lands.filter(land => land.tapped)).toHaveLength(2);
        expect(game.stack.objects).toHaveLength(3);
        expect(caster.life).toBe(20);
        moveTestCard(barbs, opponent.graveyard);
        passPriorityRound();
        expect(caster.life).toBe(19);
        passPriorityRound();
        expect(caster.life).toBe(18);
        expect(opponent.life).toBe(20);
        expect(gameEventManager.records.thisTurn(GameRecordType.DamageDealt).map(hit => hit.source)).toEqual([barbs, barbs]);
        passPriorityRound();
        expect(caster.battlefield.objects.map(object => object.card)).toContain(giant.card);
    });

    test("tapping a land for another effect and tapping an artifact for mana leave both enchantments idle", () => {
        permanent("Manabarbs");
        permanent("Mana Flare");
        const land = permanent("Mountain");
        gameEventManager.addEvent(new GameEvent_TapCard(land));
        const lotus = permanent("Black Lotus");
        new PlayerActions.ActivateAbility(lotus, lotus.abilities[0]).perform(caster);
        game.pendingColourChoice.submit(caster, "R");
        expect(caster.manaPool[ManaColour.R]).toBe(3);
        expect(game.stack.objects).toHaveLength(0);
    });

    test("Drain Power transfers the opponent's Flare mana before the Manabarbs trigger resolves", () => {
        permanent("Mana Flare");
        permanent("Manabarbs");
        permanent("Island", opponent);
        expect(game.stack.spellCast(caster, inHand("Drain Power"), [opponent])).toBe(true);
        passPriorityRound();
        expect(caster.manaPool[ManaColour.U]).toBe(2);
        expect(opponent.manaPool[ManaColour.U]).toBe(0);
        expect(opponent.life).toBe(20);
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(opponent.life).toBe(19);
    });

    test("the X picker counts Flare mana exactly once per land", () => {
        permanent("Mana Flare");
        permanent("Mountain");
        permanent("Mountain");
        new PlayerActions.PlayCard(inHand("Fireball")).perform(caster);
        expect(game.pendingSpellXChoice.max).toBe(3);
    });

    test("Manabarbs also damages its controller, and a departed Flare stops adding mana", () => {
        const flare = permanent("Mana Flare");
        permanent("Manabarbs");
        const land = permanent("Mountain");
        moveTestCard(flare, caster.graveyard);
        new PlayerActions.ActivateAbility(land, land.abilities[0]).perform(caster);
        expect(caster.manaPool[ManaColour.R]).toBe(1);
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(caster.life).toBe(19);
    });
});
