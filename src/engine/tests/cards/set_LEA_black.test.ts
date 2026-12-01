import { ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { AbilityPart_Landwalk } from "@engine/abilities/parts/AbilityPart_Landwalk";
import { PlayerActions } from "@engine/actions";
import playerActionManager from "@engine/actions/PlayerActionManager";
import Card,{ CardKind } from "@engine/Card";
import { CopyUtility } from "@engine/CopyUtility";
import { CombatManager } from "@engine/CombatManager";
import { replaceRulesWord } from "@engine/effects/TextChanges";
import { CounterKind } from "@engine/Counters";
import { ZoneKind } from "@engine/Zone";
import { DamagePreventionKind,DamageRedirectionKind } from "@engine/effects/DamagePrevention";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { GameEvent_AttachPermanent } from "@engine/events/GameEvent_AttachPermanent";
import { CardChoicePresentation,CardChoiceVisibility,GameEvent_Advance,GameEvent_Cleanup,GameEvent_DealDamage,GameEvent_DestroyPermanent,GameEvent_GainLife,GameEvent_GoToNextTurn,GameEvent_GoToStep,GameEvent_SacrificePermanent,GameEvent_TapCard,GameEvent_UntapCard,GameLossReason,ManaPaymentDecision,GameRecordType,GameEvent_ChangeCardZone,OptionalDecision } from "@engine/events";
import gameEventManager,{ type EventCheck,GameEventType } from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { CardObject,Spell,StackAbility } from "@engine/GameObject";
import { ManaColour,ManaUtility } from "@engine/mana";
import type Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { chooseTriggerOrder, addTestCard,chooseEarliestTimestamps,keepGraveyardOrder,moveTestCard,passPriorityRound,startMainPhase,startTestGame,stockLibrary,BASIC_DECK,FOREST,GRIZZLY_BEARS } from "@engine/tests/testData";
import { BasicLandType,CardType,Keyword } from "~/defs";
import { cardData } from "~/index";
import { WordKind } from "~/rulesWords";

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

describe("Bad Moon", () => {
    test("affects black creatures on both sides as their colors change", () => {
        startMainPhase();
        const moon = permanent("Bad Moon");
        const knight = permanent("Black Knight");
        const zombie = permanent("Scathe Zombies", opponent);
        const bears = permanent("Grizzly Bears", opponent);
        expect([knight.power, zombie.power, bears.power]).toEqual([3, 3, 2]);
        expect(game.stack.spellCast(caster, inHand("Deathlace"), [bears])).toBe(true);
        passPriorityRound();
        expect(bears).toMatchObject({ power: 3, toughness: 3 });
        moveTestCard(moon, caster.graveyard);
        expect([knight.power, zombie.power, bears.power]).toEqual([2, 2, 2]);
    });
});

describe("Black Knight", () => {
    test("has first strike and protection from white", () => {
        startMainPhase();
        const knight = permanent("Black Knight");
        expect(knight.hasKeyword(Keyword.FirstStrike)).toBe(true);
        expect(game.stack.spellCast(caster, inHand("Holy Strength"), [knight])).toBe(false);
        expect(game.stack.spellCast(caster, inHand("Unholy Strength"), [knight])).toBe(true);
    });
});

describe("Bog Wraith", () => {
    test("has swampwalk", () => {
        startMainPhase();
        const wraith = permanent("Bog Wraith");
        expect(AbilityPart_Landwalk.hasLandwalk(wraith, BasicLandType.Swamp)).toBe(true);
    });
});

describe("Gloom", () => {
    test("each Gloom adds {3} to either player's white spells until it leaves play", () => {
        startMainPhase();
        const first = permanent("Gloom");
        const second = permanent("Gloom", opponent);
        const lions = inHand("Savannah Lions");
        caster.manaPool[ManaColour.W] = 1;
        caster.manaPool[ManaColour.B] = 5;
        expect(playerActionManager.getCardActions(lions, caster)).toEqual([]);
        expect(playerActionManager.getCardActions(inHand("Dark Ritual"), caster)).toHaveLength(1);
        new PlayerActions.PlayCard(lions).perform(caster);
        expect(game.stack.objects).toHaveLength(0);

        permanent("Swamp");
        playerActionManager.getCardActions(lions, caster)[0].perform(caster);
        expect(caster.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        const lionSpell = game.stack.objects[0];
        assert.instanceOf(lionSpell, Spell);
        expect(ManaUtility.getManaValue(lionSpell.cost)).toBe(1);

        gameEventManager.addEvent(new GameEvent_Advance(caster));
        const angel = inHand("Guardian Angel", opponent);
        opponent.manaPool[ManaColour.W] = 1;
        opponent.manaPool[ManaColour.Colourless] = 5;
        expect(playerActionManager.getCardActions(angel, opponent)).toEqual([]);
        moveTestCard(first, caster.graveyard);
        playerActionManager.getCardActions(angel, opponent)[0].perform(opponent);
        expect(game.pendingXChoice.max).toBe(2);
        game.pendingXChoice.submit(opponent, 2);
        game.pendingTargeter.onTargeted([opponent]);
        expect(opponent.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        const angelSpell = game.stack.objects.at(-1);
        assert.instanceOf(angelSpell, Spell);
        expect(ManaUtility.getManaValue(angelSpell.cost)).toBe(3);

        moveTestCard(second, opponent.graveyard);
        opponent.manaPool[ManaColour.W] = 1;
        expect(playerActionManager.getCardActions(inHand("Guardian Angel", opponent), opponent)).toHaveLength(1);
    });

    test("only activations from enchantments of the current colour are taxed", () => {
        const healer = permanent("Samite Healer");
        startMainPhase();
        const gloom = permanent("Gloom", opponent);
        const circle = permanent("Circle of Protection: White");
        const grip = permanent("Deathgrip");
        expect(playerActionManager.getCardActions(healer, caster)).toHaveLength(1);
        const lions = inHand("Savannah Lions");
        caster.manaPool[ManaColour.W] = 1;
        caster.manaPool[ManaColour.B] = 2;
        expect(playerActionManager.getCardActions(circle, caster)).toEqual([]);
        expect(playerActionManager.getCardActions(lions, caster)).toEqual([]);
        caster.manaPool[ManaColour.B]++;
        playerActionManager.getCardActions(circle, caster)[0].perform(caster);
        expect(caster.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        passPriorityRound();
        game.pendingResolutionChoice.submit(caster, [circle]);

        expect(game.stack.spellCast(caster, inHand("Sleight of Mind"), [gloom])).toBe(true);
        passPriorityRound();
        game.pendingColourChoice.submit(caster, "W");
        game.pendingColourChoice.submit(caster, "B");
        caster.manaPool[ManaColour.W] = 1;
        expect(playerActionManager.getCardActions(lions, caster)).toHaveLength(1);
        expect(playerActionManager.getCardActions(circle, caster)).toHaveLength(1);
        caster.manaPool[ManaColour.B] = 2;
        expect(playerActionManager.getCardActions(inHand("Dark Ritual"), caster)).toEqual([]);
        expect(game.stack.spellCast(caster, inHand("Grizzly Bears"))).toBe(true);
        expect(playerActionManager.getCardActions(grip, caster)).toEqual([]);
        caster.manaPool[ManaColour.Colourless] = 2;
        expect(playerActionManager.getCardActions(grip, caster)).toHaveLength(1);
    });
});

describe("Howl from Beyond", () => {
    test.each([0, 3])("gives a target creature +X/+0 until cleanup with X = %i", x => {
        startMainPhase();
        const bears = permanent("Grizzly Bears", opponent);
        const swamp = permanent("Swamp", opponent);
        caster.manaPool[ManaColour.B] = 1;
        caster.manaPool[ManaColour.G] = x;
        const howl = inHand("Howl from Beyond");
        playerActionManager.getCardActions(howl, caster)[0].perform(caster);
        expect(game.pendingXChoice.max).toBe(x);
        game.pendingXChoice.submit(caster, x);
        expect(game.pendingTargeter.validateTargets([opponent])).toBe(false);
        expect(game.pendingTargeter.validateTargets([swamp])).toBe(false);
        game.pendingTargeter.onTargeted([bears]);
        expect(caster.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        expect(bears.power).toBe(2);
        passPriorityRound();
        expect(caster.graveyard.objects.map(object => object.card)).toContain(howl.card);
        expect(bears).toMatchObject({ power: 2 + x, toughness: 2 });
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Cleanup));
        expect(bears).toMatchObject({ power: 2, toughness: 2 });
    });
});

describe("Hypnotic Specter", () => {
    test("an unblocked hit triggers one discard, even if the Specter leaves before resolution", () => {
        const specter = permanent("Hypnotic Specter");
        startMainPhase();
        inHand("Swamp", opponent);
        inHand("Black Knight", opponent);
        expect(specter.hasKeyword(Keyword.Flying)).toBe(true);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        new PlayerActions.DeclareAttacker(specter).perform(caster, [opponent]);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.CombatDamage));
        expect(opponent.life).toBe(18);
        expect(game.stack.objects).toHaveLength(1);
        expect(opponent.hand.objects).toHaveLength(2);
        moveTestCard(specter, caster.graveyard);
        passPriorityRound();
        expect(opponent.hand.objects).toHaveLength(1);
        expect(opponent.graveyard.objects).toHaveLength(1);
    });

    test("only damage the Specter actually deals to an opponent triggers, including noncombat damage", () => {
        startMainPhase();
        const specter = permanent("Hypnotic Specter");
        const bears = permanent("Grizzly Bears", opponent);
        expect(game.stack.spellCast(caster, inHand("Healing Salve"), [opponent], 0, 1)).toBe(true);
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_DealDamage(specter, opponent, 3));
        gameEventManager.addEvent(new GameEvent_DealDamage(specter, caster, 1));
        gameEventManager.addEvent(new GameEvent_DealDamage(specter, bears, 1));
        gameEventManager.addEvent(new GameEvent_DealDamage(bears, opponent, 1));
        expect(game.stack.objects).toHaveLength(0);
        gameEventManager.addEvent(new GameEvent_DealDamage(specter, opponent, 1));
        expect(game.stack.objects).toHaveLength(1);
        const lateCard = inHand("Swamp", opponent);
        passPriorityRound();
        expect(opponent.graveyard.objects.map(card => card.card)).toEqual([lateCard.card]);

        specter.controller = opponent;
        gameEventManager.addEvent(new GameEvent_DealDamage(specter, opponent, 1));
        expect(game.stack.objects).toHaveLength(0);
        gameEventManager.addEvent(new GameEvent_DealDamage(specter, caster, 1));
        expect(game.stack.objects).toMatchObject([{ controller: opponent }]);
    });
});

