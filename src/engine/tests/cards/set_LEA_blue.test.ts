import { CopyUtility } from "@engine/CopyUtility";
import { AbilityPart_Landwalk } from "@engine/abilities/parts/AbilityPart_Landwalk";
import { type DamageDealt,GameRecordType,type ZoneChanged } from "@engine/events/GameRecord";
import { makeAbility } from "@engine/abilities";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { PlayerActions } from "@engine/actions";
import { type CardObject,type Permanent,type Spell,StackAbility } from "@engine/GameObject";
import { CombatManager } from "@engine/CombatManager";
import { GameEvent_Advance,GameEvent_CastSpell,GameEvent_ChangeCardZone,GameEvent_Cleanup,GameEvent_DealDamage,GameEvent_DeclareAttacker,GameEvent_DestroyPermanent,GameEvent_DrawCard,GameEvent_GoToNextTurn,GameEvent_GoToStep,GameEvent_StepStart,GameEvent_TapCard,GameEvent_UntapCard,ManaPaymentDecision,OptionalDecision } from "@engine/events";
import { GameEvent_AttachPermanent } from "@engine/events/GameEvent_AttachPermanent";
import { ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager,{ type EventCheck,GameEventType } from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { ManaColour } from "@engine/mana";
import Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import { chooseTriggerOrder, addTestCard,chooseEarliestTimestamps,keepGraveyardOrder,ANCESTRAL_RECALL,BASIC_DECK,FOREST,GRIZZLY_BEARS,MONS_GOBLIN_RAIDERS,MOUNTAIN,moveTestCard,passPriorityRound,startMainPhase,startTestGame,stockLibrary } from "@engine/tests/testData";
import { BasicLandType,type CardColour,type CardDef,cardColours,CardType,Keyword } from "~/defs";
import { cardData } from "~/index";

describe("Ancestral Recall", () => {
    let caster: Player;
    let opponent: Player;
    let island: Permanent;
    let recall: CardObject;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer(BASIC_DECK);
        opponent = game.addPlayer(BASIC_DECK);
        startTestGame();
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Main));

        island = addTestCard(cardData.find(card => card.name === "Island"), caster, caster.battlefield);
        recall = addTestCard(cardData[ANCESTRAL_RECALL], caster, caster.hand);
    });

    function beginCasting() {
        const [action] = playerActionManager.getCardActions(recall, caster);
        action.perform(caster);
        expect(game.pendingTargeter?.source).toBe(recall);
        return game.pendingTargeter;
    }

    test.each(["caster", "opponent"])("only the chosen %s draws three cards", recipient => {
        const target = recipient === "caster" ? caster : opponent;
        const resolveSpell = vi.spyOn(game.stack, "resolveSpell");
        const request = beginCasting();

        expect(island.tapped).toBe(false);
        expect(recall.zone).toBe(caster.hand);
        expect(game.stack.objects).toHaveLength(0);
        expect(resolveSpell).not.toHaveBeenCalled();

        request.onTargeted([target]);
        request.onTargeted([target]);
        passPriorityRound();

        expect(resolveSpell).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ card: recall.card, targets: [target] }));
        expect(game.pendingTargeter).toBeNull();
        expect(island.tapped).toBe(true);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        expect(caster.graveyard.objects.map(object => object.card)).toContain(recall.card);
        expect(caster.hand.objects).toHaveLength(target === caster ? 10 : 7);
        expect(opponent.hand.objects).toHaveLength(target === opponent ? 10 : 7);
    });

    test("each draw uses the top of the library after the previous draw's follow-ups", () => {
        const next = addTestCard(cardData[FOREST], opponent, opponent.library);
        const first = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.library);
        const inserted = addTestCard(cardData[FOREST], opponent, opponent.hand);
        const drawn: CardObject["card"][] = [];
        const afterDraw = (event: ZoneChanged) => {
            if (event.oldZone !== opponent.library || event.newZone !== opponent.hand)
                return;

            drawn.push(event.oldObject.card);
            if (event.oldObject === first) {
                gameEventManager.onResolved(() => {
                    gameEventManager.addEvent(new GameEvent_ChangeCardZone(inserted, opponent.library));
                });
            }
        };
        const stopObservingMoves = gameEventManager.records.on(GameRecordType.ZoneChanged, afterDraw);
        try {
            beginCasting().onTargeted([opponent]);
            passPriorityRound();
        } finally {
            stopObservingMoves();
        }

        expect(drawn).toEqual([first.card, inserted.card, next.card]);
        expect(caster.graveyard.objects.map(object => object.card)).toContain(recall.card);
    });

    test("rejects a missing target, a card, and a player outside the game", () => {
        gameEventManager.addEvent(new GameEvent_CastSpell(caster, recall));
        expect(recall.zone).toBe(caster.hand);

        const request = beginCasting();
        request.onTargeted([]);
        request.onTargeted([island]);
        request.onTargeted([new Player(2, [])]);

        expect(game.pendingTargeter).toBe(request);
        expect(island.tapped).toBe(false);
        expect(recall.zone).toBe(caster.hand);
        request.onTargeted([opponent]);
        passPriorityRound();
        expect(opponent.hand.objects).toHaveLength(10);
    });

    test("cancelling preserves the spell and mana and allows another attempt", () => {
        caster.manaPool[ManaColour.U] = 1;
        const request = beginCasting();

        request.onCancelled();
        request.onTargeted([opponent]);

        expect(game.pendingTargeter).toBeNull();
        expect(recall.zone).toBe(caster.hand);
        expect(island.tapped).toBe(false);
        expect(caster.manaPool[ManaColour.U]).toBe(1);
        expect(opponent.hand.objects).toHaveLength(7);

        beginCasting().onTargeted([opponent]);
        passPriorityRound();
        expect(caster.graveyard.objects.map(object => object.card)).toContain(recall.card);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        expect(opponent.hand.objects).toHaveLength(10);
    });
});

describe("Lord of Atlantis", () => {
    const def = cardData.find(card => card.name === "Lord of Atlantis");
    const merfolk: CardDef = {
        ...cardData[GRIZZLY_BEARS],
        name: "Test Merfolk",
        subtypes: ["Merfolk"],
        power: 1,
        toughness: 1,
    };
    let caster: Player;
    let opponent: Player;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer(BASIC_DECK);
        opponent = game.addPlayer(BASIC_DECK);
    });

    test("casts for {U}{U} and gives other Merfolk on both sides +1/+1 and islandwalk", () => {
        startMainPhase();
        const card = addTestCard(def, caster, caster.hand);
        const friendly = addTestCard(merfolk, caster, caster.battlefield);
        const opposing = addTestCard(merfolk, opponent, opponent.hand);
        const bear = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        caster.manaPool[ManaColour.U] = 1;
        caster.manaPool[ManaColour.G] = 1;
        expect(playerActionManager.getCardActions(card, caster)).toHaveLength(0);

        caster.manaPool[ManaColour.U] = 2;
        const [cast] = playerActionManager.getCardActions(card, caster);
        cast.perform(caster);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        expect(friendly).toMatchObject({ power: 1, toughness: 1 });

        passPriorityRound();
        const lord = caster.battlefield.objects.find(object => object.card === card.card);
        expect(lord).toMatchObject({ power: 2, toughness: 2 });
        expect(AbilityPart_Landwalk.hasLandwalk(lord, BasicLandType.Island)).toBe(false);
        expect(opposing).toMatchObject({ power: 1, toughness: 1 });
        expect(AbilityPart_Landwalk.hasLandwalk(opposing, BasicLandType.Island)).toBe(false);
        expect(bear).toMatchObject({ power: 2, toughness: 2 });
        expect(AbilityPart_Landwalk.hasLandwalk(bear, BasicLandType.Island)).toBe(false);

        const opposingPermanent = moveTestCard(opposing, opponent.battlefield);
        for (const recipient of [friendly, opposingPermanent]) {
            expect(recipient).toMatchObject({ power: 2, toughness: 2 });
            expect(AbilityPart_Landwalk.hasLandwalk(recipient, BasicLandType.Island)).toBe(true);
        }
        opposingPermanent.subtypes = ["Bear"];
        expect(opposingPermanent).toMatchObject({ power: 1, toughness: 1 });
        expect(AbilityPart_Landwalk.hasLandwalk(opposingPermanent, BasicLandType.Island)).toBe(false);
        opposingPermanent.subtypes = merfolk.subtypes;
        expect(opposingPermanent).toMatchObject({ power: 2, toughness: 2 });
        expect(AbilityPart_Landwalk.hasLandwalk(opposingPermanent, BasicLandType.Island)).toBe(true);
    });

    test("two Lords grant each other islandwalk and stack their bonuses on other Merfolk", () => {
        const lord = addTestCard(def, caster, caster.battlefield);
        const otherLord = addTestCard(def, opponent, opponent.battlefield);
        const friendly = addTestCard(merfolk, caster, caster.battlefield);
        const blocker = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        addTestCard(cardData.find(card => card.name === BasicLandType.Island), opponent, opponent.battlefield);
        for (const recipient of [lord, otherLord, friendly]) {
            expect(recipient).toMatchObject({ power: 3, toughness: 3 });
            expect(AbilityPart_Landwalk.hasLandwalk(recipient, BasicLandType.Island)).toBe(true);
        }

        startTestGame({ allowAutoSkip: false });
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        new PlayerActions.DeclareAttacker(lord).perform(caster, [opponent]);
        gameEventManager.addEvent(new GameEvent_Advance(caster));
        expect(CombatManager.canBlockAttacker(blocker, lord)).toBe(false);

        moveTestCard(otherLord, opponent.graveyard);
        expect(lord).toMatchObject({ power: 2, toughness: 2 });
        expect(AbilityPart_Landwalk.hasLandwalk(lord, BasicLandType.Island)).toBe(false);
        expect(CombatManager.canBlockAttacker(blocker, lord)).toBe(true);
        expect(friendly).toMatchObject({ power: 2, toughness: 2 });
        expect(AbilityPart_Landwalk.hasLandwalk(friendly, BasicLandType.Island)).toBe(true);

        moveTestCard(lord, caster.graveyard);
        expect(friendly).toMatchObject({ power: 1, toughness: 1 });
        expect(AbilityPart_Landwalk.hasLandwalk(friendly, BasicLandType.Island)).toBe(false);
    });
});

describe("Braingeyser", () => {
    const def = cardData.find(card => card.name === "Braingeyser");
    let caster: Player;
    let opponent: Player;
    let card: CardObject;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer(BASIC_DECK);
        opponent = game.addPlayer(BASIC_DECK);
        startMainPhase();
        card = addTestCard(def, caster, caster.hand);
    });

    test("requires two blue mana and draws the chosen number for the targeted player", () => {
        caster.manaPool[ManaColour.G] = 3;
        caster.manaPool[ManaColour.U] = 1;
        expect(playerActionManager.getCardActions(card, caster)).toHaveLength(0);
        caster.manaPool[ManaColour.U] = 2;
        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        expect(game.pendingXChoice.max).toBe(3);
        game.pendingXChoice.submit(caster, 2);
        const targeting = game.pendingTargeter;
        expect(targeting.validateTargets([])).toBe(false);
        expect(targeting.validateTargets([addTestCard(cardData[FOREST], opponent, opponent.battlefield)])).toBe(false);
        expect(targeting.validateTargets([caster])).toBe(true);
        targeting.onTargeted([opponent]);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        expect(caster.manaPool[ManaColour.G]).toBe(1);

        const drawn = opponent.library.getTopXCards(2).reverse().map(object => object.card);
        const hand = opponent.hand.objects.map(object => object.card);
        const casterHandSize = caster.hand.objects.length;
        passPriorityRound();
        expect(opponent.hand.objects.map(object => object.card)).toEqual([...hand, ...drawn]);
        expect(caster.hand.objects).toHaveLength(casterHandSize);
        expect(caster.graveyard.objects.at(-1)?.card).toBe(card.card);
    });

    test("X = 0 still costs {U}{U} and requires a player target", () => {
        caster.manaPool[ManaColour.U] = 2;
        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        expect(game.pendingXChoice.max).toBe(0);
        game.pendingXChoice.submit(caster, 0);
        expect(game.pendingTargeter.validateTargets([])).toBe(false);
        game.pendingTargeter.onTargeted([caster]);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        const library = [...caster.library.objects];
        passPriorityRound();
        expect(caster.library.objects).toEqual(library);
        expect(caster.graveyard.objects.at(-1)?.card).toBe(card.card);
    });
});

describe("Blue Elemental Blast", () => {
    const blast = cardData.find(card => card.name === "Blue Elemental Blast");
    const goblins = cardData[MONS_GOBLIN_RAIDERS];
    let caster: Player;
    let opponent: Player;
    let card: CardObject;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer(BASIC_DECK);
        opponent = game.addPlayer(BASIC_DECK);
        startMainPhase();
        card = addTestCard(blast, caster, caster.hand);
        caster.manaPool[ManaColour.U] = 1;
    });

    test("pays {U} to counter a red spell and leaves the red permanent alone", () => {
        const permanent = addTestCard(goblins, opponent, opponent.battlefield);
        const red = addTestCard(goblins, opponent, opponent.hand);
        const green = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.hand);
        expect(game.stack.spellCast(opponent, green)).toBe(true);
        expect(game.stack.spellCast(opponent, red)).toBe(true);
        const [greenSpell, redSpell] = game.stack.objects;

        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        expect(game.pendingSpellModeChoice.options).toEqual([
            { text: "Counter target red spell.", enabled: true },
            { text: "Destroy target red permanent.", enabled: true },
        ]);
        game.pendingSpellModeChoice.submit(caster, 0);
        expect(game.pendingTargeter.validateTargets([permanent])).toBe(false);
        expect(game.pendingTargeter.validateTargets([greenSpell])).toBe(false);
        game.pendingTargeter.onTargeted([redSpell]);
        expect(caster.manaPool[ManaColour.U]).toBe(0);

        passPriorityRound();
        expect(game.stack.objects).toEqual([greenSpell]);
        expect(opponent.battlefield.objects).toEqual([permanent]);
        expect(opponent.graveyard.objects.map(object => object.card)).toEqual([red.card]);
        expect(caster.graveyard.objects.map(object => object.card)).toEqual([card.card]);
    });

    test("offers destruction only when a red permanent is the only legal target", () => {
        const green = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        expect(playerActionManager.getCardActions(card, caster)).toHaveLength(0);
        const permanent = addTestCard(goblins, caster, caster.battlefield);
        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        expect(game.pendingSpellModeChoice.options.map(option => option.enabled)).toEqual([false, true]);
        game.pendingSpellModeChoice.submit(caster, 1);
        expect(game.pendingTargeter.validateTargets([green])).toBe(false);
        game.pendingTargeter.onTargeted([permanent]);
        passPriorityRound();
        expect(caster.graveyard.objects.map(object => object.card)).toEqual([permanent.card, card.card]);
    });

    test.each([0, 1])("rechecks the target's colour when mode %i resolves", mode => {
        const red = addTestCard(goblins, opponent, opponent.hand);
        let target: CardObject;
        if (mode === 0) {
            expect(game.stack.spellCast(opponent, red)).toBe(true);
            target = game.stack.objects[0] as Spell;
        } else {
            target = moveTestCard(red, opponent.battlefield);
        }
        expect(game.stack.spellCast(caster, card, [target], 0, mode)).toBe(true);
        const purelace = addTestCard(cardData.find(def => def.name === "Purelace"), opponent, opponent.hand);
        expect(game.stack.spellCast(opponent, purelace, [target])).toBe(true);
        game.stack.resolveAll();

        expect(opponent.battlefield.objects.map(object => object.card)).toEqual([red.card]);
        expect(caster.graveyard.objects.map(object => object.card)).toEqual([card.card]);
    });
});

