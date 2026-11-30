import { AbilityPart_Landwalk } from "@engine/abilities/parts/AbilityPart_Landwalk";
import { PlayerActions } from "@engine/actions";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { CombatManager } from "@engine/CombatManager";
import { GameEvent_DeclareBlocker } from "@engine/events/GameEvent_CardInteractionChecks";
import { GameEvent_Advance,GameEvent_Cleanup,GameEvent_DestroyPermanent,GameEvent_GoToNextTurn,GameEvent_GoToStep,GameEvent_SacrificePermanent } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import type { Permanent } from "@engine/GameObject";
import { ManaColour } from "@engine/mana";
import type Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { addTestCard,moveTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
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
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        expect(creature.hasKeyword(Keyword.Flying)).toBe(false);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(caster.graveyard.objects.map(object => object.card)).toContain(creature.card);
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