describe("Lord of the Pit", () => {
    test("tramples over a flying blocker for its remaining damage", () => {
        const lord = permanent("Lord of the Pit");
        const blocker = permanent("Air Elemental", opponent);
        startTestGame();
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        new PlayerActions.DeclareAttacker(lord).perform(caster, [opponent]);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
        new PlayerActions.DeclareBlocker(blocker).perform(opponent, [lord]);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.CombatDamage));
        const choice = game.pendingCombatDamageChoice;
        expect(choice.recipients).toEqual([blocker, opponent]);
        choice.submit(caster, [4, 3]);
        expect(blocker.retired).toBe(true);
        expect(lord.damageTaken).toBe(4);
        expect(opponent.life).toBe(17);
    });

    test("requires its controller to choose another creature on their upkeep", () => {
        startTestGame();
        const lord = permanent("Lord of the Pit");
        const skeletons = permanent("Drudge Skeletons");
        const knight = permanent("Black Knight");
        permanent("Swamp");
        permanent("Lord of the Pit", opponent);
        expect(lord.hasKeyword(Keyword.Flying)).toBe(true);
        expect(lord.hasKeyword(Keyword.Trample)).toBe(true);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        const choice = game.pendingResolutionChoice;
        expect(choice.player).toBe(caster);
        expect(choice.options).toEqual([skeletons, knight]);
        choice.submit(caster, []);
        expect(game.pendingResolutionChoice).toBe(choice);
        choice.submit(caster, [knight]);
        expect(caster.graveyard.objects.map(object => object.card)).toEqual([knight.card]);
        expect(caster.life).toBe(20);
    });

    test("deals 7 damage if no other creature can be sacrificed when the trigger resolves", () => {
        startTestGame();
        const lord = permanent("Lord of the Pit");
        const skeletons = permanent("Drudge Skeletons");
        const knight = permanent("Black Knight");
        gameEventManager.onCheck(check => {
            check.removeWhere(event => event instanceof GameEvent_SacrificePermanent && event.permanent === knight);
        });
        const damage = vi.fn();
        gameEventManager.records.on(GameRecordType.DamageDealt, damage);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        moveTestCard(skeletons, caster.hand);
        passPriorityRound();
        expect(damage).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ source: lord, recipient: caster, amount: 7 }));
        expect(caster.life).toBe(13);
        expect(caster.battlefield.objects).toEqual([lord, knight]);
    });

    test("two Lords can sacrifice each other as their triggers resolve", () => {
        startTestGame();
        const first = permanent("Lord of the Pit");
        const second = permanent("Lord of the Pit");
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        chooseTriggerOrder();
        expect(game.stack.objects).toHaveLength(2);
        passPriorityRound();
        expect(caster.graveyard.objects).toHaveLength(1);
        passPriorityRound();
        expect(caster.graveyard.objects.map(object => object.card)).toEqual(expect.arrayContaining([first.card, second.card]));
        expect(caster.life).toBe(20);
    });
});

describe("Nether Shadow", () => {
    const bury = (name: string, owner = caster) => addTestCard(def(name), owner, owner.graveyard);

    test.each([true, false])("the owner may return it when three creature cards are above it (return = %s)", accept => {
        startTestGame();
        const shadow = bury("Nether Shadow");
        for (const name of ["Black Knight", "Dark Ritual", "Scathe Zombies", "Swamp", "Drudge Skeletons"])
            bury(name);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects).toHaveLength(1);
        expect(game.pendingOptionChoice).toBeNull();
        passPriorityRound();
        const choice = game.pendingOptionChoice;
        expect(choice.player).toBe(caster);
        choice.submit(opponent, 0);
        expect(game.pendingOptionChoice).toBe(choice);
        choice.submit(caster, accept ? 0 : 1);
        expect(caster.graveyard.objects.includes(shadow)).toBe(!accept);
        expect(caster.battlefield.objects.map(object => object.card)).toEqual(accept ? [shadow.card] : []);
        if (accept) {
            const [returned] = caster.battlefield.objects;
            expect(returned.hasKeyword(Keyword.Haste)).toBe(true);
            gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
            new PlayerActions.DeclareAttacker(returned).perform(caster, [opponent]);
            expect(CombatManager.attackingCreatures.get(returned)).toBe(opponent);
        }
    });

    test("can return after its owner puts it below three creatures destroyed at the same time", () => {
        gameEventManager.manualGraveyardOrdering = true;
        startTestGame();
        const creatures = ["Black Knight", "Drudge Skeletons", "Scathe Zombies", "Nether Shadow"].map(name => permanent(name));
        const shadow = creatures[3];
        gameEventManager.performSimultaneous(creatures.map(creature => new GameEvent_DestroyPermanent(creature)));
        chooseEarliestTimestamps(caster, ...creatures.slice(0, 3));
        const order = game.pendingResolutionChoice;
        order.submit(caster, [order.options.find(card => card.card === shadow.card)]);
        keepGraveyardOrder(caster);
        expect(caster.graveyard.objects[0].card).toBe(shadow.card);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        passPriorityRound();
        game.pendingOptionChoice.submit(caster, 0);
        expect(caster.battlefield.objects[0].card).toBe(shadow.card);
    });

    test("counts only creatures above this copy in its owner's graveyard at the start of that player's upkeep", () => {
        startTestGame();
        bury("Black Knight");
        bury("Nether Shadow");
        bury("Scathe Zombies");
        bury("Dark Ritual");
        bury("Drudge Skeletons");
        bury("Nether Shadow", opponent);
        for (let i = 0; i < 3; i++) bury("Black Knight", opponent);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects).toHaveLength(0);
        bury("Black Knight");
        expect(game.stack.objects).toHaveLength(0);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(game.pendingOptionChoice.player).toBe(opponent);
    });

    test.each(["remove creature", "reenter graveyard"])("rechecks the condition for the original graveyard object (%s)", response => {
        startTestGame();
        const shadow = bury("Nether Shadow");
        bury("Black Knight");
        bury("Drudge Skeletons");
        const third = bury("Scathe Zombies");
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects).toHaveLength(1);
        if (response === "remove creature") {
            moveTestCard(third, caster.hand);
        } else {
            moveTestCard(moveTestCard(shadow, caster.hand), caster.graveyard);
            for (let i = 0; i < 3; i++) bury("Black Knight");
        }
        passPriorityRound();
        expect(game.pendingOptionChoice).toBeNull();
        expect(caster.battlefield.objects).toHaveLength(0);
    });
});