describe("Animate Artifact", () => {
    const animate = cardData.find(card => card.name === "Animate Artifact");
    const prism = cardData.find(card => card.name === "Celestial Prism");
    let caster: Player;
    let opponent: Player;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer([]);
        opponent = game.addPlayer([]);
    });

    function enchant(target: Permanent, def = animate) {
        const card = addTestCard(def, caster, caster.hand);
        expect(game.stack.spellCast(caster, card, [target])).toBe(true);
        passPriorityRound();
        return caster.battlefield.objects.find(permanent => permanent.card === card.card);
    }

    test("casts for {3}{U} and animates an opponent's artifact without changing control or abilities", () => {
        startMainPhase();
        const artifact = addTestCard(prism, opponent, opponent.battlefield);
        const bear = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        const aura = addTestCard(animate, caster, caster.hand);
        caster.manaPool[ManaColour.Colourless] = 4;
        expect(playerActionManager.getCardActions(aura, caster)).toHaveLength(0);
        caster.manaPool[ManaColour.Colourless] = 3;
        caster.manaPool[ManaColour.U] = 1;
        playerActionManager.getCardActions(aura, caster)[0].perform(caster);
        expect(game.pendingTargeter.validateTargets([bear])).toBe(false);
        game.pendingTargeter.onTargeted([artifact]);
        passPriorityRound();
        expect(caster.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        expect(artifact).toMatchObject({ controller: opponent, power: 3, toughness: 3, types: [CardType.Artifact, CardType.Creature] });
        expect(artifact.abilities[0].def.isManaAbility).toBe(true);
        expect(artifact.canPayTapCost).toBe(false);

        const strength = enchant(artifact, cardData.find(card => card.name === "Holy Strength"));
        expect(artifact).toMatchObject({ power: 4, toughness: 5 });
        const [animation] = caster.battlefield.objects;
        moveTestCard(animation, caster.graveyard);
        expect(artifact.types).toEqual([CardType.Artifact]);
        expect(artifact.canPayTapCost).toBe(true);
        expect(caster.graveyard.objects.map(card => card.card)).toContain(strength.card);
    });

    test("leaves an existing artifact creature's power and toughness alone", () => {
        startMainPhase();
        const creature = addTestCard({ ...prism, types: [CardType.Artifact, CardType.Creature], power: 1, toughness: 4 }, caster, caster.battlefield);
        expect(enchant(creature).attachedTo).toBe(creature);
        expect(creature).toMatchObject({ power: 1, toughness: 4 });
    });

    test("a zero-mana artifact becomes 0/0 and goes to the graveyard with its Aura", () => {
        startMainPhase();
        const artifact = addTestCard(cardData.find(card => card.name === "Black Lotus"), opponent, opponent.battlefield);
        enchant(artifact);
        expect(opponent.graveyard.objects.map(card => card.card)).toContain(artifact.card);
        expect(caster.graveyard.objects.map(card => card.def)).toContain(animate);
    });

    test("an established artifact can attack and leaves combat when the last animation ends", () => {
        const artifact = addTestCard(prism, caster, caster.battlefield);
        startMainPhase();
        const first = enchant(artifact);
        const second = enchant(artifact);
        const fresh = addTestCard(prism, caster, caster.battlefield);
        enchant(fresh);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        expect(CombatManager.canAttack(fresh)).toBe(false);
        new PlayerActions.DeclareAttacker(artifact).perform(caster, [opponent]);
        expect(CombatManager.attackingCreatures.has(artifact)).toBe(true);
        moveTestCard(first, caster.graveyard);
        expect(artifact.power).toBe(3);
        expect(CombatManager.attackingCreatures.has(artifact)).toBe(true);
        moveTestCard(second, caster.graveyard);
        expect(CombatManager.attackingCreatures.has(artifact)).toBe(false);
    });
});

describe("Clone", () => {
    const clone = cardData.find(card => card.name === "Clone");
    let player: Player;
    let opponent: Player;

    beforeEach(() => {
        Game.init();
        player = game.addPlayer([]);
        opponent = game.addPlayer([]);
        startMainPhase();
    });

    function cast(name: string, targets: (CardObject | Player)[] = []) {
        const card = addTestCard(cardData.find(def => def.name === name), player, player.hand);
        expect(game.stack.spellCast(player, card, targets)).toBe(true);
        return card.card;
    }

    function choose(original: Permanent) {
        game.pendingOptionalChoice.submit(player, OptionalDecision.Accept);
        expect(game.pendingResolutionChoice.options).toContain(original);
        game.pendingResolutionChoice.submit(player, [original]);
    }

    function copy(original: Permanent) {
        const physical = cast("Clone");
        passPriorityRound();
        choose(original);
        return player.battlefield.objects.find(permanent => permanent.card === physical);
    }

    test("pays {3}{U}, needs no casting target, and goes to the graveyard at zero toughness", () => {
        const card = addTestCard(clone, player, player.hand);
        player.manaPool[ManaColour.Colourless] = 3;
        expect(playerActionManager.getCardActions(card, player)).toHaveLength(0);
        player.manaPool[ManaColour.U] = 1;
        playerActionManager.getCardActions(card, player)[0].perform(player);
        expect(game.pendingTargeter).toBeFalsy();
        expect(game.pendingOptionalChoice).toBeNull();
        expect(player.manaPool.every(amount => !amount)).toBe(true);
        passPriorityRound();
        expect(player.graveyard.objects[0].card).toBe(card.card);
    });

    test("can decline even with a creature present", () => {
        addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        const physical = cast("Clone");
        passPriorityRound();
        game.pendingOptionalChoice.submit(player, OptionalDecision.Decline);
        expect(player.graveyard.objects[0].card).toBe(physical);
    });

    test("copies an opposing Serra Angel's printed characteristics and native abilities", () => {
        const angel = addTestCard(cardData.find(def => def.name === "Serra Angel"), opponent, opponent.battlefield);
        cast("Holy Strength", [angel]);
        passPriorityRound();
        cast("Lance", [angel]);
        passPriorityRound();
        angel.tapped = true;
        angel.damageTaken = 3;
        expect(angel.hasKeyword(Keyword.FirstStrike)).toBe(true);
        expect(angel.power).toBe(5);

        const copyAngel = copy(angel);
        expect(copyAngel).toMatchObject({
            name: "Serra Angel", cost: angel.cost, colours: new Set(["W"]), subtypes: ["Angel"],
            power: 4, toughness: 4, damageTaken: 0, tapped: false, owner: player, controller: player,
            controlledSinceTurnStart: false, isCopy: true,
        });
        expect(copyAngel.hasKeyword(Keyword.Flying)).toBe(true);
        expect(copyAngel.hasKeyword(Keyword.Vigilance)).toBe(true);
        expect(copyAngel.hasKeyword(Keyword.FirstStrike)).toBe(false);
        expect(copyAngel.abilities.every(ability => ability.source === copyAngel)).toBe(true);
        moveTestCard(angel, opponent.graveyard);
        expect(copyAngel.power).toBe(4);
    });

    test("chooses from the battlefield at entry, including a creature with protection from blue", () => {
        const bear = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        const other = addTestCard(cardData[MONS_GOBLIN_RAIDERS], player, player.battlefield);
        cast("Blue Ward", [bear]);
        passPriorityRound();
        cast("Clone");
        cast("Swords to Plowshares", [other]);
        passPriorityRound();
        passPriorityRound();
        game.pendingOptionalChoice.submit(player, OptionalDecision.Accept);
        expect(game.pendingResolutionChoice.options).toEqual([bear]);
        game.pendingResolutionChoice.submit(player, [bear]);
        expect(player.battlefield.objects.at(-1).name).toBe("Grizzly Bears");
    });

    test("can choose an animated Celestial Prism and activate the copied noncreature artifact", () => {
        const prism = addTestCard(cardData.find(def => def.name === "Celestial Prism"), opponent, opponent.battlefield);
        cast("Animate Artifact", [prism]);
        passPriorityRound();
        const copied = copy(prism);
        expect(copied.types).toEqual([CardType.Artifact]);
        expect(copied.colours.size).toBe(0);
        player.manaPool[ManaColour.Colourless] = 2;
        playerActionManager.getCardActions(copied, player)[0].perform(player);
        game.pendingColourChoice.submit(player, "G");
        expect(player.manaPool[ManaColour.G]).toBe(1);
        expect(copied.tapped).toBe(true);
        expect(prism.tapped).toBe(false);
    });

    test("Purelace on the original and on the Clone spell apply independently of copy chains", () => {
        const bears = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        cast("Purelace", [bears]);
        passPriorityRound();
        const first = copy(bears);
        expect(first.colours).toEqual(new Set(["G"]));
        cast("Clone");
        cast("Purelace", [game.stack.objects.at(-1) as Spell]);
        passPriorityRound();
        passPriorityRound();
        choose(first);
        const white = player.battlefield.objects.at(-1);
        expect(white.colours).toEqual(new Set(["W"]));
        expect(copy(white).colours).toEqual(new Set(["G"]));
    });

    test("a copied Personal Incarnation dies for Clone's owner and Resurrection offers a fresh choice", () => {
        const original = addTestCard(cardData.find(def => def.name === "Personal Incarnation"), opponent, opponent.battlefield);
        const incarnation = copy(original);
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(incarnation));
        passPriorityRound();
        expect(player.life).toBe(10);
        expect(opponent.life).toBe(20);
        const grave = player.graveyard.objects[0];
        expect(grave.name).toBe("Clone");
        const bears = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        cast("Resurrection", [grave]);
        passPriorityRound();
        choose(bears);
        expect(player.battlefield.objects[0]).toMatchObject({ card: grave.card, name: "Grizzly Bears" });
    });
});

describe("Copy Artifact", () => {
    const def = cardData.find(card => card.name === "Copy Artifact");
    const lotus = cardData.find(card => card.name === "Black Lotus");
    let player: Player;
    let opponent: Player;

    beforeEach(() => {
        Game.init();
        player = game.addPlayer([]);
        opponent = game.addPlayer([]);
        startMainPhase();
    });

    test.each([false, true])("can enter as a plain enchantment (artifact available: %s)", available => {
        if (available)
            addTestCard(lotus, opponent, opponent.battlefield);
        const card = addTestCard(def, player, player.hand);
        player.manaPool[ManaColour.Colourless] = 1;
        expect(playerActionManager.getCardActions(card, player)).toHaveLength(0);
        player.manaPool[ManaColour.U] = 1;
        playerActionManager.getCardActions(card, player)[0].perform(player);
        expect(player.manaPool.every(amount => amount === 0)).toBe(true);
        expect(game.pendingTargeter).toBeFalsy();
        passPriorityRound();
        if (available)
            game.pendingOptionalChoice.submit(player, OptionalDecision.Decline);
        expect(game.hasPendingPlayerInput).toBe(false);
        expect(player.battlefield.objects[0]).toMatchObject({
            card: card.card, def, isCopy: false, types: [CardType.Enchantment], colours: new Set(["U"]),
        });
    });

    test("copies an opposing Black Lotus, adds enchantment, and sacrifices the copy for mana", () => {
        const original = addTestCard(lotus, opponent, opponent.battlefield);
        original.tapped = true;
        addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
        const card = addTestCard(def, player, player.hand);
        expect(game.stack.spellCast(player, card)).toBe(true);
        passPriorityRound();
        game.pendingOptionalChoice.submit(player, OptionalDecision.Accept);
        expect(game.pendingResolutionChoice.options).toEqual([original]);
        game.pendingResolutionChoice.submit(player, [original]);

        const copy = player.battlefield.objects.at(-1);
        expect(copy).toMatchObject({
            card: card.card, name: lotus.name, types: [CardType.Artifact, CardType.Enchantment],
            colours: new Set(), cost: original.cost, tapped: false, isCopy: true,
        });
        playerActionManager.getCardActions(copy, player)[0].perform(player);
        game.pendingColourChoice.submit(player, "U");
        expect(player.manaPool[ManaColour.U]).toBe(3);
        expect(player.graveyard.objects[0].def).toBe(def);
        expect(opponent.battlefield.objects).toEqual([original]);
        expect(original.types).toEqual([CardType.Artifact]);
    });
});

describe("Control Magic", () => {
    const def = cardData.find(card => card.name === "Control Magic");
    let caster: Player;
    let opponent: Player;
    let creature: Permanent;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer([]);
        opponent = game.addPlayer([]);
        creature = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        startMainPhase();
    });

    function enchant(player: Player, target: Permanent) {
        const card = addTestCard(def, player, player.hand);
        expect(game.stack.spellCast(player, card, [target])).toBe(true);
        passPriorityRound();
        return player.battlefield.objects.find(object => object.card === card.card);
    }

    test("pays {2}{U}{U}, takes the existing creature, and returns it when the Aura leaves", () => {
        const card = addTestCard(def, caster, caster.hand);
        const land = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        caster.manaPool[ManaColour.U] = 4;
        creature.tapped = true;
        creature.damageTaken = 1;
        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        expect(game.pendingTargeter.validateTargets([land])).toBe(false);
        game.pendingTargeter.onTargeted([creature]);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        expect(creature.controller).toBe(opponent);
        passPriorityRound();

        const aura = caster.battlefield.objects.find(object => object.card === card.card);
        expect(aura.attachedTo).toBe(creature);
        expect(caster.battlefield.objects).toContain(creature);
        expect(opponent.battlefield.objects).toEqual([land]);
        expect(creature).toMatchObject({ controller: caster, owner: opponent, tapped: true, damageTaken: 1 });
        expect(creature.controlledSinceTurnStart).toBe(false);

        moveTestCard(aura, caster.graveyard);
        expect(creature.zone).toBe(opponent.battlefield);
        expect(creature.controller).toBe(opponent);
        expect(creature.retired).toBe(false);
    });

    test("simultaneously losing both Auras keeps an attacker under its original controller", () => {
        const older = enchant(caster, creature);
        const newer = enchant(opponent, creature);
        stockLibrary(opponent);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        new PlayerActions.DeclareAttacker(creature).perform(opponent, [caster]);
        expect(CombatManager.attackingCreatures.get(creature)).toBe(caster);

        gameEventManager.performSimultaneous([
            new GameEvent_DestroyPermanent(newer), new GameEvent_DestroyPermanent(older),
        ]);
        expect(creature.controller).toBe(opponent);
        expect(creature.controlledSinceTurnStart).toBe(true);
        expect(CombatManager.attackingCreatures.get(creature)).toBe(caster);
    });

    test("the newest attachment wins and reattaching restores the older effect", () => {
        const older = enchant(caster, creature);
        const newer = enchant(opponent, creature);
        expect(creature.controller).toBe(opponent);

        const other = addTestCard(cardData[GRIZZLY_BEARS], caster, caster.battlefield);
        gameEventManager.addEvent(new GameEvent_AttachPermanent(newer, other));
        expect(creature.controller).toBe(caster);
        expect(other.controller).toBe(opponent);
        gameEventManager.addEvent(new GameEvent_AttachPermanent(older, other));
        expect(creature.controller).toBe(opponent);
        expect(other.controller).toBe(caster);

        moveTestCard(newer, opponent.graveyard);
        expect(other.controller).toBe(caster);
        older.controller = opponent;
        expect(other.controller).toBe(opponent);
        moveTestCard(older, caster.graveyard);
        expect(other.controller).toBe(caster);
    });
});