describe("Mind Twist", () => {
    test.each([0, 2, 5])("discards as many of the targeted player's cards as possible for X = %i", x => {
        startMainPhase();
        const twist = inHand("Mind Twist");
        const ownCard = inHand("Dark Ritual");
        for (const name of ["Swamp", "Black Knight", "Howl from Beyond"])
            inHand(name, opponent);
        caster.manaPool[ManaColour.B] = 1;
        caster.manaPool[ManaColour.G] = x;
        new PlayerActions.PlayCard(twist).perform(caster);
        game.pendingXChoice.submit(caster, x);
        expect(game.pendingTargeter.validateTargets([caster])).toBe(true);
        expect(game.pendingTargeter.validateTargets([permanent("Swamp")])).toBe(false);
        game.pendingTargeter.onTargeted([opponent]);
        expect(caster.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        expect(opponent.hand.objects).toHaveLength(3);
        passPriorityRound();
        const count = Math.min(x, 3);
        expect(opponent.hand.objects).toHaveLength(3 - count);
        expect(opponent.graveyard.objects).toHaveLength(count);
        expect(caster.hand.objects).toEqual([ownCard]);
    });
});

describe("Fear", () => {
    test("only black or artifact creatures can block the enchanted attacker while Fear is attached", () => {
        const attacker = permanent("Merfolk of the Pearl Trident");
        const bears = permanent("Grizzly Bears", opponent);
        const knight = permanent("Black Knight", opponent);
        const prism = permanent("Celestial Prism", opponent);
        startMainPhase();
        const fear = inHand("Fear");
        expect(game.stack.spellCast(caster, fear, [prism])).toBe(false);
        expect(game.stack.spellCast(caster, fear, [attacker])).toBe(true);
        passPriorityRound();
        const aura = caster.battlefield.objects.find(object => object.card === fear.card);
        expect(aura.attachedTo).toBe(attacker);
        expect(attacker.hasKeyword(Keyword.Fear)).toBe(true);
        expect(game.stack.spellCast(caster, inHand("Animate Artifact"), [prism])).toBe(true);
        passPriorityRound();

        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        new PlayerActions.DeclareAttacker(attacker).perform(caster, [opponent]);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
        // 702.36b: Either being black or being an artifact creature satisfies fear.
        expect(CombatManager.canBlockAttacker(knight, attacker)).toBe(true);
        expect(CombatManager.canBlockAttacker(prism, attacker)).toBe(true);
        expect(CombatManager.canBlockAttacker(bears, attacker)).toBe(false);
        // The colour in fear's reminder text is part of the keyword's definition.
        gameEventManager.effects.layers.registerResolved({ select: () => [aura],
            changes: [replaceRulesWord({ kind: WordKind.Colour, from: "B", to: "G" })] });
        expect(CombatManager.canBlockAttacker(knight, attacker)).toBe(true);
        expect(CombatManager.canBlockAttacker(bears, attacker)).toBe(false);
        moveTestCard(aura, caster.graveyard);
        expect(attacker.hasKeyword(Keyword.Fear)).toBe(false);
        expect(CombatManager.canBlockAttacker(bears, attacker)).toBe(true);
    });
});

describe.each([
    ["Cursed Land", "Forest", "Celestial Prism"],
    ["Warp Artifact", "Celestial Prism", "Forest"],
])("%s", (name, valid, invalid) => {
    test("enchants the specified permanent and damages its controller on their upkeep", () => {
        startMainPhase();
        const aura = inHand(name);
        const target = permanent(valid, opponent);
        expect(game.stack.spellCast(caster, aura, [permanent(invalid, opponent)])).toBe(false);
        expect(game.stack.spellCast(caster, aura, [target])).toBe(true);
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect([caster.life, opponent.life]).toEqual([20, 19]);
    });
});

describe("Dark Ritual", () => {
    test("spends one black mana and adds three only on resolution", () => {
        startMainPhase();
        caster.manaPool[ManaColour.B] = 1;
        playerActionManager.getCardActions(inHand("Dark Ritual"), caster)[0].perform(caster);
        expect(game.stack.objects).toHaveLength(1);
        expect(caster.manaPool[ManaColour.B]).toBe(0);
        passPriorityRound();
        expect(caster.manaPool[ManaColour.B]).toBe(3);
        expect(opponent.manaPool[ManaColour.B]).toBe(0);
    });
});

describe("Deathgrip", () => {
    test("counters a green spell for two black mana", () => {
        startMainPhase();
        const grip = permanent("Deathgrip");
        const green = inHand("Grizzly Bears", opponent);
        expect(game.stack.spellCast(opponent, inHand("Air Elemental", opponent))).toBe(true);
        expect(game.stack.spellCast(opponent, green)).toBe(true);
        const [blueSpell, greenSpell] = game.stack.objects;
        caster.manaPool[ManaColour.B] = 2;
        playerActionManager.getCardActions(grip, caster)[0].perform(caster);
        expect(game.pendingTargeter.validateTargets([blueSpell])).toBe(false);
        game.pendingTargeter.onTargeted([greenSpell]);
        expect(caster.manaPool[ManaColour.B]).toBe(0);
        passPriorityRound();
        expect(opponent.graveyard.objects.map(card => card.card)).toContain(green.card);
        expect(game.stack.objects).toEqual([blueSpell]);
    });
});

describe("Deathlace", () => {
    test("a recolored creature spell enters the battlefield black", () => {
        startMainPhase();
        expect(game.stack.spellCast(opponent, inHand("Grizzly Bears", opponent))).toBe(true);
        expect(game.stack.spellCast(caster, inHand("Deathlace"), [game.stack.objects[0]])).toBe(true);
        passPriorityRound();
        passPriorityRound();
        expect(opponent.battlefield.objects[0].colours).toEqual(new Set(["B"]));
    });
});

describe("Demonic Hordes", () => {
    test("can destroy a land in response to its upkeep trigger and still owes the sacrifice", () => {
        startMainPhase();
        const hordes = permanent("Demonic Hordes");
        const ownLand = permanent("Swamp");
        const theirLand = permanent("Forest", opponent);
        expect(playerActionManager.getCardActions(hordes, caster)).toEqual([]);
        stockLibrary(opponent);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects).toHaveLength(0);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects).toHaveLength(1);

        playerActionManager.getCardActions(hordes, caster)[0].perform(caster);
        expect(game.pendingTargeter.validateTargets([hordes])).toBe(false);
        expect(game.pendingTargeter.validateTargets([ownLand])).toBe(true);
        game.pendingTargeter.onTargeted([theirLand]);
        expect(hordes.tapped).toBe(true);
        expect(theirLand.zone).toBe(opponent.battlefield);
        passPriorityRound();
        expect(opponent.graveyard.objects.map(object => object.card)).toContain(theirLand.card);
        passPriorityRound();
        expect(game.pendingManaPaymentChoice).toBeNull();
        const choice = game.pendingResolutionChoice;
        expect(choice.player).toBe(opponent);
        expect(choice.options).toEqual([ownLand]);
        choice.submit(opponent, [ownLand]);
        expect(caster.graveyard.objects.map(object => object.card)).toContain(ownLand.card);
    });

    test.each([ManaPaymentDecision.Pay, ManaPaymentDecision.Decline])("resolves the optional upkeep payment (%s)", decision => {
        startTestGame();
        const hordes = permanent("Demonic Hordes");
        const swamps = Array.from({ length: 3 }, () => permanent("Swamp"));
        const theirLand = permanent("Forest", opponent);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        passPriorityRound();
        const payment = game.pendingManaPaymentChoice;
        expect(payment).toMatchObject({ player: caster, cost: "{B}{B}{B}" });
        payment.submit(caster, decision);
        expect(swamps.every(land => land.tapped === (decision === ManaPaymentDecision.Pay))).toBe(true);
        expect(hordes.tapped).toBe(decision === ManaPaymentDecision.Decline);
        if (decision === ManaPaymentDecision.Decline) {
            const choice = game.pendingResolutionChoice;
            expect(choice.player).toBe(opponent);
            expect(choice.options).toEqual(swamps);
            choice.submit(caster, [swamps[0]]);
            choice.submit(opponent, [theirLand]);
            expect(game.pendingResolutionChoice).toBe(choice);
            choice.submit(opponent, [swamps[1]]);
            expect(caster.graveyard.objects.map(object => object.card)).toEqual([swamps[1].card]);
        } else {
            expect(caster.graveyard.objects).toHaveLength(0);
        }
        expect(game.pendingResolutionChoice).toBeNull();
    });

    test("taps even when there is no land to sacrifice", () => {
        startTestGame();
        const hordes = permanent("Demonic Hordes");
        permanent("Swamp", opponent);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        passPriorityRound();
        expect(hordes.tapped).toBe(true);
        expect(game.hasPendingPlayerInput).toBe(false);
    });

    test("still requires a sacrifice if the creature leaves before resolution", () => {
        startTestGame();
        const hordes = permanent("Demonic Hordes");
        const land = permanent("Forest");
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        const returned = moveTestCard(moveTestCard(hordes, caster.hand), caster.battlefield);
        passPriorityRound();
        game.pendingResolutionChoice.submit(opponent, [land]);
        expect(returned.tapped).toBe(false);
        expect(caster.graveyard.objects.map(object => object.card)).toEqual([land.card]);
    });
});

describe("Demonic Tutor", () => {
    test("privately searches the caster's library and shuffles after the card moves", () => {
        startMainPhase();
        const chosen = addTestCard(def("Forest"), caster, caster.library);
        const other = addTestCard(def("Bad Moon"), caster, caster.library);
        addTestCard(def("Swamp"), opponent, opponent.library);
        const shuffle = vi.spyOn(caster.library, "shuffle").mockImplementation(() => {
            expect(caster.library.objects).toEqual([other]);
            expect(caster.hand.objects.map(card => card.card)).toContain(chosen.card);
        });
        const opposingShuffle = vi.spyOn(opponent.library, "shuffle");
        expect(game.stack.spellCast(caster, inHand("Demonic Tutor"))).toBe(true);
        passPriorityRound();
        const choice = game.pendingResolutionChoice;
        expect(choice.visibility).toBe(CardChoiceVisibility.Private);
        expect(choice.player).toBe(caster);
        expect(new Set(choice.options)).toEqual(new Set([chosen, other]));
        expect(shuffle).not.toHaveBeenCalled();
        choice.submit(caster, [chosen]);
        expect(shuffle).toHaveBeenCalledTimes(1);
        expect(opposingShuffle).not.toHaveBeenCalled();
    });

    test("still shuffles an empty library", () => {
        startMainPhase();
        const shuffle = vi.spyOn(caster.library, "shuffle");
        expect(game.stack.spellCast(caster, inHand("Demonic Tutor"))).toBe(true);
        passPriorityRound();
        expect(game.pendingResolutionChoice).toBeNull();
        expect(shuffle).toHaveBeenCalledTimes(1);
    });
});

describe.each(["Drudge Skeletons", "Wall of Bone", "Will-o'-the-Wisp"])("%s", name => {
    test("spends one black mana to regenerate itself once", () => {
        startMainPhase();
        const creature = permanent(name);
        caster.manaPool[ManaColour.B] = 1;
        playerActionManager.getCardActions(creature, caster)[0].perform(caster);
        expect(caster.manaPool[ManaColour.B]).toBe(0);
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(creature));
        expect(creature.zone).toBe(caster.battlefield);
        expect(creature.tapped).toBe(true);
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(creature));
        expect(caster.graveyard.objects.map(card => card.card)).toContain(creature.card);
    });
});

describe("Evil Presence", () => {
    test("changes the enchanted land's type and intrinsic mana ability", () => {
        startMainPhase();
        const forest = permanent("Forest", opponent);
        expect(game.stack.spellCast(caster, inHand("Evil Presence"), [forest])).toBe(true);
        passPriorityRound();
        expect(forest.subtypes).toEqual([BasicLandType.Swamp]);
        expect(forest.getPotentialMana(opponent)[ManaColour.B]).toBe(1);
        expect(forest.getPotentialMana(opponent)[ManaColour.G]).toBe(0);
        moveTestCard(caster.battlefield.objects[0], caster.graveyard);
        expect(forest.subtypes).toEqual([BasicLandType.Forest]);
    });
});

describe("Frozen Shade", () => {
    test("successive activations stack until cleanup", () => {
        startMainPhase();
        const shade = permanent("Frozen Shade");
        caster.manaPool[ManaColour.B] = 2;
        for (let i = 0; i < 2; i++) {
            playerActionManager.getCardActions(shade, caster)[0].perform(caster);
            passPriorityRound();
        }
        expect(shade).toMatchObject({ power: 2, toughness: 3 });
        gameEventManager.addEvent(new GameEvent_Cleanup(caster));
        expect(shade).toMatchObject({ power: 0, toughness: 1 });
    });
});

describe("Raise Dead", () => {
    test("returns only a creature card from the caster's graveyard", () => {
        startMainPhase();
        const own = addTestCard(def("Scathe Zombies"), caster, caster.graveyard);
        const theirs = addTestCard(def("Frozen Shade"), opponent, opponent.graveyard);
        const spell = inHand("Raise Dead");
        const land = addTestCard(def("Swamp"), caster, caster.graveyard);
        expect(game.stack.spellCast(caster, spell, [theirs])).toBe(false);
        expect(game.stack.spellCast(caster, spell, [land])).toBe(false);
        expect(game.stack.spellCast(caster, spell, [own])).toBe(true);
        passPriorityRound();
        expect(caster.hand.objects.map(card => card.card)).toContain(own.card);
    });
});

describe("Royal Assassin", () => {
    test.each([true, false])("rechecks the target's tapped status (untap in response: %s)", untap => {
        const assassin = permanent("Royal Assassin");
        startMainPhase();
        const victim = permanent("Scathe Zombies", opponent);
        expect(playerActionManager.getCardActions(assassin, caster)).toEqual([]);
        gameEventManager.addEvent(new GameEvent_TapCard(victim));
        playerActionManager.getCardActions(assassin, caster)[0].perform(caster);
        game.pendingTargeter.onTargeted([victim]);
        expect(assassin.tapped).toBe(true);
        if (untap)
            gameEventManager.addEvent(new GameEvent_UntapCard(victim));
        passPriorityRound();
        expect(opponent.graveyard.objects.some(card => card.card === victim.card)).toBe(!untap);
    });
});

describe("Sinkhole", () => {
    test("destroys a target land", () => {
        startMainPhase();
        const spell = inHand("Sinkhole");
        const land = permanent("Forest", opponent);
        expect(game.stack.spellCast(caster, spell, [permanent("Frozen Shade")])).toBe(false);
        expect(game.stack.spellCast(caster, spell, [land])).toBe(true);
        passPriorityRound();
        expect(opponent.graveyard.objects.map(card => card.card)).toContain(land.card);
    });
});

describe("Terror", () => {
    test("rejects black creatures, artifact creatures and noncreatures, and destroys a colorless creature through Death Ward", () => {
        startMainPhase();
        const spell = inHand("Terror");
        const bears = def("Grizzly Bears");
        const multicoloured = addTestCard({ ...bears, colours: ["B", "G"] }, opponent, opponent.battlefield);
        const artifact = addTestCard({ ...bears, types: [CardType.Creature, CardType.Artifact] }, opponent, opponent.battlefield);
        const colourless = addTestCard({ ...bears, colours: [] }, opponent, opponent.battlefield);
        for (const target of [multicoloured, artifact, permanent("Forest")])
            expect(game.stack.spellCast(caster, spell, [target])).toBe(false);

        expect(game.stack.spellCast(caster, spell, [colourless])).toBe(true);
        expect(game.stack.spellCast(opponent, inHand("Death Ward", opponent), [colourless])).toBe(true);
        passPriorityRound();
        passPriorityRound();
        expect(opponent.graveyard.objects.map(object => object.card)).toContain(colourless.card);
    });

    test("leaves its target on the battlefield if Deathlace turns it black before resolution", () => {
        startMainPhase();
        const bears = permanent("Grizzly Bears", opponent);
        const spell = inHand("Terror");
        expect(game.stack.spellCast(caster, spell, [bears])).toBe(true);
        expect(game.stack.spellCast(opponent, inHand("Deathlace", opponent), [bears])).toBe(true);
        passPriorityRound();
        passPriorityRound();
        expect(opponent.battlefield.objects).toContain(bears);
        expect(caster.graveyard.objects.map(object => object.card)).toContain(spell.card);
    });
});

describe.each([
    { name: "Unholy Strength", power: 4, toughness: 3 },
    { name: "Weakness", power: 0, toughness: 1 },
])("$name", ({ name, power, toughness }) => {
    test("modifies the enchanted creature while attached", () => {
        startMainPhase();
        const creature = permanent("Grizzly Bears", opponent);
        expect(game.stack.spellCast(caster, inHand(name), [creature])).toBe(true);
        passPriorityRound();
        expect(creature).toMatchObject({ power, toughness });
        moveTestCard(caster.battlefield.objects[0], caster.graveyard);
        expect(creature).toMatchObject({ power: 2, toughness: 2 });
    });
});

describe("Zombie Master", () => {
    test("grants swampwalk and regeneration to other Zombies under either player's control", () => {
        startMainPhase();
        const lord = permanent("Zombie Master");
        const friendly = permanent("Scathe Zombies");
        const opposing = permanent("Scathe Zombies", opponent);
        for (const zombie of [friendly, opposing]) {
            expect(AbilityPart_Landwalk.hasLandwalk(zombie, BasicLandType.Swamp)).toBe(true);
            expect(zombie.abilities.some(ability => ability.activatable)).toBe(true);
        }
        expect(AbilityPart_Landwalk.hasLandwalk(lord, BasicLandType.Swamp)).toBe(false);
        expect(lord.abilities.some(ability => ability.activatable)).toBe(false);
        caster.manaPool[ManaColour.B] = 1;
        playerActionManager.getCardActions(friendly, caster)[0].perform(caster);
        passPriorityRound();
        moveTestCard(lord, caster.graveyard);
        expect(AbilityPart_Landwalk.hasLandwalk(opposing, BasicLandType.Swamp)).toBe(false);
        expect(opposing.abilities.some(ability => ability.activatable)).toBe(false);
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(friendly));
        expect(friendly.zone).toBe(caster.battlefield);
        expect(friendly.tapped).toBe(true);
    });
});

describe("Lich", () => {
    test("loses life as it enters and replaces its controller's life gain once across multiple copies", () => {
        startMainPhase();
        const lich = inHand("Lich");
        const lifeAtEntry: number[] = [];
        gameEventManager.records.on(GameRecordType.ZoneChanged, move => {
            if (move.newObject.card === lich.card && move.newZone === caster.battlefield)
                lifeAtEntry.push(caster.life);
        });
        expect(game.stack.spellCast(caster, lich)).toBe(true);
        expect(caster.life).toBe(20);
        passPriorityRound();
        expect(lifeAtEntry).toEqual([0]);
        expect(game.stack.objects).toHaveLength(0);
        expect(game.isOver).toBe(false);

        permanent("Lich");
        for (let i = 0; i < 4; i++)
            addTestCard(def("Swamp"), caster, caster.library);
        const salve = inHand("Healing Salve");
        expect(game.stack.spellCast(caster, salve, [caster], 0, 0)).toBe(true);
        passPriorityRound();
        const choice = game.pendingReplacementChoice;
        if (choice?.kind !== ResolutionChoiceKind.ReplacementOrder) throw new Error("Expected a replacement choice");
        choice.submit(caster, 1);
        expect(caster.hand.objects).toHaveLength(3);
        expect(caster.library.objects).toHaveLength(1);
        expect(caster.life).toBe(0);
        gameEventManager.addEvent(new GameEvent_GainLife(opponent, 3));
        expect(opponent.life).toBe(23);
    });

    test("combines simultaneous damage and sacrifices the chosen nontoken permanents together", () => {
        startMainPhase();
        const lich = permanent("Lich");
        const first = permanent("Swamp");
        const second = permanent("Swamp");
        const token = moveTestCard(new CardObject(new Card(def("Grizzly Bears"), caster, CardKind.Token)), caster.battlefield);
        const attacker = permanent("Black Knight", opponent);
        gameEventManager.performSimultaneous([
            new GameEvent_DealDamage(attacker, caster, 1),
            new GameEvent_DealDamage(token, caster, 1),
        ]);
        game.checkState();
        expect(caster.life).toBe(-2);
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        const choice = game.pendingResolutionChoice;
        expect(choice.options).toEqual([lich, first, second]);
        expect(choice.count).toBe(2);
        choice.submit(caster, [first, token]);
        expect(game.pendingResolutionChoice).toBe(choice);

        const batches: number[] = [];
        gameEventManager.records.onBatch(events => {
            const sacrifices = events.filter(e => e.type === GameRecordType.ZoneChanged && e.cause instanceof GameEvent_SacrificePermanent);
            if (sacrifices.length) batches.push(sacrifices.length);
        });
        choice.submit(caster, [first, second]);
        expect(batches).toEqual([2]);
        expect(caster.battlefield.objects).toEqual([lich, token]);
        expect(game.isOver).toBe(false);
        permanent("Lich");
        expect(caster.life).toBe(-2);
    });

    test("prevented damage produces no sacrifice trigger and each Lich triggers for damage dealt", () => {
        startMainPhase();
        const lich = permanent("Lich");
        permanent("Lich");
        expect(game.stack.spellCast(caster, inHand("Healing Salve"), [caster], 0, 1)).toBe(true);
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_DealDamage(lich, caster, 3));
        expect(caster.life).toBe(0);
        expect(game.stack.objects).toHaveLength(0);
        gameEventManager.addEvent(new GameEvent_DealDamage(lich, caster, 1));
        expect(caster.life).toBe(-1);
        chooseTriggerOrder();
        expect(game.stack.objects).toHaveLength(2);
    });

    test("automatically sacrifices the only legal permanent and loses if the next cost cannot be paid", () => {
        startMainPhase();
        const lich = permanent("Lich");
        const land = permanent("Swamp");
        gameEventManager.onCheck(check => {
            check.removeWhere(event => event instanceof GameEvent_SacrificePermanent && event.permanent === lich);
        });

        gameEventManager.addEvent(new GameEvent_DealDamage(lich, caster, 1));
        passPriorityRound();
        expect(game.hasPendingPlayerInput).toBe(false);
        expect(caster.graveyard.objects.map(card => card.card)).toEqual([land.card]);
        expect(game.isOver).toBe(false);

        gameEventManager.addEvent(new GameEvent_DealDamage(lich, caster, 1));
        passPriorityRound();
        expect(caster.lossReason).toBe(GameLossReason.Effect);
        expect(caster.battlefield.objects).toEqual([lich]);
    });

    test("loses on resolution if the full sacrifice cost cannot be paid", () => {
        startMainPhase();
        const lich = permanent("Lich");
        gameEventManager.addEvent(new GameEvent_DealDamage(lich, caster, 2));
        expect(game.isOver).toBe(false);
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(caster.lossReason).toBe(GameLossReason.Effect);
        expect(game.priorityPlayer).toBeNull();
        expect(caster.battlefield.objects).toEqual([lich]);
    });

    test("a destroyed Lich triggers for its last controller even with another Lich in play", () => {
        startMainPhase();
        const stolen = permanent("Lich");
        permanent("Lich");
        stolen.controller = opponent;
        game.checkState();
        permanent("Lich", opponent);
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(stolen));
        expect(caster.graveyard.objects[0].card).toBe(stolen.card);
        expect(game.isOver).toBe(false);
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(opponent.lossReason).toBe(GameLossReason.Effect);
        expect(caster.lossReason).toBeUndefined();
    });

    test("exile bypasses the graveyard trigger and changing control moves life-total protection", () => {
        const first = permanent("Lich");
        const second = permanent("Lich");
        moveTestCard(first, game.exile);
        expect(game.stack.objects).toHaveLength(0);
        expect(game.isOver).toBe(false);
        second.controller = opponent;
        game.checkState();
        expect(caster.lossReason).toBe(GameLossReason.LifeTotal);
        expect(opponent.life).toBe(20);
    });
});