describe("Counterspell", () => {
    test("rejects a triggered ability and cannot counter a new casting of the same card", () => {
        Game.init();
        const player = game.addPlayer([]);
        const opponent = game.addPlayer([]);
        startMainPhase();
        const counter = addTestCard(cardData.find(def => def.name === "Counterspell"), player, player.hand);
        const incarnation = addTestCard(cardData.find(def => def.name === "Personal Incarnation"), opponent, opponent.battlefield);
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(incarnation));
        const [trigger] = game.stack.objects;
        expect(trigger).toBeInstanceOf(StackAbility);
        expect(game.stack.spellCast(player, counter, [trigger])).toBe(false);

        const first = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
        expect(game.stack.spellCast(player, first)).toBe(true);
        const spell = game.stack.objects.at(-1) as Spell;
        expect(game.stack.spellCast(player, counter, [spell])).toBe(true);
        const returned = moveTestCard(spell, player.hand);
        expect(game.stack.spellCast(player, returned)).toBe(true);
        game.stack.resolveAll();
        expect(player.battlefield.objects.map(object => object.card)).toEqual([first.card]);
        expect(player.graveyard.objects.map(object => object.card)).toEqual([counter.card]);
    });

    test("pays {U}{U} to counter the chosen spell while another spell still resolves", () => {
        Game.init();
        const caster = game.addPlayer([]);
        const opponent = game.addPlayer([]);
        startMainPhase();
        const card = addTestCard(cardData.find(def => def.name === "Counterspell"), caster, caster.hand);
        caster.manaPool[ManaColour.U] = 2;
        expect(playerActionManager.getCardActions(card, caster)).toHaveLength(0);
        const bear = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.hand);
        const recall = addTestCard(cardData[ANCESTRAL_RECALL], opponent, opponent.hand);
        const libraryCard = addTestCard(cardData[FOREST], opponent, opponent.library);
        expect(game.stack.spellCast(opponent, bear)).toBe(true);
        expect(game.stack.spellCast(opponent, recall, [opponent])).toBe(true);
        const [bearSpell, recallSpell] = game.stack.objects;

        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        expect(game.pendingTargeter.validateTargets([opponent])).toBe(false);
        expect(game.pendingTargeter.validateTargets([bearSpell])).toBe(true);
        game.pendingTargeter.onTargeted([recallSpell]);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        passPriorityRound();
        expect(game.stack.objects).toEqual([bearSpell]);
        expect(opponent.graveyard.objects.map(object => object.card)).toEqual([recall.card]);
        expect(caster.graveyard.objects.map(object => object.card)).toEqual([card.card]);
        passPriorityRound();
        expect(opponent.battlefield.objects[0].card).toBe(bear.card);
        expect(opponent.library.getTopCard()).toBe(libraryCard);
    });
});

describe("Creature Bond", () => {
    const def = cardData.find(card => card.name === "Creature Bond");
    let caster: Player;
    let opponent: Player;
    let creature: Permanent;
    let aura: Permanent;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer([]);
        opponent = game.addPlayer([]);
        startMainPhase();
        creature = addTestCard(cardData[GRIZZLY_BEARS], caster, caster.battlefield);
        creature.controller = opponent;
        const card = addTestCard(def, caster, caster.hand);
        caster.manaPool[ManaColour.U] = 2;
        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        game.pendingTargeter.onTargeted([creature]);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        passPriorityRound();
        aura = caster.battlefield.objects.find(object => object.card === card.card);
        expect(aura.attachedTo).toBe(creature);
    });

    test("the Aura damages the last controller for the creature's modified toughness", () => {
        const armor = addTestCard(cardData.find(card => card.name === "Holy Strength"), opponent, opponent.hand);
        expect(game.stack.spellCast(opponent, armor, [creature])).toBe(true);
        passPriorityRound();
        creature.damageTaken = 1;
        expect(creature.toughness).toBe(4);
        const hits: DamageDealt[] = [];
        gameEventManager.records.on(GameRecordType.DamageDealt, hit => hits.push(hit));

        // 603.10a: All three permanents leave together, including the toughness bonus.
        gameEventManager.performSimultaneous([
            new GameEvent_DestroyPermanent(aura),
            new GameEvent_DestroyPermanent(opponent.battlefield.objects.find(object => object.card === armor.card)),
            new GameEvent_DestroyPermanent(creature),
        ]);
        game.checkState();
        expect(game.stack.objects).toHaveLength(1);
        expect(game.stack.objects[0]).toMatchObject({ controller: caster, source: aura });
        expect(opponent.life).toBe(20);
        passPriorityRound();
        expect(hits).toHaveLength(1);
        expect(hits[0]).toMatchObject({ source: aura, recipient: opponent, amount: 4 });
        expect(opponent.life).toBe(16);
        expect(caster.life).toBe(20);
    });

    test("ignores another creature dying and the enchanted creature being exiled", () => {
        const other = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(other));
        moveTestCard(creature, game.exile);
        expect(caster.graveyard.objects.at(-1).card).toBe(aura.card);
        expect(game.stack.objects).toHaveLength(0);
    });

    test("triggers at negative toughness and deals zero damage", () => {
        const hits = vi.fn();
        gameEventManager.records.on(GameRecordType.DamageDealt, hits);
        creature.toughness = -1;
        game.checkState();
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(hits).not.toHaveBeenCalled();
        expect(opponent.life).toBe(20);
    });
});

describe("Drain Power", () => {
    const def = cardData.find(card => card.name === "Drain Power");
    const island = cardData.find(card => card.name === "Island");
    let caster: Player;
    let opponent: Player;
    let card: CardObject;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer([]);
        opponent = game.addPlayer([]);
        startMainPhase();
        card = addTestCard(def, caster, caster.hand);
    });

    test("costs {U}{U} and drains both the mana made during resolution and the target's unspent mana", () => {
        const firstIsland = addTestCard(island, caster, caster.battlefield);
        const swamp = addTestCard(cardData.find(card => card.name === "Swamp"), caster, caster.battlefield);
        expect(playerActionManager.getCardActions(card, caster)).toHaveLength(0);
        const secondIsland = addTestCard(island, caster, caster.battlefield);
        const forest = addTestCard(cardData[FOREST], caster, caster.battlefield);
        forest.controller = opponent;
        const plains = addTestCard(cardData.find(card => card.name === "Plains"), opponent, opponent.battlefield);
        const mountain = addTestCard(cardData.find(card => card.name === "Mountain"), opponent, opponent.battlefield);
        const lotus = addTestCard(cardData.find(card => card.name === "Black Lotus"), opponent, opponent.battlefield);
        caster.manaPool[ManaColour.W] = 1;
        opponent.manaPool[ManaColour.Colourless] = 2;

        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        expect(game.pendingTargeter.validateTargets([forest])).toBe(false);
        game.pendingTargeter.onTargeted([opponent]);
        expect([firstIsland.tapped, secondIsland.tapped, forest.tapped]).toEqual([true, true, false]);

        gameEventManager.addEvent(new GameEvent_Advance());
        playerActionManager.getCardActions(mountain, opponent)[0].perform(opponent);
        expect(opponent.manaPool[ManaColour.R]).toBe(1);
        expect(forest.tapped).toBe(false);
        passPriorityRound();

        expect([forest.tapped, plains.tapped, mountain.tapped, swamp.tapped, lotus.tapped]).toEqual([true, true, true, false, false]);
        expect(opponent.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        expect(caster.manaPool).toEqual([2, 0, 0, 1, 1, 2]);
        expect(game.stack.objects).toHaveLength(0);
        expect(caster.graveyard.objects.at(-1).card).toBe(card.card);
    });

    test("can target its caster and return all of that player's unspent mana", () => {
        const spare = addTestCard(island, caster, caster.battlefield);
        const forest = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        caster.manaPool[ManaColour.U] = 2;
        caster.manaPool[ManaColour.W] = 1;

        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        game.pendingTargeter.onTargeted([caster]);
        passPriorityRound();

        expect(spare.tapped).toBe(true);
        expect(forest.tapped).toBe(false);
        expect(caster.manaPool).toEqual([1, 1, 0, 0, 0, 0]);
    });

    test("still transfers unspent mana from a player with no lands", () => {
        opponent.manaPool[ManaColour.B] = 2;
        caster.manaPool[ManaColour.U] = 2;
        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        game.pendingTargeter.onTargeted([opponent]);
        passPriorityRound();

        expect(opponent.manaPool[ManaColour.B]).toBe(0);
        expect(caster.manaPool[ManaColour.B]).toBe(2);
    });
});

function castBlueSpellAtPermanent(caster: Player, def: CardDef, target: Permanent, mana: number, illegalTarget: CardObject) {
    const card = addTestCard(def, caster, caster.hand);
    caster.manaPool[ManaColour.U] = mana - 1;
    expect(playerActionManager.getCardActions(card, caster)).toHaveLength(0);
    caster.manaPool[ManaColour.U] = mana;
    playerActionManager.getCardActions(card, caster)[0].perform(caster);
    expect(game.pendingTargeter.validateTargets([illegalTarget])).toBe(false);
    game.pendingTargeter.onTargeted([target]);
    expect(caster.manaPool[ManaColour.U]).toBe(0);
    passPriorityRound();
    return card;
}

describe("Feedback", () => {
    const def = cardData.find(card => card.name === "Feedback");
    const castle = cardData.find(card => card.name === "Castle");

    test("enchants an enchantment and damages the player whose upkeep triggered it", () => {
        Game.init();
        const caster = game.addPlayer(BASIC_DECK);
        const opponent = game.addPlayer(BASIC_DECK);
        startMainPhase({ openingHandSize: 0 });
        const target = addTestCard(castle, opponent, opponent.battlefield);
        const creature = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        const card = castBlueSpellAtPermanent(caster, def, target, 3, creature);
        const aura = caster.battlefield.objects.find(object => object.card === card.card);
        expect(aura.attachedTo).toBe(target);
        const hits: DamageDealt[] = [];
        gameEventManager.records.on(GameRecordType.DamageDealt, hit => hits.push(hit));

        function beginNextUpkeep() {
            gameEventManager.addEvent(new GameEvent_GoToNextTurn());
            gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        }

        beginNextUpkeep();
        expect(game.stack.objects[0]).toBeInstanceOf(StackAbility);
        expect(game.stack.objects[0]).toMatchObject({ source: aura, controller: caster });
        expect(opponent.life).toBe(20);
        target.controller = caster;
        passPriorityRound();
        expect(hits[0]).toMatchObject({ source: aura, recipient: opponent, amount: 1 });
        expect([caster.life, opponent.life]).toEqual([20, 19]);

        beginNextUpkeep();
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(hits[1]).toMatchObject({ source: aura, recipient: caster, amount: 1 });
        expect([caster.life, opponent.life]).toEqual([19, 19]);
        beginNextUpkeep();
        expect(game.stack.objects).toHaveLength(0);
    });
});

describe("Flight", () => {
    const def = cardData.find(card => card.name === "Flight");
    const island = cardData.find(card => card.name === BasicLandType.Island);

    test("grants flying for as long as it remains attached", () => {
        Game.init();
        const caster = game.addPlayer(BASIC_DECK);
        const opponent = game.addPlayer(BASIC_DECK);
        startMainPhase();
        const creature = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        const land = addTestCard(island, opponent, opponent.battlefield);
        const card = castBlueSpellAtPermanent(caster, def, creature, 1, land);
        const aura = caster.battlefield.objects.find(object => object.card === card.card);
        expect(aura.attachedTo).toBe(creature);
        expect(creature.hasKeyword(Keyword.Flying)).toBe(true);

        moveTestCard(aura, caster.graveyard);
        expect(creature.hasKeyword(Keyword.Flying)).toBe(false);
    });
});

describe("Invisibility", () => {
    const def = cardData.find(card => card.name === "Invisibility");
    const island = cardData.find(card => card.name === BasicLandType.Island);

    test("allows Wall blockers and excludes even flying non-Walls", () => {
        Game.init();
        const caster = game.addPlayer(BASIC_DECK);
        const opponent = game.addPlayer(BASIC_DECK);
        const attacker = addTestCard(cardData[GRIZZLY_BEARS], caster, caster.battlefield);
        const nonWall = addTestCard(cardData.find(card => card.name === "Air Elemental"), opponent, opponent.battlefield);
        const wall = addTestCard(cardData.find(card => card.name === "Wall of Swords"), opponent, opponent.battlefield);
        startMainPhase();
        const land = addTestCard(island, opponent, opponent.battlefield);
        const card = castBlueSpellAtPermanent(caster, def, attacker, 2, land);
        const aura = caster.battlefield.objects.find(object => object.card === card.card);
        expect(aura.attachedTo).toBe(attacker);

        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        new PlayerActions.DeclareAttacker(attacker).perform(caster, [opponent]);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
        expect(CombatManager.canBlockAttacker(wall, attacker)).toBe(true);
        expect(CombatManager.canBlockAttacker(nonWall, attacker)).toBe(false);

        moveTestCard(aura, caster.graveyard);
        expect(CombatManager.canBlockAttacker(nonWall, attacker)).toBe(true);
    });
});