describe("Nettling Imp", () => {
    let imp: ReturnType<typeof permanent>;
    let creature: ReturnType<typeof permanent>;

    beforeEach(() => {
        imp = permanent("Nettling Imp");
        creature = permanent("Scathe Zombies", opponent);
        startMainPhase();
    });

    function beginOpponentsCombat() {
        stockLibrary(opponent);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.BeginningOfCombat));
        gameEventManager.addEvent(new GameEvent_Advance(opponent));
    }

    function targetCreature() {
        playerActionManager.getCardActions(imp, caster)[0].perform(caster);
        game.pendingTargeter.onTargeted([creature]);
        expect(imp.tapped).toBe(true);
    }

    test("can tap only before attackers on the opponent's turn and only for an eligible target", () => {
        const ownCreature = permanent("Black Knight");
        const wall = permanent("Wall of Bone", opponent);
        const regained = permanent("Scathe Zombies", opponent);
        const other = permanent("Drudge Skeletons", opponent);
        expect(playerActionManager.getCardActions(imp, caster)).toHaveLength(0);
        beginOpponentsCombat();
        const newcomer = permanent("Nether Shadow", opponent);
        regained.controller = caster;
        regained.controller = opponent;
        playerActionManager.getCardActions(imp, caster)[0].perform(caster);
        for (const invalid of [wall, ownCreature, regained, newcomer])
            expect(game.pendingTargeter.validateTargets([invalid])).toBe(false);
        expect(game.pendingTargeter.validateTargets([creature])).toBe(true);
        game.pendingTargeter.onTargeted([creature]);
        creature.controller = caster;
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_UntapCard(imp));
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        gameEventManager.addEvent(new GameEvent_Advance(opponent));
        gameEventManager.addEvent(new GameEvent_Advance(opponent));
        expect(game.priorityPlayer).toBe(caster);
        expect(imp.abilities[0].targeter.canTarget(other)).toBe(true);
        expect(playerActionManager.getCardActions(imp, caster)).toHaveLength(0);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(0);
    });

    test("only the targeted creature must attack, and attacking saves it", () => {
        const other = permanent("Black Knight", opponent);
        beginOpponentsCombat();
        targetCreature();
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        expect(CombatManager.canConfirmAttackers()).toBe(false);
        new PlayerActions.DeclareAttacker(creature).perform(opponent, [caster]);
        expect(CombatManager.canConfirmAttackers()).toBe(true);
        gameEventManager.addEvent(new GameEvent_Advance(opponent));
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(0);
        expect(opponent.battlefield.objects).toEqual(expect.arrayContaining([creature, other]));
    });

    test.each([false, true])("the delayed destruction follows the original permanent after the Imp leaves (blink = %s)", blink => {
        beginOpponentsCombat();
        gameEventManager.addEvent(new GameEvent_TapCard(creature));
        targetCreature();
        moveTestCard(imp, caster.graveyard);
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        expect(CombatManager.canConfirmAttackers()).toBe(true);
        creature.controller = caster;
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.pendingTargeter).toBeNull();
        expect(game.stack.objects).toHaveLength(1);
        expect(game.stack.objects[0].controller).toBe(caster);
        if (blink)
            moveTestCard(moveTestCard(creature, opponent.hand), opponent.battlefield);
        passPriorityRound();
        const zone = blink ? opponent.battlefield : opponent.graveyard;
        expect(zone.objects.map(object => object.card)).toContain(creature.card);
    });
});

describe("Nightmare", () => {
    test("counts its controller's Swamps in hand, on the stack, and on the battlefield", () => {
        const nightmare = inHand("Nightmare");
        const swamp = permanent("Swamp");
        addTestCard({ ...def("Swamp"), name: "Another Swamp" }, caster, caster.battlefield);
        permanent("Swamp", opponent);
        expect(nightmare.getPowerToughness()).toEqual({ power: 2, toughness: 2 });
        expect(game.stack.spellCast(caster, nightmare)).toBe(true);
        expect(game.stack.objects[0]).toMatchObject({ power: 2, toughness: 2 });
        game.stack.resolveAll();
        const horse = caster.battlefield.objects.find(card => card.card === nightmare.card);
        expect(horse.hasKeyword(Keyword.Flying)).toBe(true);
        horse.controller = opponent;
        expect(horse.getPowerToughness()).toEqual({ power: 1, toughness: 1 });
        swamp.controller = opponent;
        expect(horse.getPowerToughness()).toEqual({ power: 2, toughness: 2 });
    });

    test("Changing Swamps to Islands updates its text and losing the last Island kills it", () => {
        permanent("Swamp");
        const island = permanent("Island");
        const horse = permanent("Nightmare");
        gameEventManager.effects.layers.register({ select: () => [horse],
            changes: [replaceRulesWord({ kind: WordKind.BasicLandType, from: BasicLandType.Swamp, to: BasicLandType.Island })] });
        expect(horse.abilities[1].getRulesText()).toContain("number of Islands");
        moveTestCard(island, caster.hand);
        game.checkState();
        expect(caster.graveyard.objects.find(card => card.card === horse.card)?.getPowerToughness())
            .toEqual({ power: 1, toughness: 1 });
    });
});

describe("Plague Rats", () => {
    test("counts itself and named creatures on either side, including copies", () => {
        const inGraveyard = addTestCard(def("Plague Rats"), caster, caster.graveyard);
        expect(inGraveyard.getPowerToughness()).toEqual({ power: 0, toughness: 0 });
        const rats = permanent("Plague Rats");
        const otherRat = addTestCard({ ...def("Scathe Zombies"), subtypes: ["Rat"] }, opponent, opponent.battlefield);
        addTestCard({ ...def("Swamp"), name: "Plague Rats" }, caster, caster.battlefield);
        expect(rats.getPowerToughness()).toEqual({ power: 1, toughness: 1 });
        CopyUtility.becomeCopyOf(otherRat, rats);
        for (const card of [inGraveyard, rats, otherRat])
            expect(card.getPowerToughness()).toEqual({ power: 2, toughness: 2 });
        otherRat.types = [CardType.Artifact];
        expect(rats.getPowerToughness()).toEqual({ power: 1, toughness: 1 });
        moveTestCard(rats, caster.hand);
        expect(inGraveyard.getPowerToughness()).toEqual({ power: 0, toughness: 0 });
    });
});

describe("Paralyze", () => {
    let creature: ReturnType<typeof permanent>;

    beforeEach(() => {
        creature = permanent("Scathe Zombies", opponent);
        startMainPhase();
    });

    function castParalyze() {
        const card = inHand("Paralyze");
        expect(game.stack.spellCast(caster, card, [creature])).toBe(true);
        passPriorityRound();
        const aura = caster.battlefield.objects.find(object => object.card === card.card);
        expect(aura.attachedTo).toBe(creature);
        expect(game.stack.objects).toHaveLength(1);
        expect(game.stack.objects[0]).toMatchObject({ source: aura, controller: caster });
        return aura;
    }

    test("the entry trigger taps on resolution even if the Aura has already left", () => {
        const aura = castParalyze();
        expect(creature.tapped).toBe(false);
        moveTestCard(aura, caster.graveyard);
        passPriorityRound();
        expect(creature.tapped).toBe(true);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        expect(creature.tapped).toBe(false);
    });

    test.each([ManaPaymentDecision.Pay, ManaPaymentDecision.Decline])("the creature's controller can %s during upkeep", decision => {
        const aura = castParalyze();
        passPriorityRound();
        const other = permanent("Scathe Zombies", opponent);
        gameEventManager.addEvent(new GameEvent_TapCard(other));
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        expect([creature.tapped, other.tapped]).toEqual([true, false]);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects).toHaveLength(1);
        expect(game.stack.objects[0]).toMatchObject({ source: aura, controller: caster });
        opponent.manaPool[ManaColour.B] = 4;
        passPriorityRound();
        const choice = game.pendingManaPaymentChoice;
        expect(choice).toMatchObject({ player: opponent, cost: "{4}" });
        choice.submit(opponent, decision);
        expect(creature.tapped).toBe(decision === ManaPaymentDecision.Decline);
        expect(opponent.manaPool[ManaColour.B]).toBe(decision === ManaPaymentDecision.Pay ? 0 : 4);
    });

    test("two Paralyzes can enchant the same tapped creature and paying once untaps it", () => {
        gameEventManager.addEvent(new GameEvent_TapCard(creature));
        castParalyze();
        passPriorityRound();
        castParalyze();
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        chooseTriggerOrder();
        expect(game.stack.objects).toHaveLength(2);
        opponent.manaPool[ManaColour.B] = 4;
        passPriorityRound();
        game.pendingManaPaymentChoice.submit(opponent, ManaPaymentDecision.Pay);
        expect(creature.tapped).toBe(false);
        passPriorityRound();
        expect(game.pendingManaPaymentChoice).toBeNull();
        expect(creature.tapped).toBe(false);
    });
});

describe("Pestilence", () => {
    test("each {B} activation deals a separate simultaneous batch to the creatures and players present on resolution", () => {
        startMainPhase();
        const source = permanent("Pestilence");
        const wall = permanent("Wall of Bone");
        const wisp = permanent("Will-o'-the-Wisp", opponent);
        caster.manaPool[ManaColour.B] = 2;
        for (let i = 0; i < 2; i++)
            playerActionManager.getCardActions(source, caster)[0].perform(caster);
        expect(caster.manaPool[ManaColour.B]).toBe(0);
        expect(game.stack.objects).toHaveLength(2);

        moveTestCard(source, caster.graveyard);
        const lateCreature = permanent("Scathe Zombies", opponent);
        const batches: Set<GameEvent_DealDamage["recipient"]>[] = [];
        gameEventManager.records.onBatch(events => {
            const hits = events.filter(event => event.type === GameRecordType.DamageDealt);
            if (hits.length) {
                expect(hits.every(hit => hit.source === source && hit.amount === 1)).toBe(true);
                batches.push(new Set(hits.map(hit => hit.recipient)));
            }
        });
        passPriorityRound();
        expect(batches).toEqual([new Set([wall, wisp, lateCreature, caster, opponent])]);
        expect(wisp.retired).toBe(true);
        expect([caster.life, opponent.life]).toEqual([19, 19]);
        passPriorityRound();
        expect(batches).toHaveLength(2);
        expect(batches[1]).toEqual(new Set([wall, lateCreature, caster, opponent]));
        expect(wall.damageTaken).toBe(2);
        expect(lateCreature.retired).toBe(true);
        expect([caster.life, opponent.life]).toEqual([18, 18]);
    });

    test("losing the last creature after the end step begins leaves Pestilence until the next end step", () => {
        startMainPhase();
        const source = permanent("Pestilence");
        const creature = permanent("Scathe Zombies", opponent);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(0);
        moveTestCard(creature, opponent.graveyard);
        expect(game.stack.objects).toHaveLength(0);
        stockLibrary(opponent);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.currentTurnPlayer()).toBe(opponent);
        expect(game.stack.objects[0]).toMatchObject({ source, controller: caster });
        passPriorityRound();
        expect(caster.graveyard.objects.at(-1).card).toBe(source.card);
    });

    test("a creature entering in response keeps Pestilence on the battlefield", () => {
        startMainPhase();
        const source = permanent("Pestilence");
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(1);
        permanent("Wall of Bone", opponent);
        passPriorityRound();
        expect(game.stack.objects).toHaveLength(0);
        expect(caster.battlefield.objects).toContain(source);
    });
});

describe("Sacrifice", () => {
    beforeEach(() => startMainPhase());

    function chooseCreature() {
        const card = inHand("Sacrifice");
        new PlayerActions.PlayCard(card).perform(caster);
        const choice = game.pendingResolutionChoice;
        expect(choice).toMatchObject({ player: caster, count: 1, sourceName: "Sacrifice" });
        return { card, choice };
    }

    test("pays {B} and sacrifices on casting, then adds mana using the creature's last battlefield mana value", () => {
        const swamp = permanent("Swamp");
        const original = permanent("Air Elemental", opponent);
        const copy = permanent("Scathe Zombies", opponent);
        CopyUtility.becomeCopyOf(copy, original);
        copy.controller = caster;
        const { choice } = chooseCreature();
        expect(choice.options).toEqual([copy]);
        expect(swamp.tapped).toBe(false);
        choice.submit(caster, [copy]);
        expect(swamp.tapped).toBe(true);
        expect(caster.manaPool[ManaColour.B]).toBe(0);
        expect(game.stack.objects).toHaveLength(1);
        expect(game.stack.objects[0]).toMatchObject({ name: "Sacrifice", targets: [] });
        const dead = opponent.graveyard.objects.at(-1);
        expect(dead.name).toBe("Scathe Zombies");
        moveTestCard(dead, opponent.hand);
        passPriorityRound();
        expect(caster.manaPool).toEqual([0, 0, 5, 0, 0, 0]);
    });

    test("countering the instant leaves both costs paid and produces no mana", () => {
        caster.manaPool[ManaColour.B] = 1;
        const creature = permanent("Scathe Zombies");
        const { card, choice } = chooseCreature();
        choice.submit(caster, [creature]);
        expect(game.stack.spellCast(opponent, inHand("Counterspell", opponent), [game.stack.objects[0]])).toBe(true);
        passPriorityRound();
        expect(game.stack.objects).toHaveLength(0);
        expect(caster.manaPool[ManaColour.B]).toBe(0);
        expect(caster.graveyard.objects.map(object => object.card)).toEqual([creature.card, card.card]);
    });

    test("a zero-mana-value token pays the cost and produces zero mana", () => {
        caster.manaPool[ManaColour.B] = 1;
        const token = moveTestCard(new CardObject(new Card({ ...def("Scathe Zombies"), cost: "" }, caster, CardKind.Token)), caster.battlefield);
        const { choice } = chooseCreature();
        choice.submit(caster, [token]);
        expect(token.retired).toBe(true);
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(caster.manaPool[ManaColour.B]).toBe(0);
    });
});

describe("Scavenging Ghoul", () => {
    test("counts both players' deaths, including tokens, before entry and while the trigger is on the stack", () => {
        startMainPhase();
        const token = moveTestCard(new CardObject(new Card(def("Scathe Zombies"), caster, CardKind.Token)), caster.battlefield);
        gameEventManager.addEvent(new GameEvent_SacrificePermanent(caster, token));
        const ghoul = permanent("Scavenging Ghoul");
        moveTestCard(inHand("Scathe Zombies"), caster.graveyard);
        moveTestCard(permanent("Swamp"), caster.graveyard);
        moveTestCard(permanent("Scathe Zombies"), game.exile);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(1);
        const victim = permanent("Scathe Zombies", opponent);
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(victim));
        expect(ghoul.counters.size).toBe(0);
        passPriorityRound();
        expect(ghoul.counters.get(CounterKind.Corpse)).toBe(2);

        stockLibrary(opponent);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.currentTurnPlayer()).toBe(opponent);
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(ghoul.counters.get(CounterKind.Corpse)).toBe(2);
    });

    test("spends a corpse counter on activation and regenerates only after the ability resolves", () => {
        startMainPhase();
        const ghoul = permanent("Scavenging Ghoul");
        expect(playerActionManager.getCardActions(ghoul, caster)).toEqual([]);
        moveTestCard(permanent("Scathe Zombies"), caster.graveyard);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        passPriorityRound();
        playerActionManager.getCardActions(ghoul, caster)[0].perform(caster);
        expect(ghoul.counters.size).toBe(0);
        expect(playerActionManager.getCardActions(ghoul, caster)).toEqual([]);
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(ghoul));
        expect(ghoul.zone).toBe(caster.battlefield);
        expect(ghoul.tapped).toBe(true);
        expect(gameEventManager.records.thisTurn(GameRecordType.ZoneChanged).some(move => move.oldObject === ghoul)).toBe(false);
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(ghoul));
        expect(ghoul.retired).toBe(true);
    });

    test("a Ghoul that leaves and returns before its end-step trigger resolves gets no counters", () => {
        startMainPhase();
        const ghoul = permanent("Scavenging Ghoul");
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        const returned = moveTestCard(moveTestCard(ghoul, caster.graveyard), caster.battlefield);
        passPriorityRound();
        expect(returned.counters.size).toBe(0);
    });
});

describe("Sengir Vampire", () => {
    test("flies and gains one counter per qualifying death, even when another source finishes the creature", () => {
        startMainPhase();
        const vampire = permanent("Sengir Vampire");
        const otherVampire = permanent("Sengir Vampire", opponent);
        const wall = permanent("Wall of Air", opponent);
        expect(vampire.hasKeyword(Keyword.Flying)).toBe(true);
        gameEventManager.addEvent(new GameEvent_DealDamage(vampire, wall, 1));
        gameEventManager.addEvent(new GameEvent_DealDamage(vampire, wall, 1));
        gameEventManager.addEvent(new GameEvent_DealDamage(permanent("Scathe Zombies"), wall, 3));
        expect(game.stack.objects).toHaveLength(1);
        expect(vampire.power).toBe(4);
        passPriorityRound();
        expect(vampire.counters.get(CounterKind.PlusOnePlusOne)).toBe(1);
        expect([vampire.power, vampire.toughness]).toEqual([5, 5]);
        expect(otherVampire.counters.size).toBe(0);
    });

    test("ignores prevented damage, damage from a previous turn, and damage to a creature that left and returned", () => {
        startMainPhase();
        const vampire = permanent("Sengir Vampire");
        const bear = permanent("Grizzly Bears", opponent);
        gameEventManager.addEvent(new GameEvent_DealDamage(vampire, bear, 1));
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(bear));
        expect(game.stack.objects).toHaveLength(0);

        const knight = permanent("White Knight", opponent);
        gameEventManager.addEvent(new GameEvent_DealDamage(vampire, knight, 1));
        expect(knight.damageTaken).toBe(0);
        gameEventManager.addEvent(new GameEvent_SacrificePermanent(opponent, knight));
        expect(game.stack.objects).toHaveLength(0);

        const zombie = permanent("Scathe Zombies");
        gameEventManager.addEvent(new GameEvent_DealDamage(vampire, zombie, 1));
        const returned = moveTestCard(moveTestCard(zombie, caster.hand), caster.battlefield);
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(returned));
        expect(game.stack.objects).toHaveLength(0);
    });

    test("simultaneous deaths trigger for each damaged creature, and a returning Vampire gets no counters from those triggers", () => {
        startMainPhase();
        const vampire = permanent("Sengir Vampire");
        const first = permanent("Grizzly Bears");
        const second = permanent("Grizzly Bears", opponent);
        gameEventManager.performSimultaneous([
            new GameEvent_DealDamage(vampire, first, 1),
            new GameEvent_DealDamage(vampire, second, 1),
        ]);
        gameEventManager.performSimultaneous([first, second, vampire].map(card => new GameEvent_DestroyPermanent(card)));
        game.checkState();
        chooseTriggerOrder();
        expect(game.stack.objects).toHaveLength(2);
        const returned = moveTestCard(caster.graveyard.objects.find(card => card.name === "Sengir Vampire"), caster.battlefield);
        passPriorityRound();
        passPriorityRound();
        expect(returned.counters.size).toBe(0);
    });
});

describe("Simulacrum", () => {
    test("totals damage dealt to its controller through resolution, gains life first, then deals fresh damage", () => {
        startMainPhase();
        const attacker = permanent("Scathe Zombies", opponent);
        const wall = permanent("Wall of Air");
        gameEventManager.addEvent(new GameEvent_DealDamage(attacker, caster, 2));
        expect(game.stack.spellCast(caster, inHand("Healing Salve"), [caster], undefined, 1)).toBe(true);
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_DealDamage(attacker, caster, 4)); // One gets through.
        gameEventManager.addEvent(new GameEvent_DealDamage(wall, opponent, 2));
        caster.life -= 3;
        expect(caster.life).toBe(14);

        expect(game.stack.spellCast(caster, inHand("Simulacrum"), [wall])).toBe(true);
        const spell = game.stack.objects.at(-1);
        gameEventManager.addEvent(new GameEvent_DealDamage(wall, caster, 1));
        const outcomes: GameRecordType[] = [];
        gameEventManager.records.on(GameRecordType.LifeGained, gain => {
            expect([gain.player, gain.amount]).toEqual([caster, 4]);
            outcomes.push(gain.type);
        });
        gameEventManager.records.on(GameRecordType.DamageDealt, hit => {
            expect(hit.source).toBe(spell);
            expect([hit.recipient, hit.amount]).toEqual([wall, 4]);
            outcomes.push(hit.type);
        });
        passPriorityRound();
        expect(outcomes).toEqual([GameRecordType.LifeGained, GameRecordType.DamageDealt]);
        expect(caster.life).toBe(17);
        expect(wall.damageTaken).toBe(4);
    });

    test("requires a creature you control and does nothing if control of the target changes", () => {
        startMainPhase();
        const vampire = permanent("Sengir Vampire");
        const enemy = permanent("Scathe Zombies", opponent);
        const swamp = permanent("Swamp");
        const spell = inHand("Simulacrum");
        gameEventManager.addEvent(new GameEvent_DealDamage(enemy, caster, 2));
        expect(game.stack.spellCast(caster, spell, [enemy])).toBe(false);
        expect(game.stack.spellCast(caster, spell, [swamp])).toBe(false);
        expect(game.stack.spellCast(caster, spell, [vampire])).toBe(true);
        vampire.controller = opponent;
        passPriorityRound();
        expect(caster.life).toBe(18);
        expect(vampire.damageTaken).toBe(0);
    });

    test("can resolve for zero after the turn the damage was dealt", () => {
        startMainPhase();
        const vampire = permanent("Sengir Vampire");
        gameEventManager.addEvent(new GameEvent_DealDamage(vampire, caster, 3));
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        const gain = vi.fn(), damage = vi.fn();
        gameEventManager.records.on(GameRecordType.LifeGained, gain);
        gameEventManager.records.on(GameRecordType.DamageDealt, damage);
        expect(game.stack.spellCast(caster, inHand("Simulacrum"), [vampire])).toBe(true);
        passPriorityRound();
        expect(gain).not.toHaveBeenCalled();
        expect(damage).not.toHaveBeenCalled();
        expect(caster.life).toBe(17);
    });
});