describe("Jump", () => {
    const def = cardData.find(card => card.name === "Jump");
    const island = cardData.find(card => card.name === BasicLandType.Island);

    test("gives its target flying until cleanup", () => {
        Game.init();
        const caster = game.addPlayer(BASIC_DECK);
        const opponent = game.addPlayer(BASIC_DECK);
        startMainPhase();
        const creature = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        const other = addTestCard(cardData[GRIZZLY_BEARS], caster, caster.battlefield);
        const land = addTestCard(island, opponent, opponent.battlefield);
        const card = castBlueSpellAtPermanent(caster, def, creature, 1, land);
        expect(caster.graveyard.objects.at(-1).card).toBe(card.card);
        expect(creature.hasKeyword(Keyword.Flying)).toBe(true);
        expect(other.hasKeyword(Keyword.Flying)).toBe(false);

        gameEventManager.addEvent(new GameEvent_Cleanup(caster));
        expect(creature.hasKeyword(Keyword.Flying)).toBe(false);
    });
});

describe("Lifetap", () => {
    const def = cardData.find(card => card.name === "Lifetap");
    const forest = cardData[FOREST];
    const island = cardData.find(card => card.name === BasicLandType.Island);
    let caster: Player;
    let opponent: Player;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer(BASIC_DECK);
        opponent = game.addPlayer(BASIC_DECK);
        startMainPhase();
    });

    test("costs {U}{U} and triggers when a Forest an opponent controls is tapped for mana", () => {
        const card = addTestCard(def, caster, caster.hand);
        const opposingForest = addTestCard(forest, caster, caster.battlefield);
        opposingForest.controller = opponent;
        caster.manaPool[ManaColour.U] = 1;
        caster.manaPool[ManaColour.G] = 1;
        expect(playerActionManager.getCardActions(card, caster)).toHaveLength(0);

        caster.manaPool[ManaColour.U] = 2;
        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        passPriorityRound();
        const lifetap = caster.battlefield.objects.find(object => object.card === card.card);
        expect(lifetap).toBeDefined();

        gameEventManager.addEvent(new GameEvent_Advance(caster));
        new PlayerActions.ActivateAbility(opposingForest, opposingForest.abilities[0]).perform(opponent);
        expect(opponent.manaPool[ManaColour.G]).toBe(1);
        expect(game.stack.objects).toHaveLength(1);
        expect(game.stack.objects[0]).toBeInstanceOf(StackAbility);
        expect(game.stack.objects[0]).toMatchObject({ source: lifetap, controller: caster });
        expect(caster.life).toBe(20);
        passPriorityRound();
        expect([caster.life, opponent.life]).toEqual([21, 20]);
    });

    test("sees a Forest regenerate as Lifetap enters, and ignores regeneration of the already tapped Forest", () => {
        const lifetap = addTestCard(def, caster, caster.hand);
        const land = addTestCard(forest, opponent, opponent.battlefield);
        const shield = makeAbility({ parts: { AbilityPart_Effect_Regenerate: { recipient: "THIS" } } }, land);
        shield.fireSignal("default");
        gameEventManager.performSimultaneous([
            new GameEvent_DestroyPermanent(land),
            new GameEvent_ChangeCardZone(lifetap, caster.battlefield),
        ]);
        game.checkState();
        expect(land.zone).toBe(opponent.battlefield);
        expect(land.tapped).toBe(true);
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(caster.life).toBe(21);

        shield.fireSignal("default");
        gameEventManager.addEvent(new GameEvent_DestroyPermanent(land));
        expect(land.zone).toBe(opponent.battlefield);
        expect(game.stack.objects).toHaveLength(0);
    });

    test("triggers once per opposing Forest tapped without activating a mana ability", () => {
        addTestCard(def, caster, caster.battlefield);
        const ownForest = addTestCard(forest, opponent, opponent.battlefield);
        ownForest.controller = caster;
        const opposingIsland = addTestCard(island, opponent, opponent.battlefield);
        const first = addTestCard(forest, opponent, opponent.battlefield);
        const second = addTestCard(forest, opponent, opponent.battlefield);
        second.subtypes = [BasicLandType.Island, BasicLandType.Forest];

        gameEventManager.addEvents([new GameEvent_TapCard(ownForest), new GameEvent_TapCard(opposingIsland)]);
        expect(game.stack.objects).toHaveLength(0);
        gameEventManager.performSimultaneous([new GameEvent_TapCard(first), new GameEvent_TapCard(second)]);
        game.checkState();
        chooseTriggerOrder();
        expect(game.stack.objects).toHaveLength(2);
        passPriorityRound();
        passPriorityRound();
        expect(caster.life).toBe(22);

        gameEventManager.addEvent(new GameEvent_TapCard(first));
        expect(game.stack.objects).toHaveLength(0);
    });
});

describe("Magical Hack", () => {
    const card = (name: string) => cardData.find(def => def.name === name);
    const { Forest, Island, Mountain, Plains, Swamp } = BasicLandType;
    let caster: Player;
    let opponent: Player;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer(BASIC_DECK);
        opponent = game.addPlayer(BASIC_DECK);
        startMainPhase({ openingHandSize: 0 });
    });

    function hack(target: CardObject, from: BasicLandType, to: BasicLandType) {
        const spell = addTestCard(card("Magical Hack"), caster, caster.hand);
        expect(game.stack.spellCast(caster, spell, [target])).toBe(true);
        passPriorityRound();
        game.pendingBasicLandTypeChoice.submit(caster, from);
        game.pendingBasicLandTypeChoice.submit(caster, to);
    }

    test("pays {U}, targets an object without matching words and chooses distinct types on resolution", () => {
        const spell = addTestCard(card("Magical Hack"), caster, caster.hand);
        const bears = addTestCard(card("Grizzly Bears"), opponent, opponent.battlefield);
        expect(playerActionManager.getCardActions(spell, caster)).toHaveLength(0);
        caster.manaPool[ManaColour.U] = 1;
        playerActionManager.getCardActions(spell, caster)[0].perform(caster);
        expect(game.pendingTargeter.validateTargets([caster])).toBe(false);
        game.pendingTargeter.onTargeted([bears]);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        expect(game.pendingBasicLandTypeChoice).toBeNull();
        passPriorityRound();
        const first = game.pendingBasicLandTypeChoice;
        expect(first.options).toEqual(Object.values(BasicLandType));
        first.submit(opponent, Forest);
        expect(game.pendingBasicLandTypeChoice).toBe(first);
        first.submit(caster, Forest);
        const second = game.pendingBasicLandTypeChoice;
        expect(second.options).not.toContain(Forest);
        second.submit(caster, Forest);
        expect(game.pendingBasicLandTypeChoice).toBe(second);
        second.submit(caster, Island);
        expect(game.stack.objects).toHaveLength(0);
        expect(bears.abilities).toHaveLength(0);
        expect(bears.subtypes).toEqual(["Bear"]);
    });

    test("two Hacks change a basic land's subtype and intrinsic mana, retaining its name", () => {
        const land = addTestCard(card(Forest), caster, caster.battlefield);
        hack(land, Forest, Island);
        expect(land.subtypes).toEqual([Island]);
        expect(land.abilities[0].getPotentialMana()[ManaColour.U]).toBe(1);
        hack(land, Island, Mountain);
        expect(land.name).toBe(Forest);
        expect(land.subtypes).toEqual([Mountain]);
        expect(land.abilities).toHaveLength(1);
        new PlayerActions.ActivateAbility(land, land.abilities[0]).perform(caster);
        expect(caster.manaPool[ManaColour.R]).toBe(1);
        expect(CopyUtility.getCopiableDefinition(land).subtypes).toEqual([Forest]);
    });

    test("a hacked Lifetap spell keeps its wording on entry and loses it after leaving play", () => {
        const incoming = addTestCard(card("Lifetap"), caster, caster.hand);
        expect(game.stack.spellCast(caster, incoming)).toBe(true);
        hack(game.stack.objects[0] as Spell, Forest, Island);
        passPriorityRound();
        const lifetap = caster.battlefield.objects.find(p => p.card === incoming.card);
        expect(lifetap.abilities[0].getRulesText()).toContain("an Island");
        const forest = addTestCard(card(Forest), opponent, opponent.battlefield);
        const island = addTestCard(card(Island), opponent, opponent.battlefield);
        gameEventManager.addEvent(new GameEvent_TapCard(forest));
        expect(game.stack.objects).toHaveLength(0);
        gameEventManager.addEvent(new GameEvent_TapCard(island));
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(caster.life).toBe(21);
        const returned = moveTestCard(moveTestCard(lifetap, caster.graveyard), caster.battlefield);
        expect(returned.abilities[0].getRulesText()).toContain("a Forest");
    });

    test("changes both operands of Conversion before its type-changing effect", () => {
        const conversion = addTestCard(card("Conversion"), caster, caster.battlefield);
        const forest = addTestCard(card(Forest), opponent, opponent.battlefield);
        const mountain = addTestCard(card(Mountain), opponent, opponent.battlefield);
        hack(conversion, Mountain, Forest);
        hack(conversion, Plains, Island);
        expect(conversion.abilities[1].getRulesText()).toContain("All Forests are Islands.");
        expect(forest.subtypes).toEqual([Island]);
        expect(mountain.subtypes).toEqual([Mountain]);
        expect(forest.abilities[0].getPotentialMana()[ManaColour.U]).toBe(1);
    });

    test("editing Lord of Atlantis changes the landwalk it grants, and editing the recipient leaves the grant intact", () => {
        const lord = addTestCard(card("Lord of Atlantis"), caster, caster.battlefield);
        const merfolk = addTestCard({ ...card("Grizzly Bears"), subtypes: ["Merfolk"] }, opponent, opponent.battlefield);
        hack(lord, Island, Forest);
        expect(lord.abilities[0].getRulesText()).toContain("forestwalk");
        expect(AbilityPart_Landwalk.hasLandwalk(merfolk, Forest)).toBe(true);
        hack(merfolk, Forest, Swamp);
        expect(AbilityPart_Landwalk.hasLandwalk(merfolk, Forest)).toBe(true);
        expect(AbilityPart_Landwalk.hasLandwalk(merfolk, Swamp)).toBe(false);
        moveTestCard(lord, caster.graveyard);
        expect(AbilityPart_Landwalk.hasLandwalk(merfolk, Forest)).toBe(false);
    });

    test("Island Sanctuary locks in the landwalk word when its controller skips a draw", () => {
        const sanctuary = addTestCard(card("Island Sanctuary"), opponent, opponent.battlefield);
        const walker = (landType: BasicLandType) => addTestCard({ ...card("Grizzly Bears"),
            abilities: [{ parts: { AbilityPart_Landwalk: { landType } } }] }, caster, caster.battlefield);
        const forestwalker = walker(Forest);
        const islandwalker = walker(Island);
        hack(sanctuary, Island, Forest);
        expect(sanctuary.name).toBe("Island Sanctuary");
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Draw));
        game.pendingOptionalChoice.submit(opponent, OptionalDecision.Accept);
        hack(sanctuary, Forest, Island);
        moveTestCard(sanctuary, opponent.graveyard);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        expect(gameEventManager.checkEvent(new GameEvent_DeclareAttacker(forestwalker, opponent))).toBe(true);
        expect(gameEventManager.checkEvent(new GameEvent_DeclareAttacker(islandwalker, opponent))).toBe(false);
    });

    test("a lost target ends resolution before either word is chosen", () => {
        const land = addTestCard(card(Forest), opponent, opponent.battlefield);
        const spell = addTestCard(card("Magical Hack"), caster, caster.hand);
        expect(game.stack.spellCast(caster, spell, [land])).toBe(true);
        const returned = moveTestCard(moveTestCard(land, opponent.hand), opponent.battlefield);
        passPriorityRound();
        expect(game.pendingBasicLandTypeChoice).toBeNull();
        expect(game.stack.objects).toHaveLength(0);
        expect(returned.subtypes).toEqual([Forest]);
    });

    test("Karma's stacked trigger keeps its wording while the next trigger uses the edited word", () => {
        const karma = addTestCard(card("Karma"), caster, caster.battlefield);
        addTestCard(card(Forest), caster, caster.battlefield);
        addTestCard(card(Swamp), opponent, opponent.battlefield);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects[0]).toBeInstanceOf(StackAbility);
        hack(karma, Swamp, Forest);
        passPriorityRound();
        expect(opponent.life).toBe(19);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        passPriorityRound();
        expect(caster.life).toBe(19);
    });
});

describe("Mana Short", () => {
    const def = cardData.find(card => card.name === "Mana Short");
    let caster: Player;
    let opponent: Player;
    let spell: CardObject;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer([]);
        opponent = game.addPlayer([]);
        startMainPhase();
        spell = addTestCard(def, caster, caster.hand);
    });

    test("taps the target's lands without activating them and clears mana floated in response", () => {
        const ownLand = addTestCard(cardData[FOREST], caster, caster.battlefield);
        const forest = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        const borrowed = addTestCard(cardData[FOREST], caster, caster.battlefield);
        borrowed.controller = opponent;
        const nonManaLand = addTestCard({ ...cardData[FOREST], subtypes: [], abilities: [] }, opponent, opponent.battlefield);
        const creature = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        caster.manaPool[ManaColour.U] = 1;
        caster.manaPool[ManaColour.Colourless] = 2;
        playerActionManager.getCardActions(spell, caster)[0].perform(caster);
        expect(game.pendingTargeter.validateTargets([creature])).toBe(false);
        game.pendingTargeter.onTargeted([opponent]);

        gameEventManager.addEvent(new GameEvent_Advance(caster));
        playerActionManager.getCardActions(forest, opponent)[0].perform(opponent);
        expect(opponent.manaPool[ManaColour.G]).toBe(1);
        const activations = vi.fn();
        gameEventManager.records.on(GameRecordType.AbilityActivated, activations);
        passPriorityRound();

        expect([borrowed.tapped, nonManaLand.tapped, forest.tapped]).toEqual([true, true, true]);
        expect([ownLand.tapped, creature.tapped]).toEqual([false, false]);
        expect(activations).not.toHaveBeenCalled();
        expect(opponent.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        expect(caster.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
    });

    test("can target its caster and clear unspent mana even with no lands", () => {
        caster.manaPool[ManaColour.U] = 4;
        opponent.manaPool[ManaColour.B] = 2;
        playerActionManager.getCardActions(spell, caster)[0].perform(caster);
        game.pendingTargeter.onTargeted([caster]);
        expect(caster.manaPool[ManaColour.U]).toBe(1);
        passPriorityRound();
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        expect(opponent.manaPool[ManaColour.B]).toBe(2);
    });
});