describe("Word of Command", () => {
    function command(target = opponent, controller = caster) {
        const word = inHand("Word of Command", controller);
        controller.manaPool[ManaColour.B] = 2;
        new PlayerActions.PlayCard(word).perform(controller);
        expect(game.pendingTargeter.validateTargets([controller])).toBe(false);
        game.pendingTargeter.onTargeted([target], controller);
        passPriorityRound();
    }

    test("the opponent casts Demonic Tutor, gets a response window, and receives the card chosen by Word's caster", () => {
        startMainPhase();
        const tutor = inHand("Demonic Tutor", opponent);
        const prize = addTestCard(def("Counterspell"), opponent, opponent.library);
        const swamps = [permanent("Swamp", opponent), permanent("Swamp", opponent), permanent("Swamp", opponent)];
        command();
        const hand = game.pendingResolutionChoice;
        expect(hand.visibility).toBe(CardChoiceVisibility.Private);
        expect(hand.presentation).toBe(CardChoicePresentation.SingleCardOnBoard);
        expect(hand.options).toEqual(opponent.hand.objects);
        hand.submit(opponent, [tutor]);
        expect(game.pendingResolutionChoice).toBe(hand);
        hand.submit(caster, [tutor]);
        const chooseLand = (land: typeof swamps[number]) => {
            const choice = game.pendingOptionChoice;
            const index = choice.options.findIndex(option => option.includes(`#${land.id} ·`));
            expect(index).toBeGreaterThanOrEqual(0);
            choice.submit(caster, index);
        };
        chooseLand(swamps[2]);
        expect(swamps.every(s => !s.tapped)).toBe(true);
        chooseLand(swamps[0]);
        expect(swamps.map(s => s.tapped)).toEqual([true, false, true]);
        expect(game.stack.objects).toHaveLength(1);
        expect(game.stack.objects[0]).toMatchObject({ name: "Demonic Tutor", caster: opponent, controller: opponent });
        expect(game.priorityPlayer).toBe(caster);
        expect(game.decisionMakerFor(opponent)).toBe(opponent);
        passPriorityRound();

        const search = game.pendingResolutionChoice;
        expect(search.player).toBe(opponent);
        expect(search.presentation).toBe(CardChoicePresentation.SingleCardList);
        expect(search.visibility).toBe(CardChoiceVisibility.Private);
        expect(game.decisionMakerFor(opponent)).toBe(caster);
        search.submit(opponent, [prize]);
        expect(game.pendingResolutionChoice).toBe(search);
        search.submit(caster, [prize]);
        expect(opponent.hand.objects.map(o => o.card)).toContain(prize.card);
        expect(game.decisionMakerFor(opponent)).toBe(opponent);
    });

    test("the opponent can counter the instructed spell before its resolution", () => {
        startMainPhase();
        const tutor = inHand("Demonic Tutor", opponent);
        const counter = inHand("Counterspell", opponent);
        opponent.manaPool[ManaColour.B] = 2;
        command();
        game.pendingResolutionChoice.submit(caster, [tutor]);
        gameEventManager.addEvent(new GameEvent_Advance(caster));
        opponent.manaPool[ManaColour.U] = 2;
        new PlayerActions.PlayCard(counter).perform(opponent);
        game.pendingTargeter.onTargeted([game.stack.objects[0]], opponent);
        passPriorityRound();
        expect(game.stack.objects).toHaveLength(0);
        expect(game.pendingResolutionChoice).toBeNull();
        expect(game.decisionMakerFor(opponent)).toBe(opponent);
    });

    test("X and targets are required choices made by the commanding player", () => {
        startMainPhase();
        const howl = inHand("Howl from Beyond", opponent);
        const creature = permanent("Scathe Zombies");
        opponent.manaPool[ManaColour.B] = 3;
        command();
        game.pendingResolutionChoice.submit(caster, [howl]);
        const x = game.pendingXChoice;
        expect(x.max).toBe(2);
        x.submit(opponent, 2);
        x.submit(caster, null);
        expect(game.pendingXChoice).toBe(x);
        x.submit(caster, 2);
        const targeter = game.pendingTargeter;
        expect(targeter.onCancelled).toBeUndefined();
        targeter.onTargeted([creature], opponent);
        expect(game.pendingTargeter).toBe(targeter);
        targeter.onTargeted([creature], caster);
        passPriorityRound();
        expect(creature.power).toBe(4);
    });

    test("the commanding player chooses Fireball's target count and pays for the extra target", () => {
        startMainPhase();
        const fireball = inHand("Fireball", opponent);
        opponent.manaPool[ManaColour.R] = 4;
        command();
        game.pendingResolutionChoice.submit(caster, [fireball]);
        game.pendingXChoice.submit(caster, 2);
        const count = game.pendingTargetCountChoice;
        count.submit(opponent, 1);
        count.submit(caster, null);
        expect(game.pendingTargetCountChoice).toBe(count);
        count.submit(caster, 2);
        game.pendingTargeter.onTargeted([caster, opponent], caster);
        expect(game.stack.objects[0]).toMatchObject({ caster: opponent, chosenX: 2, targets: [caster, opponent] });
        expect(opponent.manaPool[ManaColour.R]).toBe(0);
        passPriorityRound();
        expect([caster.life, opponent.life]).toEqual([19, 19]);
    });

    test("routes mode and additional-cost choices to the commanding player", () => {
        startMainPhase();
        const salve = inHand("Healing Salve", opponent);
        opponent.manaPool[ManaColour.W] = 1;
        command();
        game.pendingResolutionChoice.submit(caster, [salve]);
        const mode = game.pendingSpellModeChoice;
        mode.submit(opponent, 0);
        mode.submit(caster, null);
        expect(game.pendingSpellModeChoice).toBe(mode);
        mode.submit(caster, 0);
        game.pendingTargeter.onTargeted([caster], caster);
        passPriorityRound();
        expect(caster.life).toBe(23);

        const sacrifice = inHand("Sacrifice", opponent);
        const creature = permanent("Scathe Zombies", opponent);
        opponent.manaPool[ManaColour.B] = 1;
        command();
        game.pendingResolutionChoice.submit(caster, [sacrifice]);
        const additional = game.pendingResolutionChoice;
        expect(additional.cancel).toBeUndefined();
        additional.submit(opponent, [creature]);
        expect(game.pendingResolutionChoice).toBe(additional);
        additional.submit(caster, [creature]);
        expect(opponent.graveyard.objects.some(o => o.card === creature.card)).toBe(true);
        passPriorityRound();
        expect(opponent.manaPool[ManaColour.B]).toBe(3);
    });

    test("the commanding player makes as-enters choices before control returns", () => {
        startMainPhase();
        const terrain = inHand("Phantasmal Terrain", opponent);
        const land = permanent("Swamp", caster);
        opponent.manaPool[ManaColour.U] = 2;
        command();
        game.pendingResolutionChoice.submit(caster, [terrain]);
        game.pendingTargeter.onTargeted([land], caster);
        passPriorityRound();
        const choice = game.pendingBasicLandTypeChoice;
        choice.submit(opponent, BasicLandType.Forest);
        expect(game.pendingBasicLandTypeChoice).toBe(choice);
        choice.submit(caster, BasicLandType.Island);
        expect(land.subtypes).toContain(BasicLandType.Island);
        expect(opponent.battlefield.objects.some(card => card.card === terrain.card)).toBe(true);
        expect(game.decisionMakerFor(opponent)).toBe(opponent);
    });

    test("the mana restriction ends before the commanded Power Sink resolves", () => {
        startMainPhase();
        const ritual = inHand("Dark Ritual", opponent);
        const sink = inHand("Power Sink", opponent);
        const lotus = permanent("Black Lotus", opponent);
        opponent.manaPool[ManaColour.B] = 1;
        gameEventManager.addEvent(new GameEvent_Advance(caster));
        new PlayerActions.PlayCard(ritual).perform(opponent);
        const target = game.stack.objects[0];
        gameEventManager.addEvent(new GameEvent_Advance(opponent));
        opponent.manaPool[ManaColour.U] = 2;
        command();
        game.pendingResolutionChoice.submit(caster, [sink]);
        game.pendingXChoice.submit(caster, 1);
        game.pendingTargeter.onTargeted([target], caster);
        passPriorityRound();
        const payment = game.pendingOptionChoice;
        const activate = payment.options.findIndex(label => label.includes(lotus.logName));
        expect(activate).toBeGreaterThanOrEqual(0);
        payment.submit(caster, activate);
        game.pendingColourChoice.submit(caster, "B");
        const pay = game.pendingOptionChoice;
        pay.submit(caster, pay.options.indexOf("Pay {B}"));
        expect(opponent.manaPool[ManaColour.B]).toBe(2);
        expect(game.stack.objects).toEqual([target]);
        expect(game.decisionMakerFor(opponent)).toBe(opponent);
    });

    test("can decline to activate mana abilities when the pool cannot pay the spell", () => {
        startMainPhase();
        const ritual = inHand("Dark Ritual", opponent);
        const swamp = permanent("Swamp", opponent);
        command();
        game.pendingResolutionChoice.submit(caster, [ritual]);
        const payment = game.pendingOptionChoice;
        payment.submit(caster, payment.options.indexOf("Decline to activate mana abilities"));
        expect(opponent.hand.objects).toContain(ritual);
        expect(swamp.tapped).toBe(false);
        expect(game.priorityPlayer).toBe(caster);
    });

    test.each([false, true])("playing a land during resolution respects the turn's land allowance (used = %s)", used => {
        startMainPhase();
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        if (used) {
            stockLibrary(opponent);
            gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));
            new PlayerActions.PlayCard(inHand("Swamp", opponent)).perform(opponent);
        }
        const land = inHand("Island", opponent);
        gameEventManager.addEvent(new GameEvent_Advance(opponent));
        command();
        game.pendingResolutionChoice.submit(caster, [land]);
        expect(opponent.battlefield.objects.some(o => o.card === land.card)).toBe(!used);
        expect(gameEventManager.records.thisTurn(GameRecordType.LandPlayed)).toHaveLength(1);
        expect(game.stack.objects).toHaveLength(0);
    });

    test.each(["Island", "Demonic Tutor", "Siren's Call"])("an unplayable %s can be chosen and stays in hand", name => {
        startMainPhase();
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.SecondMain));
        const selected = inHand(name, opponent);
        inHand("Black Lotus", opponent);
        permanent("Black Lotus", opponent);
        opponent.manaPool[ManaColour.U] = 1;
        command();
        game.pendingResolutionChoice.submit(caster, [selected]);
        expect(opponent.hand.objects).toContain(selected);
        expect(game.stack.objects).toHaveLength(0);
        expect(opponent.battlefield.objects).toHaveLength(1);
        expect(game.priorityPlayer).toBe(caster);
    });
});