describe("Phantasmal Forces", () => {
    const def = cardData.find(card => card.name === "Phantasmal Forces");
    const island = cardData.find(card => card.name === BasicLandType.Island);
    let controller: Player;
    let forces: Permanent;

    beforeEach(() => {
        Game.init();
        controller = game.addPlayer(BASIC_DECK);
        game.addPlayer(BASIC_DECK);
        startMainPhase({ openingHandSize: 0 });
        forces = addTestCard(def, controller, controller.battlefield);
    });

    function resolveUpkeepTrigger() {
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects).toHaveLength(0);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
    }

    test.each([ManaPaymentDecision.Pay, ManaPaymentDecision.Decline])("offers the controller the upkeep payment (%s)", decision => {
        const land = addTestCard(island, controller, controller.battlefield);
        expect(forces.hasKeyword(Keyword.Flying)).toBe(true);
        resolveUpkeepTrigger();
        const choice = game.pendingManaPaymentChoice;
        expect(choice).toMatchObject({ player: controller, cost: "{U}" });
        choice.submit(controller, decision);
        const paid = decision === ManaPaymentDecision.Pay;
        expect(land.tapped).toBe(paid);
        expect(controller.battlefield.objects.includes(forces)).toBe(paid);
        expect(controller.graveyard.objects.some(object => object.card === forces.card)).toBe(!paid);
    });

    test("sacrifices the creature when the controller cannot pay blue", () => {
        addTestCard(cardData[FOREST], controller, controller.battlefield);
        resolveUpkeepTrigger();
        expect(game.pendingManaPaymentChoice).toBeNull();
        expect(controller.graveyard.objects.at(-1).card).toBe(forces.card);
    });
});

describe("Phantasmal Terrain", () => {
    const terrain = cardData.find(card => card.name === "Phantasmal Terrain");
    let caster: Player;
    let opponent: Player;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer(BASIC_DECK);
        opponent = game.addPlayer(BASIC_DECK);
        startMainPhase();
    });

    test("chooses as the Aura enters and changes only the enchanted land's type and mana", () => {
        const forest = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        const other = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        const spell = addTestCard(terrain, caster, caster.hand);
        caster.manaPool[ManaColour.U] = 2;
        playerActionManager.getCardActions(spell, caster)[0].perform(caster);
        expect(game.pendingTargeter.validateTargets([caster])).toBe(false);
        game.pendingTargeter.onTargeted([forest]);
        expect(game.pendingBasicLandTypeChoice).toBeNull();
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        passPriorityRound();

        const choice = game.pendingBasicLandTypeChoice;
        expect(choice.options).toEqual(Object.values(BasicLandType));
        expect(caster.battlefield.objects).toHaveLength(0);
        expect(forest.subtypes).toEqual([BasicLandType.Forest]);
        choice.submit(opponent, BasicLandType.Island);
        expect(game.pendingBasicLandTypeChoice).toBe(choice);
        choice.submit(caster, BasicLandType.Island);

        const [aura] = caster.battlefield.objects;
        expect(aura.attachedTo).toBe(forest);
        expect(forest.subtypes).toEqual([BasicLandType.Island]);
        expect(forest.getPotentialMana(opponent)[ManaColour.U]).toBe(1);
        expect(forest.getPotentialMana(opponent)[ManaColour.G]).toBe(0);
        expect(other.subtypes).toEqual([BasicLandType.Forest]);
        moveTestCard(aura, caster.graveyard);
        expect(forest.subtypes).toEqual([BasicLandType.Forest]);
        expect(forest.getPotentialMana(opponent)[ManaColour.G]).toBe(1);
    });

    test("skips the entry choice if the targeted land leaves before resolution", () => {
        const spell = addTestCard(terrain, caster, caster.hand);
        const forest = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        expect(game.stack.spellCast(caster, spell, [forest])).toBe(true);
        moveTestCard(forest, opponent.hand);
        passPriorityRound();
        expect(game.pendingBasicLandTypeChoice).toBeNull();
        expect(caster.graveyard.objects.at(-1).card).toBe(spell.card);
    });
});

describe("Pirate Ship", () => {
    const shipDef = cardData.find(card => card.name === "Pirate Ship");
    const islandDef = cardData.find(card => card.name === BasicLandType.Island);
    let controller: Player;
    let opponent: Player;
    let island: Permanent;
    let ship: Permanent;

    beforeEach(() => {
        Game.init();
        controller = game.addPlayer(BASIC_DECK);
        opponent = game.addPlayer(BASIC_DECK);
        island = addTestCard(islandDef, controller, controller.battlefield);
        ship = addTestCard(shipDef, controller, controller.battlefield);
        startMainPhase();
    });

    test("checks the defending player's current land types when declaring attackers", () => {
        const canAttack = () => gameEventManager.checkEvent(new GameEvent_DeclareAttacker(ship, opponent));
        const forest = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        expect(canAttack()).toBe(false);
        const aura = addTestCard(cardData.find(card => card.name === "Phantasmal Terrain"), controller, controller.hand);
        expect(game.stack.spellCast(controller, aura, [forest])).toBe(true);
        passPriorityRound();
        game.pendingBasicLandTypeChoice.submit(controller, BasicLandType.Island);
        expect(canAttack()).toBe(true);
        moveTestCard(forest, opponent.hand);
        expect(canAttack()).toBe(false);
    });

    test.each(["player", "creature"])("taps to deal one damage to a %s", targetKind => {
        const creature = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        playerActionManager.getCardActions(ship, controller)[0].perform(controller);
        expect(game.pendingTargeter.validateTargets([island])).toBe(false);
        game.pendingTargeter.onTargeted([targetKind === "player" ? opponent : creature]);
        expect(ship.tapped).toBe(true);
        expect(opponent.life).toBe(20);
        expect(creature.damageTaken).toBe(0);
        passPriorityRound();
        expect(opponent.life).toBe(targetKind === "player" ? 19 : 20);
        expect(creature.damageTaken).toBe(targetKind === "creature" ? 1 : 0);
    });

    test("sacrifices on resolution even if its controller regains an Island in response", () => {
        addTestCard(islandDef, opponent, opponent.battlefield);
        const hand = moveTestCard(island, controller.hand);
        expect(game.stack.objects).toHaveLength(1);
        expect(ship.zone).toBe(controller.battlefield);
        moveTestCard(hand, controller.battlefield);
        passPriorityRound();
        expect(controller.graveyard.objects.at(-1).card).toBe(ship.card);
        expect(game.stack.objects).toHaveLength(0);
    });

    test("Magical Hack changes both Island conditions", () => {
        addTestCard(islandDef, opponent, opponent.battlefield);
        const hack = addTestCard(cardData.find(card => card.name === "Magical Hack"), controller, controller.hand);
        expect(game.stack.spellCast(controller, hack, [ship])).toBe(true);
        passPriorityRound();
        game.pendingBasicLandTypeChoice.submit(controller, BasicLandType.Island);
        game.pendingBasicLandTypeChoice.submit(controller, BasicLandType.Forest);
        expect(gameEventManager.checkEvent(new GameEvent_DeclareAttacker(ship, opponent))).toBe(false);
        addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        expect(gameEventManager.checkEvent(new GameEvent_DeclareAttacker(ship, opponent))).toBe(true);
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        expect(controller.graveyard.objects.at(-1).card).toBe(ship.card);
    });
});

describe("Power Leak", () => {
    const def = cardData.find(card => card.name === "Power Leak");
    const castle = cardData.find(card => card.name === "Castle");
    let caster: Player;
    let opponent: Player;
    let target: Permanent;
    let aura: Permanent;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer(BASIC_DECK);
        opponent = game.addPlayer(BASIC_DECK);
        startMainPhase();
        target = addTestCard(castle, opponent, opponent.battlefield);
        const creature = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        const card = castBlueSpellAtPermanent(caster, def, target, 2, creature);
        aura = caster.battlefield.objects.find(object => object.card === card.card);
        expect(aura.attachedTo).toBe(target);

        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects[0]).toMatchObject({ source: aura, controller: caster });
    });

    test.each([0, 1, 2, 3])("paying %i prevents that much of this trigger's damage", paid => {
        opponent.manaPool[ManaColour.R] = 3;
        const hits: DamageDealt[] = [];
        gameEventManager.records.on(GameRecordType.DamageDealt, hit => hits.push(hit));
        passPriorityRound();
        const choice = game.pendingManaAmountPaymentChoice;
        expect(choice).toMatchObject({ kind: ResolutionChoiceKind.ManaAmountPayment, player: opponent, max: 3 });
        choice.submit(opponent, paid);

        const damage = Math.max(0, 2 - paid);
        expect(opponent.manaPool[ManaColour.R]).toBe(3 - paid);
        expect(hits).toHaveLength(damage ? 1 : 0);
        if (damage)
            expect(hits[0]).toMatchObject({ source: aura, recipient: opponent, amount: damage });
        expect(opponent.life).toBe(20 - damage);
        gameEventManager.addEvent(new GameEvent_DealDamage(aura, opponent, 1));
        expect(opponent.life).toBe(19 - damage);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Upkeep));
        expect(game.stack.objects).toHaveLength(0);
    });

    test("damages the original upkeep player even if the Aura leaves before resolution", () => {
        moveTestCard(aura, caster.graveyard);
        target.controller = caster;
        passPriorityRound();
        expect(game.pendingManaAmountPaymentChoice).toBeNull();
        expect([caster.life, opponent.life]).toEqual([20, 18]);
    });
});

describe("Power Sink", () => {
    const def = cardData.find(card => card.name === "Power Sink");
    let caster: Player;
    let opponent: Player;
    let sink: CardObject;
    let target: Spell;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer([]);
        opponent = game.addPlayer([]);
        startMainPhase();
        sink = addTestCard(def, caster, caster.hand);
        const bears = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.hand);
        expect(game.stack.spellCast(opponent, bears)).toBe(true);
        target = game.stack.objects[0] as Spell;
    });

    test("casts for {X}{U} and lets the target's controller pay X to keep their spell", () => {
        caster.manaPool[ManaColour.U] = 3;
        opponent.manaPool[ManaColour.R] = 3;
        const land = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        playerActionManager.getCardActions(sink, caster)[0].perform(caster);
        expect(game.pendingXChoice.max).toBe(2);
        game.pendingXChoice.submit(caster, 2);
        expect(game.pendingTargeter.validateTargets([land])).toBe(false);
        game.pendingTargeter.onTargeted([target]);
        expect(caster.manaPool[ManaColour.U]).toBe(0);

        passPriorityRound();
        const choice = game.pendingManaPaymentChoice;
        expect(choice.player).toBe(opponent);
        expect(choice.cost).toBe("{2}");
        choice.submit(opponent, ManaPaymentDecision.Pay);
        expect(opponent.manaPool[ManaColour.R]).toBe(1);
        expect(land.tapped).toBe(false);
        expect(game.stack.objects).toEqual([target]);
        passPriorityRound();
        expect(opponent.battlefield.objects.some(card => card.card === target.card)).toBe(true);
    });

    test.each([1, 8])("declining or being unable to pay X = %i taps only the payer's mana lands", x => {
        const land = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        const nonManaLand = addTestCard({ ...cardData[FOREST], subtypes: [], abilities: [] }, opponent, opponent.battlefield);
        const artifact = addTestCard(cardData.find(card => card.name === "Black Lotus"), opponent, opponent.battlefield);
        const otherLand = addTestCard(cardData[FOREST], caster, caster.battlefield);
        caster.manaPool[ManaColour.U] = 1;
        opponent.manaPool[ManaColour.R] = 2;
        const manaAdded = vi.fn();
        gameEventManager.onGamePerformed(GameEventType.AddMana, manaAdded);
        expect(game.stack.spellCast(caster, sink, [target], x)).toBe(true);
        passPriorityRound();
        if (x === 1)
            game.pendingManaPaymentChoice.submit(opponent, ManaPaymentDecision.Decline);

        expect(game.pendingManaPaymentChoice).toBeNull();
        expect(opponent.graveyard.objects.map(card => card.card)).toEqual([target.card]);
        expect([land.tapped, nonManaLand.tapped, artifact.tapped, otherLand.tapped]).toEqual([true, false, false, false]);
        expect(manaAdded).not.toHaveBeenCalled();
        expect(opponent.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        expect(caster.manaPool[ManaColour.U]).toBe(1);
    });

    test.each([ManaPaymentDecision.Pay, ManaPaymentDecision.Decline])("paying zero is still optional (%s)", decision => {
        expect(game.stack.spellCast(caster, sink, [target], 0)).toBe(true);
        passPriorityRound();
        const choice = game.pendingManaPaymentChoice;
        expect(choice.cost).toBe("{0}");
        choice.submit(opponent, decision);
        expect(game.stack.objects.includes(target)).toBe(decision === ManaPaymentDecision.Pay);
    });

    test("still taps lands and clears mana when the counter is prevented", () => {
        const land = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        opponent.manaPool[ManaColour.R] = 1;
        const preventCounter = (check: EventCheck) => check.removeWhere(event =>
            event instanceof GameEvent_ChangeCardZone && event.oldObject === target && event.newZone === opponent.graveyard);
        gameEventManager.onCheck(preventCounter);
        try {
            expect(game.stack.spellCast(caster, sink, [target], 3)).toBe(true);
            passPriorityRound();
            expect(game.stack.objects).toEqual([target]);
            expect(land.tapped).toBe(true);
            expect(opponent.manaPool[ManaColour.R]).toBe(0);
        } finally {
            gameEventManager.offCheck(preventCounter);
        }
    });

    test("leaves mana and lands alone when the target has left the stack", () => {
        const land = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        opponent.manaPool[ManaColour.R] = 1;
        expect(game.stack.spellCast(caster, sink, [target], 2)).toBe(true);
        moveTestCard(target, opponent.hand);
        passPriorityRound();
        expect(game.pendingManaPaymentChoice).toBeNull();
        expect(land.tapped).toBe(false);
        expect(opponent.manaPool[ManaColour.R]).toBe(1);
        expect(caster.graveyard.objects.map(card => card.card)).toEqual([sink.card]);
    });
});

describe("Prodigal Sorcerer", () => {
    const def = cardData.find(card => card.name === "Prodigal Sorcerer");

    test("taps to deal 1 to a creature or player, even if the Sorcerer leaves before resolution", () => {
        Game.init();
        const caster = game.addPlayer([]);
        const opponent = game.addPlayer([]);
        const sorcerer = addTestCard(def, caster, caster.battlefield);
        startMainPhase();
        const creature = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        const land = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        const newSorcerer = addTestCard(def, caster, caster.battlefield);
        expect(newSorcerer.canActivate(newSorcerer.abilities[0], caster)).toBe(false);

        playerActionManager.getCardActions(sorcerer, caster)[0].perform(caster);
        expect(game.pendingTargeter.validateTargets([opponent])).toBe(true);
        expect(game.pendingTargeter.validateTargets([land])).toBe(false);
        game.pendingTargeter.onTargeted([creature]);
        expect(sorcerer.tapped).toBe(true);
        expect(creature.damageTaken).toBe(0);
        moveTestCard(sorcerer, caster.graveyard);
        passPriorityRound();
        expect(creature.damageTaken).toBe(1);
    });
});

describe("Psionic Blast", () => {
    const def = cardData.find(card => card.name === "Psionic Blast");
    let caster: Player;
    let opponent: Player;
    let blast: CardObject;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer([]);
        opponent = game.addPlayer([]);
        startMainPhase();
        blast = addTestCard(def, caster, caster.hand);
    });

    test("deals 4 to its target and 2 to its controller simultaneously", () => {
        const land = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        caster.manaPool[ManaColour.U] = 1;
        caster.manaPool[ManaColour.Colourless] = 2;
        playerActionManager.getCardActions(blast, caster)[0].perform(caster);
        expect(game.pendingTargeter.validateTargets([land])).toBe(false);
        game.pendingTargeter.onTargeted([opponent]);
        expect(caster.manaPool).toEqual([0, 0, 0, 0, 0, 0]);

        const observed: number[][] = [];
        gameEventManager.records.on(GameRecordType.DamageDealt, () => observed.push([opponent.life, caster.life]));
        passPriorityRound();
        expect(observed).toEqual([[16, 18], [16, 18]]);
    });

    test("targeting yourself deals 6 damage in one hit", () => {
        const amounts: number[] = [];
        gameEventManager.records.on(GameRecordType.DamageDealt, hit => amounts.push(hit.amount));
        expect(game.stack.spellCast(caster, blast, [caster])).toBe(true);
        passPriorityRound();
        expect(amounts).toEqual([6]);
        expect(caster.life).toBe(14);
    });

    test("deals no damage if its only target has left the battlefield", () => {
        const creature = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        expect(game.stack.spellCast(caster, blast, [creature])).toBe(true);
        moveTestCard(creature, opponent.hand);
        passPriorityRound();
        expect(caster.life).toBe(20);
        expect(caster.graveyard.objects[0].card).toBe(blast.card);
    });
});

describe("Psychic Venom", () => {
    const def = cardData.find(card => card.name === "Psychic Venom");
    let caster: Player;
    let opponent: Player;
    let land: Permanent;
    let aura: Permanent;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer([]);
        opponent = game.addPlayer([]);
        startMainPhase();
        land = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        const creature = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        const card = castBlueSpellAtPermanent(caster, def, land, 2, creature);
        aura = caster.battlefield.objects.find(object => object.card === card.card);
        expect(aura.attachedTo).toBe(land);
    });

    test("triggers only when the enchanted land becomes tapped, including for mana", () => {
        const otherLand = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        gameEventManager.addEvent(new GameEvent_TapCard(otherLand));
        expect(game.stack.objects).toHaveLength(0);
        gameEventManager.addEvent(new GameEvent_Advance(caster));
        new PlayerActions.ActivateAbility(land, land.abilities[0]).perform(opponent);
        expect(opponent.manaPool[ManaColour.G]).toBe(1);
        gameEventManager.addEvent(new GameEvent_TapCard(land));
        expect(game.stack.objects).toHaveLength(1);
        expect(opponent.life).toBe(20);
        passPriorityRound();
        expect(opponent.life).toBe(18);

        gameEventManager.addEvent(new GameEvent_UntapCard(land));
        gameEventManager.addEvent(new GameEvent_TapCard(land));
        passPriorityRound();
        expect(opponent.life).toBe(16);
    });

    test("follows the tapped land when the Aura moves and uses its last controller if the land leaves", () => {
        const otherLand = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        gameEventManager.addEvent(new GameEvent_TapCard(land));
        gameEventManager.addEvent(new GameEvent_AttachPermanent(aura, otherLand));
        land.controller = caster;
        moveTestCard(land, opponent.hand);
        passPriorityRound();
        expect([caster.life, opponent.life]).toEqual([18, 20]);
    });
});

describe("Sea Serpent", () => {
    const def = cardData.find(card => card.name === "Sea Serpent");
    const island = cardData.find(card => card.name === BasicLandType.Island);
    let caster: Player;
    let opponent: Player;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer([]);
        opponent = game.addPlayer([]);
    });

    test("can attack only a defending player who controls an Island, even a tapped one", () => {
        addTestCard(island, caster, caster.battlefield);
        const serpent = addTestCard(def, caster, caster.battlefield);
        addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        startMainPhase();
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        const attack = new PlayerActions.DeclareAttacker(serpent);
        attack.perform(caster);
        expect(CombatManager.attackingCreatures.has(serpent)).toBe(false);

        const defendingIsland = addTestCard(island, opponent, opponent.battlefield);
        gameEventManager.addEvent(new GameEvent_TapCard(defendingIsland));
        attack.perform(caster);
        expect(CombatManager.attackingCreatures.get(serpent)).toBe(opponent);
    });

    test("a four-player attack can pick either opponent with an Island", () => {
        const third = game.addPlayer([]);
        const fourth = game.addPlayer([]);
        for (const seat of [caster, third, fourth]) addTestCard(island, seat, seat.battlefield);
        const serpent = addTestCard(def, caster, caster.battlefield);
        stockLibrary(caster, 8);
        startMainPhase();
        game.goToStep(StepIndex.DeclareAttackers);
        expect(CombatManager.potentialAttackTargetsFor(serpent)).toEqual([third, fourth]);
        const attack = new PlayerActions.DeclareAttacker(serpent);
        attack.perform(caster, [opponent]);
        expect(CombatManager.attackingCreatures.has(serpent)).toBe(false);
        attack.perform(caster, [fourth]);
        expect(CombatManager.attackingCreatures.get(serpent)).toBe(fourth);
    });

    test("casts for {5}{U} without an Island and is sacrificed even if its controller gains an Island in response", () => {
        startMainPhase();
        const card = addTestCard(def, caster, caster.hand);
        addTestCard(island, opponent, opponent.battlefield);
        caster.manaPool[ManaColour.Colourless] = 6;
        expect(playerActionManager.getCardActions(card, caster)).toHaveLength(0);
        caster.manaPool[ManaColour.Colourless] = 5;
        caster.manaPool[ManaColour.U] = 1;
        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        expect(caster.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
        passPriorityRound();
        const [serpent] = caster.battlefield.objects;
        expect(serpent).toMatchObject({ power: 5, toughness: 5, subtypes: ["Serpent"] });
        expect(game.stack.objects).toHaveLength(1);
        addTestCard(island, caster, caster.battlefield);
        passPriorityRound();
        expect(caster.graveyard.objects.map(object => object.card)).toEqual([card.card]);
    });
});

describe("Siren's Call", () => {
    const def = cardData.find(card => card.name === "Siren's Call");
    const bears = cardData[GRIZZLY_BEARS];
    let active: Player;
    let caster: Player;

    beforeEach(() => {
        Game.init();
        active = game.addPlayer(BASIC_DECK);
        caster = game.addPlayer(BASIC_DECK);
    });

    test("costs {U} and can be cast on the opponent's turn through beginning of combat", () => {
        const ownCopy = addTestCard(def, active, active.hand);
        const spell = addTestCard(def, caster, caster.hand);
        startMainPhase();
        active.manaPool[ManaColour.U] = 1;
        expect(playerActionManager.getCardActions(ownCopy, active)).toHaveLength(0);

        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.BeginningOfCombat));
        gameEventManager.addEvent(new GameEvent_Advance(active));
        expect(playerActionManager.getCardActions(spell, caster)).toHaveLength(0);
        caster.manaPool[ManaColour.U] = 1;
        playerActionManager.getCardActions(spell, caster)[0].perform(caster);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        passPriorityRound();

        const lateCopy = addTestCard(def, caster, caster.hand);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        gameEventManager.addEvent(new GameEvent_Advance(active));
        gameEventManager.addEvent(new GameEvent_Advance(active));
        caster.manaPool[ManaColour.U] = 1;
        expect(game.priorityPlayer).toBe(caster);
        expect(playerActionManager.getCardActions(lateCopy, caster)).toHaveLength(0);
    });

    test("requires legal attacks and destroys only continuously controlled non-Walls that didn't attack", () => {
        const attacker = addTestCard(bears, active, active.battlefield);
        const tapped = addTestCard(bears, active, active.battlefield);
        const saved = addTestCard(bears, active, active.battlefield);
        const wall = addTestCard(cardData.find(card => card.name === "Wall of Swords"), active, active.battlefield);
        const other = addTestCard(bears, caster, caster.battlefield);
        const regained = addTestCard(bears, active, active.battlefield);
        const spell = addTestCard(def, caster, caster.hand);
        startMainPhase();
        const newcomer = addTestCard(bears, active, active.battlefield);
        regained.controller = caster;
        regained.controller = active;
        for (const creature of [tapped, saved])
            gameEventManager.addEvent(new GameEvent_TapCard(creature));

        gameEventManager.addEvent(new GameEvent_Advance(active));
        caster.manaPool[ManaColour.U] = 1;
        playerActionManager.getCardActions(spell, caster)[0].perform(caster);
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        gameEventManager.addEvent(new GameEvent_Advance(active));
        expect(game.declarationPlayer).toBe(active);
        new PlayerActions.DeclareAttacker(attacker).perform(active);
        gameEventManager.addEvent(new GameEvent_Advance(active));
        expect(game.declarationPlayer).toBeNull();

        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(1);
        expect(game.stack.objects[0].controller).toBe(caster);
        expect(tapped.zone).toBe(active.battlefield);
        moveTestCard(saved, active.hand);
        passPriorityRound();
        expect(active.graveyard.objects.map(object => object.card)).toEqual([tapped.card]);
        expect(active.battlefield.objects).toEqual(expect.arrayContaining([attacker, wall, newcomer, regained]));
        expect(other.zone).toBe(caster.battlefield);
    });

    test("checks creature types at declaration and again when the one-time end-step trigger resolves", () => {
        const animated = addTestCard(bears, active, active.battlefield);
        const lateCreature = addTestCard(bears, active, active.battlefield);
        animated.types = lateCreature.types = [CardType.Artifact];
        const spell = addTestCard(def, caster, caster.hand);
        startMainPhase();
        gameEventManager.addEvent(new GameEvent_Advance(active));
        caster.manaPool[ManaColour.U] = 1;
        playerActionManager.getCardActions(spell, caster)[0].perform(caster);
        passPriorityRound();

        animated.types = [CardType.Artifact, CardType.Creature];
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        expect(CombatManager.canConfirmAttackers()).toBe(false);
        new PlayerActions.DeclareAttacker(animated).perform(active);
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(1);
        lateCreature.types = [CardType.Artifact, CardType.Creature];
        passPriorityRound();
        expect(active.graveyard.objects.map(object => object.card)).toEqual([lateCreature.card]);
        expect(animated.zone).toBe(active.battlefield);

        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
        expect(game.stack.objects).toHaveLength(0);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
        expect(CombatManager.canConfirmAttackers()).toBe(true);
    });
});

describe("Sleight of Mind", () => {
    const card = (name: string) => cardData.find(def => def.name === name);
    let caster: Player;
    let opponent: Player;
    let sleight: CardObject;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer(BASIC_DECK);
        opponent = game.addPlayer(BASIC_DECK);
        startMainPhase();
        sleight = addTestCard(card("Sleight of Mind"), caster, caster.hand);
    });

    function replaceColour(target: CardObject, from: CardColour, to: CardColour) {
        expect(game.stack.spellCast(caster, sleight, [target])).toBe(true);
        passPriorityRound();
        game.pendingColourChoice.submit(caster, from);
        game.pendingColourChoice.submit(caster, to);
    }

    test("pays {U} for a target without colour words and chooses two different colours on resolution", () => {
        const land = addTestCard(card("Island"), opponent, opponent.battlefield);
        expect(playerActionManager.getCardActions(sleight, caster)).toHaveLength(0);
        caster.manaPool[ManaColour.U] = 1;
        playerActionManager.getCardActions(sleight, caster)[0].perform(caster);
        expect(game.pendingTargeter.validateTargets([opponent])).toBe(false);
        game.pendingTargeter.onTargeted([land]);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        expect(game.pendingColourChoice).toBeNull();

        passPriorityRound();
        const first = game.pendingColourChoice;
        expect(first.options).toEqual(cardColours);
        first.submit(opponent, "U");
        expect(game.pendingColourChoice).toBe(first);
        first.submit(caster, "U");
        const second = game.pendingColourChoice;
        expect(second.options).toEqual(cardColours.filter(colour => colour !== "U"));
        second.submit(caster, "U");
        expect(game.pendingColourChoice).toBe(second);
        second.submit(caster, "R");
        expect(game.pendingColourChoice).toBeNull();
        expect(land.subtypes).toEqual([BasicLandType.Island]);
        expect(land.abilities[0].getPotentialMana()[ManaColour.U]).toBe(1);
        expect(caster.graveyard.objects.map(obj => obj.card)).toContain(sleight.card);
    });

    test("changes both modes of Blue Elemental Blast and rechecks the original target", () => {
        const blast = addTestCard(card("Blue Elemental Blast"), opponent, opponent.hand);
        const goblins = addTestCard(cardData[MONS_GOBLIN_RAIDERS], caster, caster.battlefield);
        const bears = addTestCard(cardData[GRIZZLY_BEARS], caster, caster.battlefield);
        expect(game.stack.spellCast(opponent, blast, [goblins], 0, 1)).toBe(true);
        const spell = game.stack.objects[0] as Spell;
        replaceColour(spell, "R", "G");
        expect(spell.def.spellModes.map((_, i) => spell.getSpellModeAbilities(i)[0].getRulesText()))
            .toEqual(["Counter target green spell.", "Destroy target green permanent."]);
        expect(spell.spellTargeter.validateTargets([bears])).toBe(true);
        expect(spell.spellTargeter.validateTargets([goblins])).toBe(false);
        passPriorityRound();
        expect(caster.battlefield.objects).toEqual([goblins, bears]);
        expect(opponent.graveyard.objects.map(obj => obj.card)).toContain(blast.card);
    });

    test("a changed Crusade spell boosts the new colour until it leaves the battlefield", () => {
        const crusade = addTestCard(card("Crusade"), opponent, opponent.hand);
        const knight = addTestCard(card("White Knight"), opponent, opponent.battlefield);
        const bears = addTestCard(cardData[GRIZZLY_BEARS], caster, caster.battlefield);
        expect(game.stack.spellCast(opponent, crusade)).toBe(true);
        replaceColour(game.stack.objects[0] as Spell, "W", "G");
        passPriorityRound();
        const enchantment = opponent.battlefield.objects.find(obj => obj.card === crusade.card);
        expect(enchantment.abilities[0].getRulesText()).toBe("Green creatures get +1/+1.");
        expect(enchantment.colours).toEqual(new Set(["W"]));
        expect([knight.power, bears.power]).toEqual([2, 3]);
        moveTestCard(moveTestCard(enchantment, opponent.hand), opponent.battlefield);
        expect([knight.power, bears.power]).toEqual([3, 2]);
    });

    test("changing a Ward updates the protection it grants", () => {
        const ward = addTestCard(card("Blue Ward"), opponent, opponent.hand);
        const knight = addTestCard(card("White Knight"), opponent, opponent.battlefield);
        const goblins = addTestCard(cardData[MONS_GOBLIN_RAIDERS], caster, caster.battlefield);
        const merfolk = addTestCard(card("Merfolk of the Pearl Trident"), caster, caster.battlefield);
        expect(game.stack.spellCast(opponent, ward, [knight])).toBe(true);
        passPriorityRound();
        const aura = opponent.battlefield.objects.find(obj => obj.card === ward.card);
        replaceColour(aura, "U", "R");
        expect(aura.name).toBe("Blue Ward");
        expect(aura.attachedTo).toBe(knight);
        gameEventManager.addEvent(new GameEvent_DealDamage(goblins, knight, 1));
        expect(knight.damageTaken).toBe(0);
        gameEventManager.addEvent(new GameEvent_DealDamage(merfolk, knight, 1));
        expect(knight.damageTaken).toBe(1);
    });

    test("a Circle's activation keeps its original colour while later activations use the new one", () => {
        const circle = addTestCard(card("Circle of Protection: Red"), caster, caster.battlefield);
        const goblins = addTestCard(cardData[MONS_GOBLIN_RAIDERS], opponent, opponent.battlefield);
        const bears = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        const activate = new PlayerActions.ActivateAbility(circle, circle.abilities[0]);
        caster.manaPool[ManaColour.W] = 2;
        activate.perform(caster);
        replaceColour(circle, "R", "G");
        expect(activate.label()).toBe("{1}: Prevent damage from a green source");
        passPriorityRound();
        expect(game.pendingResolutionChoice.options).toEqual([goblins]);
        game.pendingResolutionChoice.submit(caster, [goblins]);
        activate.perform(caster);
        passPriorityRound();
        expect(game.pendingResolutionChoice.options).toEqual([bears]);
        game.pendingResolutionChoice.submit(caster, [bears]);
    });

    test("skips both choices if the target leaves and returns before resolution", () => {
        const knight = addTestCard(card("White Knight"), opponent, opponent.battlefield);
        expect(game.stack.spellCast(caster, sleight, [knight])).toBe(true);
        const returned = moveTestCard(moveTestCard(knight, opponent.hand), opponent.battlefield);
        passPriorityRound();
        expect(game.pendingColourChoice).toBeNull();
        expect(game.stack.objects).toHaveLength(0);
        expect(returned.abilities[1].getRulesText()).toMatch(/^Protection from black/);
    });
});