describe("Drain Life", () => {
    const def = cardData.find(card => card.name === "Drain Life");
    let card: CardObject;

    beforeEach(() => {
        startMainPhase();
        card = addTestCard(def, caster, caster.hand);
    });

    test("spends only black on X and caps the gain at the player's life before damage", () => {
        caster.manaPool[ManaColour.B] = 5;
        caster.manaPool[ManaColour.G] = 3;
        opponent.life = 2;
        new PlayerActions.PlayCard(card).perform(caster);
        const choice = game.pendingXChoice;
        expect(choice.max).toBe(4);
        choice.submit(caster, 5);
        expect(game.pendingXChoice).toBe(choice);
        choice.submit(caster, 4);
        game.pendingTargeter.onTargeted([opponent]);
        expect(caster.manaPool).toEqual([0, 0, 0, 0, 2, 0]);
        passPriorityRound();
        expect([caster.life, opponent.life]).toEqual([22, -2]);
    });

    test("uses the creature's full toughness despite existing damage", () => {
        const bears = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        gameEventManager.addEvent(new GameEvent_DealDamage(bears, bears, 1));
        expect(game.stack.spellCast(caster, card, [bears], 5)).toBe(true);
        passPriorityRound();
        expect(caster.life).toBe(22);
        expect(opponent.graveyard.objects[0].card).toBe(bears.card);
    });

    test.each([[0, 0, 0], [5, 2, 3], [5, 5, 0]])("X=%i with %i damage prevented gains %i life", (x, shield, dealt) => {
        if (shield)
            gameEventManager.startContinuousUntilEndOfTurn(card.abilities[0], {
                kind: ContinuousEffectKind.DamageEffect,
                rule: { kind: DamagePreventionKind.Points, target: opponent, amount: shield },
            });
        expect(game.stack.spellCast(caster, card, [opponent], x)).toBe(true);
        passPriorityRound();
        expect([caster.life, opponent.life]).toEqual([20 + dealt, 20 - dealt]);
    });

    test("counts both portions of a partially redirected hit after prevention", () => {
        const bears = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        gameEventManager.startContinuousUntilEndOfTurn(card.abilities[0], {
            kind: ContinuousEffectKind.DamageEffect,
            rule: { kind: DamageRedirectionKind.Points, recipient: opponent, destination: bears, amount: 2 },
        });
        gameEventManager.startContinuousUntilEndOfTurn(card.abilities[0], {
            kind: ContinuousEffectKind.DamageEffect,
            rule: { kind: DamagePreventionKind.Points, target: bears, amount: 1 },
        });
        expect(game.stack.spellCast(caster, card, [opponent], 4)).toBe(true);
        passPriorityRound();
        expect([caster.life, opponent.life, bears.damageTaken]).toEqual([23, 18, 1]);
    });

    test("gains no life if the target leaves before resolution", () => {
        const bears = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        expect(game.stack.spellCast(caster, card, [bears], 3)).toBe(true);
        moveTestCard(bears, opponent.hand);
        passPriorityRound();
        expect(caster.life).toBe(20);
    });
});

describe("Animate Dead", () => {
    const def = cardData.find(card => card.name === "Animate Dead");
    let spell: CardObject;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer(BASIC_DECK);
        opponent = game.addPlayer(BASIC_DECK);
        startMainPhase();
        spell = addTestCard(def, caster, caster.hand);
    });

    function resolveAura(target: CardObject) {
        expect(game.stack.spellCast(caster, spell, [target])).toBe(true);
        passPriorityRound();
        const aura = caster.battlefield.objects.find(object => object.card === spell.card);
        expect(aura?.attachedTo).toBe(target);
        expect(game.stack.objects).toHaveLength(1);
        expect(game.stack.objects[0]).toBeInstanceOf(StackAbility);
        return aura;
    }

    test("casts for {1}{B} targeting either graveyard, then returns only the enchanted creature", () => {
        const own = addTestCard(cardData[GRIZZLY_BEARS], caster, caster.graveyard);
        const theirs = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.graveyard);
        const other = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        const land = addTestCard(cardData[FOREST], opponent, opponent.graveyard);
        caster.manaPool[ManaColour.B] = 2;
        playerActionManager.getCardActions(spell, caster)[0].perform(caster);
        const picker = game.pendingTargeter;
        expect(picker.zone).toBe(ZoneKind.Graveyard);
        expect([own, theirs, other, land].map(card => picker.validateTargets([card]))).toEqual([true, true, false, false]);
        picker.onTargeted([theirs]);
        expect(caster.manaPool[ManaColour.B]).toBe(0);
        passPriorityRound();
        const [aura] = caster.battlefield.objects;
        expect(aura.attachedTo).toBe(theirs);
        expect(theirs.zone).toBe(opponent.graveyard);
        expect(theirs.power).toBe(2);

        passPriorityRound();
        const returned = caster.battlefield.objects.find(object => object.card === theirs.card);
        expect(aura.attachedTo).toBe(returned);
        expect(returned).toMatchObject({ owner: opponent, controller: caster, power: 1, toughness: 2 });
        expect(aura.canAttachTo(other)).toBe(false);
        expect(aura.canAttachTo(own)).toBe(false);
        expect(gameEventManager.performImmediate(new GameEvent_AttachPermanent(aura, other))).toBe(false);
        expect(aura.attachedTo).toBe(returned);
    });

    test("the enters trigger returns the card the Aura currently enchants", () => {
        const original = addTestCard(cardData[GRIZZLY_BEARS], caster, caster.graveyard);
        const replacement = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.graveyard);
        const aura = resolveAura(original);
        expect(gameEventManager.performImmediate(new GameEvent_AttachPermanent(aura, replacement))).toBe(true);
        moveTestCard(original, caster.hand);
        expect(aura.attachedTo).toBe(replacement);
        passPriorityRound();
        expect(aura.attachedTo?.card).toBe(replacement.card);
        expect(aura.attachedTo?.zone).toBe(caster.battlefield);
    });

    test("the spell loses its target when the card leaves and returns to the graveyard", () => {
        const card = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.graveyard);
        expect(game.stack.spellCast(caster, spell, [card])).toBe(true);
        const fresh = moveTestCard(moveTestCard(card, opponent.hand), opponent.graveyard);
        passPriorityRound();
        expect(fresh.zone).toBe(opponent.graveyard);
        expect(caster.graveyard.objects[0].card).toBe(spell.card);
        expect(game.stack.objects).toHaveLength(0);
    });

    test.each(["Aura", "creature card"])("removing the %s in response to the enters trigger stops the return", removed => {
        const card = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.graveyard);
        const aura = resolveAura(card);
        if (removed === "Aura")
            moveTestCard(aura, caster.hand);
        else
            moveTestCard(card, opponent.hand);
        passPriorityRound();
        expect(caster.battlefield.objects).toHaveLength(0);
        expect(opponent.graveyard.objects.includes(card)).toBe(removed === "Aura");
        expect(game.stack.objects).toHaveLength(0);
    });

    test("protection from black prevents reattachment and leaves a sacrifice trigger on the stack", () => {
        const knight = addTestCard(cardData.find(card => card.name === "White Knight"), opponent, opponent.graveyard);
        const aura = resolveAura(knight);
        passPriorityRound();
        const [returned] = caster.battlefield.objects;
        expect(returned.card).toBe(knight.card);
        expect(returned.power).toBe(2);
        expect(caster.graveyard.objects[0].card).toBe(aura.card);
        expect(game.stack.objects[0]).toBeInstanceOf(StackAbility);
        passPriorityRound();
        expect(opponent.graveyard.objects[0].card).toBe(knight.card);
    });

    test("changing control preserves the link and the creature's current controller sacrifices it", () => {
        const card = addTestCard(cardData[GRIZZLY_BEARS], caster, caster.graveyard);
        const aura = resolveAura(card);
        aura.controller = opponent;
        passPriorityRound();
        const [returned] = caster.battlefield.objects;
        expect(aura.attachedTo).toBe(returned);
        moveTestCard(aura, game.exile);
        expect(game.stack.objects[0]).toMatchObject({ controller: caster, source: aura });
        expect(returned.power).toBe(2);
        returned.controller = opponent;
        const sacrifices: GameEvent_SacrificePermanent[] = [];
        gameEventManager.onGamePerformed(GameEventType.SacrificePermanent,
            (event: GameEvent_SacrificePermanent) => sacrifices.push(event));
        passPriorityRound();
        expect(sacrifices).toHaveLength(1);
        expect(sacrifices[0].player).toBe(opponent);
        expect(caster.graveyard.objects[0].card).toBe(card.card);
    });

    test("the delayed sacrifice ignores a creature that leaves and comes back", () => {
        const card = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.graveyard);
        const aura = resolveAura(card);
        passPriorityRound();
        const left = moveTestCard(aura.attachedTo, opponent.hand);
        expect(caster.graveyard.objects[0].card).toBe(aura.card);
        const fresh = moveTestCard(left, opponent.battlefield);
        expect(game.stack.objects[0]).toBeInstanceOf(StackAbility);
        passPriorityRound();
        expect(fresh.zone).toBe(opponent.battlefield);
        expect(fresh.power).toBe(2);
    });

    test("loses its graveyard enchant ability even when the return is prevented", () => {
        const card = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.graveyard);
        const aura = resolveAura(card);
        const preventReturn = (check: EventCheck) => check.removeWhere(event =>
            event instanceof GameEvent_ChangeCardZone && event.oldObject === card);
        gameEventManager.onCheck(preventReturn);
        try {
            passPriorityRound();
        } finally {
            gameEventManager.offCheck(preventReturn);
        }
        expect(card.zone).toBe(opponent.graveyard);
        expect(caster.graveyard.objects[0].card).toBe(aura.card);
        expect(game.stack.objects[0]).toBeInstanceOf(StackAbility);
        passPriorityRound();
        expect(card.zone).toBe(opponent.graveyard);
        expect(game.stack.objects).toHaveLength(0);
    });

    test("waits for Clone's entry choice and enchants the resulting permanent", () => {
        const bears = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        const clone = addTestCard(cardData.find(card => card.name === "Clone"), opponent, opponent.graveyard);
        const aura = resolveAura(clone);
        passPriorityRound();
        game.pendingOptionalChoice.submit(caster, OptionalDecision.Accept);
        game.pendingResolutionChoice.submit(caster, [bears]);
        expect(aura.attachedTo).toMatchObject({ card: clone.card, name: bears.name, power: 1, toughness: 2 });
        expect(bears.power).toBe(2);
    });
});