describe("Spell Blast", () => {
    const def = cardData.find(card => card.name === "Spell Blast");
    let caster: Player;
    let opponent: Player;
    let blast: CardObject;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer([]);
        opponent = game.addPlayer([]);
        startMainPhase();
        blast = addTestCard(def, caster, caster.hand);
    });

    test("pays {X}{U} and counters only the spell with the announced mana value", () => {
        const bears = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.hand);
        const recall = addTestCard(cardData[ANCESTRAL_RECALL], opponent, opponent.hand);
        expect(game.stack.spellCast(opponent, bears)).toBe(true);
        expect(game.stack.spellCast(opponent, recall, [opponent])).toBe(true);
        const [bearSpell, recallSpell] = game.stack.objects;
        caster.manaPool[ManaColour.U] = 3;

        playerActionManager.getCardActions(blast, caster)[0].perform(caster);
        game.pendingXChoice.submit(caster, 2);
        expect(game.pendingTargeter.validateTargets([recallSpell])).toBe(false);
        game.pendingTargeter.onTargeted([bearSpell]);
        expect(caster.manaPool[ManaColour.U]).toBe(0);

        passPriorityRound();
        expect(game.stack.objects).toEqual([recallSpell]);
        expect(opponent.graveyard.objects.map(object => object.card)).toEqual([bears.card]);
        expect(caster.graveyard.objects.map(object => object.card)).toEqual([blast.card]);
    });

    test("can counter Black Lotus for one blue mana", () => {
        const lotus = addTestCard(cardData.find(card => card.name === "Black Lotus"), opponent, opponent.hand);
        expect(game.stack.spellCast(opponent, lotus)).toBe(true);
        caster.manaPool[ManaColour.U] = 1;
        new PlayerActions.PlayCard(blast).perform(caster);
        game.pendingXChoice.submit(caster, 0);
        game.pendingTargeter.onTargeted([game.stack.objects[0]]);
        passPriorityRound();
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        expect(opponent.graveyard.objects.map(object => object.card)).toEqual([lotus.card]);
    });

    test("counts the target spell's own X on the stack", () => {
        const bears = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.hand);
        const sink = addTestCard(cardData.find(card => card.name === "Power Sink"), opponent, opponent.hand);
        expect(game.stack.spellCast(opponent, bears)).toBe(true);
        expect(game.stack.spellCast(opponent, sink, [game.stack.objects[0]], 3)).toBe(true);
        const [bearSpell, sinkSpell] = game.stack.objects;
        expect(game.stack.spellCast(caster, blast, [sinkSpell], 1)).toBe(false);
        expect(game.stack.spellCast(caster, blast, [sinkSpell], 4)).toBe(true);
        passPriorityRound();
        expect(game.stack.objects).toEqual([bearSpell]);
        expect(opponent.graveyard.objects.map(object => object.card)).toEqual([sink.card]);
    });
});

describe("Stasis", () => {
    const def = cardData.find(card => card.name === "Stasis");
    const island = cardData.find(card => card.name === BasicLandType.Island);
    let controller: Player;
    let opponent: Player;
    let stasis: CardObject;

    beforeEach(() => {
        Game.init();
        controller = game.addPlayer(BASIC_DECK);
        opponent = game.addPlayer(BASIC_DECK);
        startMainPhase({ openingHandSize: 0 });
        stasis = addTestCard(def, controller, controller.hand);
        controller.manaPool[ManaColour.U] = 2;
        playerActionManager.getCardActions(stasis, controller)[0].perform(controller);
        passPriorityRound();
        expect(controller.battlefield.objects.at(-1).card).toBe(stasis.card);
    });

    test("both players skip untap, and the controller can pay for one more turn", () => {
        const paymentLand = addTestCard(island, controller, controller.battlefield);
        const creature = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        creature.tapped = true;
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        expect(game.currentStepIndex).toBe(StepIndex.Upkeep);
        expect(game.stack.objects).toHaveLength(0);
        expect(creature.tapped).toBe(true);
        gameEventManager.addEvent(new GameEvent_UntapCard(creature));
        expect(creature.tapped).toBe(false);

        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        expect(game.currentStepIndex).toBe(StepIndex.Upkeep);
        expect(game.stack.objects).toHaveLength(1);
        passPriorityRound();
        const choice = game.pendingManaPaymentChoice;
        expect(choice).toMatchObject({ player: controller, cost: "{U}" });
        choice.submit(controller, ManaPaymentDecision.Pay);
        expect(paymentLand.tapped).toBe(true);
        expect(controller.graveyard.objects).toHaveLength(0);

        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        passPriorityRound();
        expect(paymentLand.tapped).toBe(true);
        expect(game.pendingManaPaymentChoice).toBeNull();
        expect(controller.graveyard.objects.at(-1).card).toBe(stasis.card);
    });

    test("declining payment restores untap starting with the following turn", () => {
        const paymentLand = addTestCard(island, controller, controller.battlefield);
        const creature = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        creature.tapped = true;
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        passPriorityRound();
        game.pendingManaPaymentChoice.submit(controller, ManaPaymentDecision.Decline);
        expect(controller.graveyard.objects.at(-1).card).toBe(stasis.card);
        expect(paymentLand.tapped).toBe(false);
        expect(creature.tapped).toBe(true);

        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        expect(game.currentStepIndex).toBe(StepIndex.Untap);
        expect(creature.tapped).toBe(false);
    });
});

describe("Steal Artifact", () => {
    test("takes control of an artifact while attached and returns it when the Aura leaves", () => {
        Game.init();
        const caster = game.addPlayer([]);
        const opponent = game.addPlayer([]);
        startMainPhase();
        const card = addTestCard(cardData.find(def => def.name === "Steal Artifact"), caster, caster.hand);
        const prism = addTestCard(cardData.find(def => def.name === "Celestial Prism"), opponent, opponent.battlefield);
        const bears = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        caster.manaPool[ManaColour.U] = 4;
        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        expect(game.pendingTargeter.validateTargets([bears])).toBe(false);
        game.pendingTargeter.onTargeted([prism]);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        passPriorityRound();

        const aura = caster.battlefield.objects.find(object => object.card === card.card);
        expect(aura.attachedTo).toBe(prism);
        expect(prism).toMatchObject({ controller: caster, owner: opponent });
        moveTestCard(aura, caster.graveyard);
        expect(prism.controller).toBe(opponent);
        expect(opponent.battlefield.objects).toContain(prism);
    });
});

describe("Thoughtlace", () => {
    const def = cardData.find(card => card.name === "Thoughtlace");
    let caster: Player;
    let opponent: Player;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer([]);
        opponent = game.addPlayer([]);
        startMainPhase();
    });

    test("pays {U} and makes a permanent blue through cleanup", () => {
        const card = addTestCard(def, caster, caster.hand);
        const target = addTestCard(cardData[MONS_GOBLIN_RAIDERS], opponent, opponent.battlefield);
        caster.manaPool[ManaColour.U] = 1;
        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        expect(game.pendingTargeter.validateTargets([opponent])).toBe(false);
        game.pendingTargeter.onTargeted([target]);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        passPriorityRound();
        gameEventManager.addEvent(new GameEvent_Cleanup(caster));
        expect(target.colours).toEqual(new Set(["U"]));
        expect(moveTestCard(target, opponent.hand).colours).toEqual(new Set(["R"]));
    });

    test("a creature spell made blue enters the battlefield blue", () => {
        const creature = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.hand);
        expect(game.stack.spellCast(opponent, creature)).toBe(true);
        const [spell] = game.stack.objects;
        const card = addTestCard(def, caster, caster.hand);
        expect(game.stack.spellCast(caster, card, [spell])).toBe(true);
        passPriorityRound();
        expect(spell).toMatchObject({ colours: new Set(["U"]) });
        passPriorityRound();
        expect(opponent.battlefield.objects[0]).toMatchObject({ card: creature.card, colours: new Set(["U"]), cost: creature.cost });
    });
});

describe("Time Walk", () => {
    let caster: Player;
    let opponent: Player;
    let card: CardObject;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer(BASIC_DECK);
        opponent = game.addPlayer(BASIC_DECK);
        startMainPhase({ openingHandSize: 0 });
        card = addTestCard(cardData.find(def => def.name === "Time Walk"), caster, caster.hand);
        caster.manaPool[ManaColour.U] = 1;
        caster.manaPool[ManaColour.Colourless] = 1;
        playerActionManager.getCardActions(card, caster)[0].perform(caster);
    });

    test("resolves for {1}{U} and gives its controller a full extra turn", () => {
        passPriorityRound();
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        expect(caster.manaPool[ManaColour.Colourless]).toBe(0);
        expect(caster.graveyard.objects.at(-1).card).toBe(card.card);
        expect(game.currentStepIndex).toBe(StepIndex.Main);
        expect(game.turnNumber).toBe(0);

        const land = addTestCard(cardData[FOREST], caster, caster.battlefield);
        land.tapped = true;
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        expect(game.currentTurnPlayer()).toBe(caster);
        expect(game.turnNumber).toBe(1);
        expect(land.tapped).toBe(false);
        const handSize = caster.hand.objects.length;
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Draw));
        expect(caster.hand.objects).toHaveLength(handSize + 1);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        expect(game.currentTurnPlayer()).toBe(opponent);
    });

    test("a countered Time Walk leaves the opponent next in turn order", () => {
        const counter = addTestCard(cardData.find(def => def.name === "Counterspell"), opponent, opponent.hand);
        expect(game.stack.spellCast(opponent, counter, [game.stack.objects[0]])).toBe(true);
        passPriorityRound();
        expect(caster.graveyard.objects.at(-1).card).toBe(card.card);
        gameEventManager.addEvent(new GameEvent_GoToNextTurn());
        expect(game.currentTurnPlayer()).toBe(opponent);
    });
});

describe("Timetwister", () => {
    test("both players shuffle before drawing seven, with Timetwister still on the stack", () => {
        Game.init();
        const caster = game.addPlayer([]);
        const opponent = game.addPlayer([]);
        startMainPhase();
        const pools = game.players.map(player => {
            const hand = addTestCard(cardData[FOREST], player, player.hand);
            const grave = addTestCard(cardData[GRIZZLY_BEARS], player, player.graveyard);
            const library = Array.from({ length: 7 }, () => addTestCard(cardData[FOREST], player, player.library));
            return { hand, cards: [hand, grave, ...library].map(object => object.card) };
        });
        const land = addTestCard(cardData[FOREST], caster, caster.battlefield);
        const exiled = addTestCard(cardData[FOREST], opponent, game.exile);
        const twister = addTestCard(cardData.find(card => card.name === "Timetwister"), caster, caster.hand);
        caster.manaPool[ManaColour.U] = 1;
        caster.manaPool[ManaColour.Colourless] = 2;
        playerActionManager.getCardActions(twister, caster)[0].perform(caster);
        const [spell] = game.stack.objects;
        const shuffles = game.players.map(player => vi.spyOn(player.library, "shuffle"));
        const draws: Player[] = [];
        gameEventManager.onGamePerformed<GameEvent_DrawCard>(GameEventType.DrawCard, event => {
            expect(spell.zone).toBe(game.stack);
            for (const shuffle of shuffles)
                expect(shuffle).toHaveBeenCalledTimes(1);
            draws.push(event.player);
        });

        passPriorityRound();
        chooseEarliestTimestamps(caster, pools[0].hand);
        chooseEarliestTimestamps(opponent, pools[1].hand);

        expect(draws.map(player => player.id)).toEqual([...Array(7).fill(caster.id), ...Array(7).fill(opponent.id)]);
        for (const [i, player] of game.players.entries()) {
            expect(player.hand.objects).toHaveLength(7);
            expect(player.library.objects).toHaveLength(2);
            expect(new Set([...player.hand.objects, ...player.library.objects].map(object => object.card)))
                .toEqual(new Set(pools[i].cards));
        }
        expect(caster.graveyard.objects.map(object => object.card)).toEqual([twister.card]);
        expect(opponent.graveyard.objects).toHaveLength(0);
        expect(land.zone).toBe(caster.battlefield);
        expect(exiled.zone).toBe(game.exile);
    });
});

describe("Twiddle", () => {
    let caster: Player;
    let opponent: Player;
    let card: CardObject;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer([]);
        opponent = game.addPlayer([]);
        startMainPhase();
        card = addTestCard(cardData.find(def => def.name === "Twiddle"), caster, caster.hand);
    });

    test("pays {U}, targets an artifact, creature, or land, and can tap it", () => {
        const prism = addTestCard(cardData.find(def => def.name === "Celestial Prism"), opponent, opponent.battlefield);
        const bears = addTestCard(cardData[GRIZZLY_BEARS], caster, caster.battlefield);
        const land = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        const castle = addTestCard(cardData.find(def => def.name === "Castle"), caster, caster.battlefield);
        caster.manaPool[ManaColour.U] = 1;
        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        const targeter = game.pendingTargeter;
        for (const target of [prism, bears, land])
            expect(targeter.validateTargets([target])).toBe(true);
        expect(targeter.validateTargets([castle])).toBe(false);
        expect(targeter.validateTargets([opponent])).toBe(false);
        targeter.onTargeted([prism]);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        expect(game.pendingOptionChoice).toBeNull();

        passPriorityRound();
        expect(game.pendingOptionChoice).toMatchObject({ player: caster, options: ["Tap", "Leave unchanged"] });
        game.pendingOptionChoice.submit(caster, 0);
        expect(prism.tapped).toBe(true);
        expect(caster.graveyard.objects.at(-1).card).toBe(card.card);
    });

    test.each(["Untap", "Leave unchanged"])("offers %s when the opponent taps the land in response", label => {
        const land = addTestCard(cardData[FOREST], opponent, opponent.battlefield);
        expect(game.stack.spellCast(caster, card, [land])).toBe(true);
        gameEventManager.addEvent(new GameEvent_TapCard(land));
        passPriorityRound();
        expect(game.pendingOptionChoice).toMatchObject({ player: caster, options: ["Untap", "Leave unchanged"] });
        const choice = game.pendingOptionChoice;
        choice.submit(caster, choice.options.indexOf(label));
        expect(land.tapped).toBe(label === "Leave unchanged");
    });

    test("offers no choice when the target has left the battlefield", () => {
        const bears = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
        expect(game.stack.spellCast(caster, card, [bears])).toBe(true);
        moveTestCard(bears, opponent.hand);
        passPriorityRound();
        expect(game.pendingOptionChoice).toBeNull();
        expect(caster.graveyard.objects.at(-1).card).toBe(card.card);
    });
});

describe("Unsummon", () => {
    test("pays {U} and returns a borrowed creature to its owner's hand", () => {
        Game.init();
        const caster = game.addPlayer([]);
        const owner = game.addPlayer([]);
        startMainPhase();
        const bears = addTestCard(cardData[GRIZZLY_BEARS], owner, owner.hand);
        const enter = new GameEvent_ChangeCardZone(bears, caster.battlefield, { controller: caster });
        gameEventManager.addEvent(enter);
        const land = addTestCard(cardData[FOREST], owner, owner.battlefield);
        const card = addTestCard(cardData.find(def => def.name === "Unsummon"), caster, caster.hand);
        caster.manaPool[ManaColour.U] = 1;
        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        expect(game.pendingTargeter.validateTargets([land])).toBe(false);
        expect(enter.newObject.controller).toBe(caster);
        game.pendingTargeter.onTargeted([enter.newObject]);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        passPriorityRound();

        expect(owner.hand.objects.map(object => object.card)).toEqual([bears.card]);
        expect(caster.battlefield.objects).toHaveLength(0);
        expect(caster.graveyard.objects.at(-1).card).toBe(card.card);
    });
});

describe("Vesuvan Doppelganger", () => {
    const def = cardData.find(card => card.name === "Vesuvan Doppelganger");
    const clone = cardData.find(card => card.name === "Clone");
    const elemental = cardData.find(card => card.name === "Air Elemental");
    let player: Player;
    let opponent: Player;
    let bears: Permanent;

    beforeEach(() => {
        Game.init();
        player = game.addPlayer([]);
        opponent = game.addPlayer([]);
        bears = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
    });

    function enterCopy(original: Permanent, card = def, controller = player) {
        addTestCard(card, controller, controller.battlefield);
        game.pendingOptionalChoice.submit(controller, OptionalDecision.Accept);
        game.pendingResolutionChoice.submit(controller, [original]);
        return controller.battlefield.objects.at(-1);
    }

    function upkeep(controller: Player) {
        gameEventManager.addEvent(new GameEvent_StepStart(controller, StepIndex.Upkeep));
    }

    test("declining its entry choice leaves a printed 0/0 with no upkeep ability", () => {
        const card = addTestCard(def, player, player.hand);
        expect(game.stack.spellCast(player, card)).toBe(true);
        game.stack.resolveAll();
        game.pendingOptionalChoice.submit(player, OptionalDecision.Decline);
        expect(player.graveyard.objects[0].card).toBe(card.card);
        upkeep(player);
        expect(game.hasPendingPlayerInput).toBe(false);
        expect(game.stack.objects).toHaveLength(0);
    });

    test("entry can copy a creature with protection from blue, and upkeep respects that protection", () => {
        const protectedCreature = addTestCard({ ...bears.def, abilities: [{ parts: {
            AbilityPart_Protection: { colour: "U" },
        } }] }, opponent, opponent.battlefield);
        const copy = enterCopy(protectedCreature);
        expect(copy.cost).toEqual(protectedCreature.cost);
        expect(copy.colours).toEqual(new Set(["U"]));
        expect(copy.subtypes).toEqual(bears.subtypes);
        expect(copy.abilities[1].getRulesText()).toContain("At the beginning of your upkeep");
        upkeep(opponent);
        expect(game.hasPendingPlayerInput).toBe(false);
        upkeep(player);
        expect(game.pendingTargeter.validateTargets([bears])).toBe(true);
        expect(game.pendingTargeter.validateTargets([protectedCreature])).toBe(false);
        game.pendingTargeter.onTargeted([bears], player);
        game.stack.resolveAll();
        game.pendingOptionChoice.submit(player, 1);
        expect(copy.printedFace).toBe(protectedCreature.card.def);
    });

    test("changing form keeps the same permanent, damage and tapped status, without triggering entry", () => {
        const angel = cardData.find(card => card.name === "Serra Angel");
        const entrant = addTestCard({ ...angel, abilities: [...angel.abilities, { parts: {
            AbilityPart_Trigger_Enters: { type: CardType.Creature },
            AbilityPart_Effect_GainLife: { target: "THIS.controller", amount: 1 },
        } }] }, opponent, opponent.battlefield);
        const copy = enterCopy(bears);
        game.stack.resolveAll();
        copy.tapped = true;
        copy.damageTaken = 1;
        copy.colours = new Set(["R"]);
        const timestamp = copy.timestamp;
        const life = player.life;
        upkeep(player);
        game.pendingTargeter.onTargeted([entrant], player);
        expect((game.stack.objects.at(-1) as StackAbility).targets).toEqual([entrant]);
        expect(game.pendingOptionChoice).toBeNull();
        game.stack.resolveAll();
        game.pendingOptionChoice.submit(player, 0);
        expect(player.battlefield.objects).toEqual([copy]);
        expect(copy).toMatchObject({ name: angel.name, timestamp, tapped: true, damageTaken: 1 });
        expect(copy.hasKeyword(Keyword.Flying)).toBe(true);
        expect(player.life).toBe(life);
        expect(copy.colours).toEqual(new Set(["R"]));
        const laterCopy = enterCopy(copy, clone);
        expect(laterCopy.colours).toEqual(new Set(["U"]));
        expect(laterCopy.printedFace).toBe(entrant.card.def);
    });

    test("Clone inherits the upkeep trigger and uses its own controller and copy source", () => {
        const original = enterCopy(bears);
        const other = enterCopy(original, clone, opponent);
        const target = addTestCard(elemental, player, player.battlefield);
        upkeep(opponent);
        expect(game.pendingTargeter.player).toBe(opponent);
        game.pendingTargeter.onTargeted([target], opponent);
        game.stack.resolveAll();
        game.pendingOptionChoice.submit(opponent, 0);
        expect(other.name).toBe(elemental.name);
        expect(other.colours).toEqual(new Set(["U"]));
        expect(original.name).toBe(bears.name);
    });

    test("a Clone carries the saved upkeep definition after the original leaves", () => {
        const original = enterCopy(bears);
        const other = enterCopy(original, clone, opponent);
        moveTestCard(original, player.hand);
        const target = addTestCard(elemental, player, player.battlefield);
        for (const creature of [target, bears, target]) {
            upkeep(opponent);
            game.pendingTargeter.onTargeted([creature], opponent);
            game.stack.resolveAll();
            game.pendingOptionChoice.submit(opponent, 0);
            expect(other.name).toBe(creature.name);
            expect(game.stack.objects).toHaveLength(0);
        }
    });

    test("copying itself adds another independent upkeep trigger", () => {
        const copy = enterCopy(bears);
        const target = addTestCard(elemental, opponent, opponent.battlefield);
        upkeep(player);
        game.pendingTargeter.onTargeted([copy], player);
        game.stack.resolveAll();
        game.pendingOptionChoice.submit(player, 0);
        upkeep(player);
        chooseTriggerOrder();
        for (const choice of [bears, target])
            game.pendingTargeter.onTargeted([choice], player);
        expect(game.stack.objects).toHaveLength(2);
        game.stack.resolveAll();
        game.pendingOptionChoice.submit(player, 0);
        expect(copy.name).toBe(target.name);
        game.pendingOptionChoice.submit(player, 0);
        expect(copy.name).toBe(bears.name);
        upkeep(player);
        game.pendingTargeter.onTargeted([copy], player);
        expect(game.hasPendingPlayerInput).toBe(false);
        expect(game.stack.objects).toHaveLength(1);
    });

    test.each(["target", "source"])("a %s that leaves and returns is a new object", leaving => {
        const copy = enterCopy(bears);
        const target = addTestCard(elemental, opponent, opponent.battlefield);
        upkeep(player);
        game.pendingTargeter.onTargeted([target], player);
        const object = leaving === "target" ? target : copy;
        const card = moveTestCard(object, object.owner.hand);
        if (leaving === "source") {
            moveTestCard(card, player.battlefield);
            game.pendingOptionalChoice.submit(player, OptionalDecision.Accept);
            game.pendingResolutionChoice.submit(player, [bears]);
        } else {
            moveTestCard(card, opponent.battlefield);
        }
        game.stack.resolveAll();
        expect(game.hasPendingPlayerInput).toBe(false);
        expect(player.battlefield.objects[0].name).toBe(bears.name);
    });
});

describe("Volcanic Eruption", () => {
    const eruption = cardData.find(card => card.name === "Volcanic Eruption");
    let caster: Player;
    let opponent: Player;

    beforeEach(() => {
        Game.init();
        caster = game.addPlayer(BASIC_DECK);
        opponent = game.addPlayer(BASIC_DECK);
        startMainPhase();
    });

    test("requires X distinct Mountains and deals damage after their destruction finishes", () => {
        gameEventManager.manualGraveyardOrdering = true;
        const card = addTestCard(eruption, caster, caster.hand);
        const first = addTestCard(cardData[MOUNTAIN], opponent, opponent.battlefield);
        const second = addTestCard(cardData[MOUNTAIN], opponent, opponent.battlefield);
        const wall = cardData.find(def => def.name === "Wall of Air");
        const blockers = game.players.map(player => addTestCard(wall, player, player.battlefield));

        caster.manaPool[ManaColour.U] = 6;
        new PlayerActions.PlayCard(card).perform(caster);
        const choice = game.pendingXChoice;
        choice.submit(caster, 3);
        expect(game.pendingXChoice).toBe(choice);
        choice.submit(caster, 2);
        const targeter = game.pendingTargeter;
        expect(targeter.count).toBe(2);
        for (const invalid of [[first], [first, first], [first, blockers[0]]])
            expect(targeter.validateTargets(invalid)).toBe(false);
        targeter.onTargeted([first, second]);
        expect(caster.manaPool[ManaColour.U]).toBe(1);

        passPriorityRound();
        expect(game.players.map(player => player.life)).toEqual([20, 20]);
        chooseEarliestTimestamps(opponent, first);
        keepGraveyardOrder(opponent);
        expect(opponent.graveyard.objects.map(object => object.card)).toEqual([first.card, second.card]);
        expect(game.players.map(player => player.life)).toEqual([18, 18]);
        expect(blockers.map(creature => creature.damageTaken)).toEqual([2, 2]);
    });

    test("counts only legal Mountains that reach a graveyard, including when another regenerates", () => {
        const card = addTestCard(eruption, caster, caster.hand);
        const [destroyed, regenerated, removed] = Array.from({ length: 3 }, () =>
            addTestCard(cardData[MOUNTAIN], opponent, opponent.battlefield));
        makeAbility({ parts: { AbilityPart_Effect_Regenerate: { recipient: "THIS" } } }, regenerated).fireSignal("default");
        expect(game.stack.spellCast(caster, card, [destroyed, regenerated, removed], 3)).toBe(true);
        const returned = moveTestCard(moveTestCard(removed, opponent.hand), opponent.battlefield);
        passPriorityRound();
        expect(opponent.graveyard.objects.map(object => object.card)).toEqual([destroyed.card]);
        expect(regenerated.tapped).toBe(true);
        expect(opponent.battlefield.objects).toEqual([regenerated, returned]);
        expect(game.players.map(player => player.life)).toEqual([19, 19]);
    });

    test("casts for {U}{U}{U} with X zero and no Mountains or damage events", () => {
        const card = addTestCard(eruption, caster, caster.hand);
        caster.manaPool[ManaColour.U] = 3;
        playerActionManager.getCardActions(card, caster)[0].perform(caster);
        game.pendingXChoice.submit(caster, 0);
        expect(game.pendingTargeter).toBeNull();
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        expect(game.stack.objects.at(-1)).toMatchObject({ chosenX: 0, targets: [] });
        const damage = vi.fn();
        gameEventManager.records.on(GameRecordType.DamageDealt, damage);
        passPriorityRound();
        expect(caster.graveyard.objects.map(object => object.card)).toEqual([card.card]);
        expect(damage).not.toHaveBeenCalled();
    });
});

describe("Wall of Water", () => {
    test("each blue mana buys a separate +1/+0 activation that expires at cleanup", () => {
        Game.init();
        const caster = game.addPlayer(BASIC_DECK);
        game.addPlayer(BASIC_DECK);
        startMainPhase();
        const wall = addTestCard(cardData.find(card => card.name === "Wall of Water"), caster, caster.battlefield);
        expect(playerActionManager.getCardActions(wall, caster)).toHaveLength(0);
        caster.manaPool[ManaColour.U] = 2;
        playerActionManager.getCardActions(wall, caster)[0].perform(caster);
        playerActionManager.getCardActions(wall, caster)[0].perform(caster);
        expect(caster.manaPool[ManaColour.U]).toBe(0);
        expect(wall.power).toBe(0);
        passPriorityRound();
        expect(wall.power).toBe(1);
        passPriorityRound();
        expect(wall).toMatchObject({ power: 2, toughness: 5 });
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Cleanup));
        expect(wall).toMatchObject({ power: 0, toughness: 5 });
    });
});
