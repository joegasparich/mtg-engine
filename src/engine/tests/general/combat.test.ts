import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { AdditionalBlockCount } from "@engine/abilities/parts/AbilityPart_BlockAdditionalCreatures";
import { PlayerActions } from "@engine/actions";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { snapshotCardState } from "@engine/CardState";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { CombatManager } from "@engine/CombatManager";
import { GameEvent_BecomeBlocked } from "@engine/events/GameEvent_BecomeBlocked";
import { GameEvent_Advance,GameEvent_ChangeCardZone,GameEvent_DeclareAttacker,GameEvent_GoToNextStep,GameEvent_GoToNextTurn,GameEvent_GoToStep,GameEvent_TapAttacker,GameEvent_TapCard } from "@engine/events";
import { type DamageDealt,GameRecordType } from "@engine/events/GameRecord";
import { GameEvent_CheckRequiredAttack,GameEvent_DeclareBlocker } from "@engine/events/GameEvent_CardInteractionChecks";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import Player from "@engine/Player";
import { StepIndex } from "@engine/Step";
import type { CardObject,Permanent } from "@engine/GameObject";
import { addTestCard,AIR_ELEMENTAL,BASIC_DECK,GRIZZLY_BEARS,MONS_GOBLIN_RAIDERS,MOUNTAIN,moveTestCard,passPriorityRound } from "@engine/tests/testData";
import { BasicLandType,CardType,Keyword } from "~/defs";
import { cardData } from "~/index";

let playerA: Player;
let playerB: Player;

beforeEach(async () => {
    game?.reset();
    Game.init();
    game.players.length = 0;
    playerA = game.addPlayer(BASIC_DECK);
    playerB = game.addPlayer(BASIC_DECK);
});

test("should trade", () => {
    const bearsA = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const bearsB = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);

    game.startGame({allowAutoSkip: false});
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    (new PlayerActions.DeclareAttacker(bearsA).perform(playerA, [playerB]));
    gameEventManager.addEvent(new GameEvent_GoToNextStep());
    expect(bearsA.tapped).toBe(true);
    (new PlayerActions.DeclareBlocker(bearsB).perform(playerB, [bearsA]));
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));

    expect(playerA.graveyard.objects).toContainEqual(expect.objectContaining({ card: bearsA.card }));
    expect(playerB.graveyard.objects).toContainEqual(expect.objectContaining({ card: bearsB.card }));
});

test("the attacking predicate matches from confirmed declaration until removal from combat", () => {
    const creature = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    game.startGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerActions.DeclareAttacker(creature).perform(playerA, [playerB]);
    expect(matchesCardPredicate(creature, { attacking: false })).toBe(true);
    gameEventManager.addEvent(new GameEvent_Advance(playerA));
    expect(matchesCardPredicate(creature, { attacking: true })).toBe(true);
    const whileAttacking = snapshotCardState(creature);

    creature.controller = playerB;
    expect(matchesCardPredicate(creature, { attacking: false, attackedThisTurn: true })).toBe(true);
    expect(matchesCardPredicate(whileAttacking, { attacking: true })).toBe(true);
});

test("unblocked status requires confirmed blocks and ends when an attacker leaves combat", () => {
    const attackers = Array.from({ length: 3 }, () => addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield));
    game.startGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const attacker of attackers)
        new PlayerActions.DeclareAttacker(attacker).perform(playerA, [playerB]);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
    expect(attackers.some(CombatManager.isUnblocked)).toBe(false);
    expect(gameEventManager.records.thisTurn(GameRecordType.AttacksUnblocked)).toHaveLength(0);
    gameEventManager.addEvent(new GameEvent_Advance(playerB));
    expect(attackers.every(CombatManager.isUnblocked)).toBe(true);
    expect(gameEventManager.records.thisTurn(GameRecordType.AttacksUnblocked).map(record => record.attacker)).toEqual(attackers);

    const [stolen, changed, remaining] = attackers;
    stolen.controller = playerB;
    stolen.controller = playerA;
    changed.types = [CardType.Artifact];
    changed.types = [CardType.Creature];
    expect(CombatManager.isUnblocked(stolen)).toBe(false);
    expect(CombatManager.isUnblocked(changed)).toBe(false);
    expect(CombatManager.isUnblocked(remaining)).toBe(true);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.SecondMain));
    expect(playerB.life).toBe(18);
    expect(CombatManager.isUnblocked(remaining)).toBe(false);
    expect(gameEventManager.records.thisTurn(GameRecordType.AttacksUnblocked)).toHaveLength(3);
});

test("a confirmed blocker remains blocking after its attacker leaves until combat ends", () => {
    const attacker = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const blocker = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);
    game.startGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerActions.DeclareAttacker(attacker).perform(playerA, [playerB]);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
    new PlayerActions.DeclareBlocker(blocker).perform(playerB, [attacker]);
    expect(CombatManager.isBlocking(blocker)).toBe(false);
    gameEventManager.addEvent(new GameEvent_Advance(playerB));
    expect(CombatManager.isBlocking(blocker)).toBe(true);
    moveTestCard(attacker, playerA.hand);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));
    expect(CombatManager.isBlocking(blocker)).toBe(true);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.SecondMain));
    expect(CombatManager.isBlocking(blocker)).toBe(false);
});

function beginDamage(attackers: Permanent[], blocks: [Permanent, Permanent][] = []) {
    game.startGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const attacker of attackers)
        new PlayerActions.DeclareAttacker(attacker).perform(playerA, [playerB]);
    gameEventManager.addEvent(new GameEvent_Advance(playerA));
    passPriorityRound();

    for (const [blocker, attacker] of blocks)
        new PlayerActions.DeclareBlocker(blocker).perform(playerB, [attacker]);
    gameEventManager.addEvent(new GameEvent_Advance(playerB));
    passPriorityRound();
}

describe("trample", () => {
    function creature(player: Player, power: number, toughness: number, ...keywords: Keyword[]) {
        return addTestCard({ ...cardData[GRIZZLY_BEARS], power, toughness,
            abilities: keywords.map(keyword => ({ keyword, parts: {} })) }, player, player.battlefield);
    }

    test("requires lethal on every blocker before assigning any damage to the defender", () => {
        const attacker = creature(playerA, 7, 7, Keyword.Trample);
        const first = creature(playerB, 1, 4);
        const second = creature(playerB, 1, 3);
        first.damageTaken = 2;
        beginDamage([attacker], [[first, attacker], [second, attacker]]);
        const choice = game.pendingCombatDamageChoice;
        expect(choice.recipients).toEqual([first, second, playerB]);
        expect(choice.canAssign([7, 0, 0])).toBe(true);
        choice.submit(playerA, [3, 2, 2]);
        expect(game.pendingCombatDamageChoice).toBe(choice);
        choice.submit(playerA, [2, 3, 2]);
        expect([first.damageTaken, second.damageTaken, attacker.damageTaken]).toEqual([4, 3, 2]);
        expect(playerB.life).toBe(18);
    });

    test("tramples for full damage in the second strike step after the blocker dies", () => {
        const attacker = creature(playerA, 4, 4, Keyword.Trample, Keyword.DoubleStrike);
        const blocker = creature(playerB, 1, 2);
        beginDamage([attacker], [[blocker, attacker]]);
        game.pendingCombatDamageChoice.submit(playerA, [4, 0]);
        expect(blocker.retired).toBe(true);
        expect(playerB.life).toBe(20);
        passPriorityRound();
        expect(game.currentStepIndex).toBe(StepIndex.CombatDamage);
        expect(playerB.life).toBe(16);
    });

    test("banding lets the defender assign all damage to their blocker and trample does not apply while blocking", () => {
        const attacker = creature(playerA, 7, 7, Keyword.Trample);
        const blocker = creature(playerB, 9, 3, Keyword.Banding, Keyword.Trample);
        beginDamage([attacker], [[blocker, attacker]]);
        const choice = game.pendingCombatDamageChoice;
        expect(choice.player).toBe(playerB);
        choice.submit(playerB, [7, 0]);
        expect(attacker.damageTaken).toBe(9);
        expect(blocker.damageTaken).toBe(7);
        expect([playerA.life, playerB.life]).toEqual([20, 20]);
    });

    test("counts a later attacker's assignment to a shared blocker and retries an illegal combined split", () => {
        const trampler = creature(playerA, 4, 4, Keyword.Trample);
        const partner = creature(playerA, 2, 2);
        const shared = addTestCard({ ...cardData[GRIZZLY_BEARS], power: 0,
            abilities: [{ parts: { AbilityPart_BlockAdditionalCreatures: { count: AdditionalBlockCount.Any } } }] }, playerB, playerB.battlefield);
        const other = creature(playerB, 0, 3);
        beginDamage([trampler, partner], [[shared, trampler], [shared, partner], [other, partner]]);
        game.pendingCombatDamageChoice.submit(playerA, [0, 4]);
        game.pendingCombatDamageChoice.submit(playerA, [0, 2]);
        const retry = game.pendingCombatDamageChoice;
        expect(retry.source).toBe(trampler);
        expect(retry.reassign).toBe(true);
        expect([playerB.life, shared.damageTaken, other.damageTaken]).toEqual([20, 0, 0]);
        retry.submit(playerA, [0, 4]);
        game.pendingCombatDamageChoice.submit(playerA, [2, 0]);
        expect([playerB.life, shared.damageTaken, other.damageTaken]).toEqual([16, 2, 0]);
    });
});

describe("first strike and double strike", () => {
    test.each(["attacker", "blocker"])("a first-striking %s survives lethal combat", firstStriker => {
        const attacker = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
        const blocker = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);
        const [winner, loser] = firstStriker === "attacker" ? [attacker, blocker] : [blocker, attacker];
        winner.grantAbility({ keyword: Keyword.FirstStrike, parts: {} }, winner);

        beginDamage([attacker], [[blocker, attacker]]);

        expect(game.currentStepIndex).toBe(StepIndex.FirstStrikeDamage);
        expect(loser.retired).toBe(true);
        expect(winner.damageTaken).toBe(0);
        expect(game.priorityPlayer).toBe(playerA);

        passPriorityRound();
        expect(game.currentStepIndex).toBe(StepIndex.CombatDamage);
        expect(winner.damageTaken).toBe(0);
        expect(playerB.life).toBe(20);
    });

    test("a first striker outside combat does not add a combat damage step", () => {
        const attacker = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
        const bystander = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);
        bystander.grantAbility({ keyword: Keyword.FirstStrike, parts: {} }, bystander);

        beginDamage([attacker]);

        expect(game.currentStepIndex).toBe(StepIndex.CombatDamage);
        expect(playerB.life).toBe(18);
        passPriorityRound();
        expect(game.currentStepIndex).toBe(StepIndex.EndOfCombat);
    });

    test.each([0, 2])("regular damage uses the first strike snapshot even at first-step power %i", power => {
        const first = addTestCard({ ...cardData[GRIZZLY_BEARS], power }, playerA, playerA.battlefield);
        const second = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
        const { revoke } = first.grantAbility({ keyword: Keyword.FirstStrike, parts: {} }, first);

        beginDamage([first, second]);
        expect(game.currentStepIndex).toBe(StepIndex.FirstStrikeDamage);
        expect(playerB.life).toBe(20 - power);

        revoke();
        first.power = 2;
        second.grantAbility({ keyword: Keyword.FirstStrike, parts: {} }, second);
        passPriorityRound();

        expect(game.currentStepIndex).toBe(StepIndex.CombatDamage);
        expect(playerB.life).toBe(18 - power);
    });

    test("double strike by itself creates two damage steps", () => {
        const attacker = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
        attacker.grantAbility({ keyword: Keyword.DoubleStrike, parts: {} }, attacker);

        beginDamage([attacker]);
        expect(game.currentStepIndex).toBe(StepIndex.FirstStrikeDamage);
        expect(playerB.life).toBe(18);
        passPriorityRound();

        expect(game.currentStepIndex).toBe(StepIndex.CombatDamage);
        expect(playerB.life).toBe(16);
    });

    test("double strike can be gained or lost before regular damage", () => {
        const [keepsStrike, losesStrike, gainsStrike] = Array.from({ length: 3 },
            () => addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield));
        const doubleStrike = { keyword: Keyword.DoubleStrike, parts: {} };
        keepsStrike.grantAbility(doubleStrike, keepsStrike);
        const { revoke } = losesStrike.grantAbility(doubleStrike, losesStrike);
        // 702.4d: A creature that already has first strike can gain a second hit.
        gainsStrike.grantAbility({ keyword: Keyword.FirstStrike, parts: {} }, gainsStrike);

        const hits: CardObject[] = [];
        gameEventManager.records.on(GameRecordType.DamageDealt, event => {
            if (event.recipient === playerB)
                hits.push(event.source);
        });
        beginDamage([keepsStrike, losesStrike, gainsStrike]);
        expect(game.currentStepIndex).toBe(StepIndex.FirstStrikeDamage);
        expect(hits).toEqual([keepsStrike, losesStrike, gainsStrike]);

        revoke();
        gainsStrike.grantAbility(doubleStrike, gainsStrike);
        passPriorityRound();

        expect(game.currentStepIndex).toBe(StepIndex.CombatDamage);
        expect(hits.slice(3)).toEqual([keepsStrike, gainsStrike]);
    });

    test("a first strike damage split resolves before priority and remaining blockers deal regular damage", () => {
        const attacker = addTestCard({ ...cardData[GRIZZLY_BEARS], toughness: 3 }, playerA, playerA.battlefield);
        const first = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);
        const second = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);
        attacker.grantAbility({ keyword: Keyword.FirstStrike, parts: {} }, attacker);

        beginDamage([attacker], [[first, attacker], [second, attacker]]);
        expect(game.currentStepIndex).toBe(StepIndex.FirstStrikeDamage);
        expect(game.priorityPlayer).toBeNull();
        const choice = game.pendingCombatDamageChoice;
        expect(choice).toMatchObject({ player: playerA, source: attacker, recipients: [first, second], total: 2 });
        choice.submit(playerA, [2, 0]);

        expect(first.retired).toBe(true);
        expect(attacker.damageTaken).toBe(0);
        expect(game.priorityPlayer).toBe(playerA);
        passPriorityRound();

        expect(game.currentStepIndex).toBe(StepIndex.CombatDamage);
        expect(attacker.damageTaken).toBe(2);
        expect(second.damageTaken).toBe(0);
    });
});

test("unblocked attackers deal player damage simultaneously with blocked combat damage", () => {
    const blocked = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const unblocked = addTestCard(cardData[MONS_GOBLIN_RAIDERS], playerA, playerA.battlefield);
    const blocker = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);
    game.startGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const attacker of [blocked, unblocked])
        new PlayerActions.DeclareAttacker(attacker).perform(playerA, [playerB]);
    gameEventManager.addEvent(new GameEvent_GoToNextStep());
    new PlayerActions.DeclareBlocker(blocker).perform(playerB, [blocked]);

    const observeDamage = vi.fn((event: DamageDealt) => {
        expect(blocked.damageTaken).toBe(2);
        expect(blocker.damageTaken).toBe(2);
        expect(playerB.life).toBe(19);
        expect(event.source).toBe(unblocked);
    });
    gameEventManager.records.on(GameRecordType.DamageDealt, observeDamage, { matches: event => event.recipient === playerB });
    gameEventManager.addEvent(new GameEvent_GoToNextStep());
    expect(observeDamage).toHaveBeenCalledOnce();
});

test("a blocked attacker deals no player damage after its blocker leaves combat", () => {
    const attacker = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const blocker = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);
    game.startGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerActions.DeclareAttacker(attacker).perform(playerA, [playerB]);
    gameEventManager.addEvent(new GameEvent_GoToNextStep());
    new PlayerActions.DeclareBlocker(blocker).perform(playerB, [attacker]);
    gameEventManager.addEvent(new GameEvent_Advance(playerB));
    expect(CombatManager.isBlocked(attacker)).toBe(true);
    blocker.destroy();

    gameEventManager.addEvent(new GameEvent_GoToNextStep());
    expect(playerB.life).toBe(20);
});

test("attacker should win", () => {
    const bears = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const goblins = addTestCard(cardData[MONS_GOBLIN_RAIDERS], playerB, playerB.battlefield);

    game.startGame({allowAutoSkip: false});
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    (new PlayerActions.DeclareAttacker(bears).perform(playerA, [playerB]));
    gameEventManager.addEvent(new GameEvent_GoToNextStep());
    (new PlayerActions.DeclareBlocker(goblins).perform(playerB, [bears]));
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));

    expect(bears.zone).toBe(playerA.battlefield);
    expect(playerB.graveyard.objects).toContainEqual(expect.objectContaining({ card: goblins.card }));
});

test("blocker should win", () => {
    const goblins = addTestCard(cardData[MONS_GOBLIN_RAIDERS], playerA, playerA.battlefield);
    const bears = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);

    game.startGame({allowAutoSkip: false});
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    (new PlayerActions.DeclareAttacker(goblins).perform(playerA, [playerB]));
    gameEventManager.addEvent(new GameEvent_GoToNextStep());
    (new PlayerActions.DeclareBlocker(bears).perform(playerB, [goblins]));
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));

    expect(playerA.graveyard.objects).toContainEqual(expect.objectContaining({ card: goblins.card }));
    expect(bears.zone).toBe(playerB.battlefield);
});

test("defender prevents attacking and allows blocking", () => {
    const defender = addTestCard({
        ...cardData[GRIZZLY_BEARS],
        abilities: [{ keyword: Keyword.Defender, parts: {} }],
    }, playerA, playerA.battlefield);
    const attacker = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);

    game.startGame({allowAutoSkip: false});
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    expect(playerActionManager.getCardActions(defender, playerA)).toHaveLength(0);
    new PlayerActions.DeclareAttacker(defender).perform(playerA);
    expect(CombatManager.attackingCreatures.has(defender)).toBe(false);

    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerActions.DeclareAttacker(attacker).perform(playerB);
    gameEventManager.addEvent(new GameEvent_GoToNextStep());

    const [block] = playerActionManager.getCardActions(defender, playerA);
    expect(block).toBeInstanceOf(PlayerActions.DeclareBlocker);
    block.perform(playerA, [attacker]);
    expect(CombatManager.blockingCreatures.get(defender)).toEqual(new Set([attacker]));
});

test("defender only intercepts attacker checks on the battlefield", () => {
    const defender = addTestCard({
        ...cardData[GRIZZLY_BEARS],
        abilities: [{ keyword: Keyword.Defender, parts: {} }],
    }, playerA, playerA.battlefield);
    const declaration = new GameEvent_DeclareAttacker(defender);

    expect(gameEventManager.checkEvent(declaration)).toBe(false);

    gameEventManager.addEvent(new GameEvent_ChangeCardZone(defender, playerA.graveyard));
    expect(gameEventManager.checkEvent(declaration)).toBe(true);
});

test("flyer can't be blocked by non flyer", () => {
    const elemental = addTestCard(cardData[AIR_ELEMENTAL], playerA, playerA.battlefield);
    const bears = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);

    game.startGame({allowAutoSkip: false});
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    (new PlayerActions.DeclareAttacker(elemental).perform(playerA, [playerB]));
    gameEventManager.addEvent(new GameEvent_GoToNextStep());

    expect(playerActionManager.getCardActions(bears, playerB, false).length).toBe(0);
});

test("a blocker restriction accepts any configured type, subtype, or colour on the blocker", () => {
    const bears = cardData[GRIZZLY_BEARS];
    const attacker = addTestCard({
        ...bears,
        abilities: [{ parts: {
            AbilityPart_CanOnlyBeBlockedBy: { continuous: true, blocker: {
                anyOf: [{ cardType: CardType.Artifact }, { cardSubtype: "Bear" }, { colour: "B" }],
            } },
        } }],
    }, playerA, playerA.battlefield);
    const otherAttacker = addTestCard(bears, playerA, playerA.battlefield);
    const blocker = addTestCard({ ...bears, subtypes: [] }, playerB, playerB.battlefield);
    const block = new GameEvent_DeclareBlocker(blocker, attacker);

    expect(gameEventManager.checkEvent(block)).toBe(false);
    expect(gameEventManager.checkEvent(new GameEvent_DeclareBlocker(blocker, otherAttacker))).toBe(true);
    blocker.types = [CardType.Artifact, CardType.Creature];
    expect(gameEventManager.checkEvent(block)).toBe(true);
    blocker.types = [CardType.Creature];
    blocker.subtypes = bears.subtypes;
    expect(gameEventManager.checkEvent(block)).toBe(true);
    blocker.subtypes = [];
    blocker.colours = new Set(["B", "G"]);
    expect(gameEventManager.checkEvent(block)).toBe(true);
    blocker.colours = new Set(["G"]);
    expect(gameEventManager.checkEvent(block)).toBe(false);
});

test("islandwalk prevents blocks while the defender controls a land with the Island subtype", () => {
    const island = cardData.find(card => card.name === BasicLandType.Island);
    const islandwalker = { ...cardData[GRIZZLY_BEARS], abilities: [{ parts: { AbilityPart_Landwalk: { landType: BasicLandType.Island } } }] };
    const attacker = addTestCard(islandwalker, playerA, playerA.battlefield);
    const blocker = addTestCard(islandwalker, playerB, playerB.battlefield);
    addTestCard(island, playerA, playerA.battlefield);
    addTestCard(island, playerB, playerB.hand);
    const land = addTestCard(cardData[MOUNTAIN], playerB, playerB.battlefield);

    game.startGame({ allowAutoSkip: false });
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerActions.DeclareAttacker(attacker).perform(playerA, [playerB]);
    gameEventManager.addEvent(new GameEvent_GoToNextStep());

    expect(CombatManager.canBlockAttacker(blocker, attacker)).toBe(true);
    land.subtypes = [BasicLandType.Mountain, BasicLandType.Island];
    expect(CombatManager.canBlockAttacker(blocker, attacker)).toBe(false);
    moveTestCard(land, playerB.graveyard);
    expect(CombatManager.canBlockAttacker(blocker, attacker)).toBe(true);
});

test("non flyer can be blocked by flyer", () => {
    const bears = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const elemental = addTestCard(cardData[AIR_ELEMENTAL], playerB, playerB.battlefield);

    game.startGame({allowAutoSkip: false});
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    (new PlayerActions.DeclareAttacker(bears).perform(playerA, [playerB]));
    gameEventManager.addEvent(new GameEvent_GoToNextStep());

    expect(playerActionManager.getCardActions(elemental, playerB, false).length).toBe(1);
});

test("flyer can be blocked by flyer", () => {
    const elementalA = addTestCard(cardData[AIR_ELEMENTAL], playerA, playerA.battlefield);
    const elementalB = addTestCard(cardData[AIR_ELEMENTAL], playerB, playerB.battlefield);

    game.startGame({allowAutoSkip: false});
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    (new PlayerActions.DeclareAttacker(elementalA).perform(playerA, [playerB]));
    gameEventManager.addEvent(new GameEvent_GoToNextStep());

    expect(playerActionManager.getCardActions(elementalB, playerB, false).length).toBe(1);
});

test("an attacker with vigilance stays untapped and deals combat damage alongside an ordinary attacker", () => {
    const angel = addTestCard(cardData.find(card => card.name === "Serra Angel"), playerA, playerA.battlefield);
    const bears = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const groundBlocker = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);
    game.startGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const attacker of [angel, bears])
        new PlayerActions.DeclareAttacker(attacker).perform(playerA, [playerB]);

    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareBlockers));
    expect(angel.tapped).toBe(false);
    expect(bears.tapped).toBe(true);
    expect(CombatManager.canBlockAttacker(groundBlocker, angel)).toBe(false);
    expect(CombatManager.canBlockAttacker(groundBlocker, bears)).toBe(true);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.CombatDamage));
    expect(playerB.life).toBe(14);
});

test("the vigilance part applies only to attack taps and ends when its grant is revoked", () => {
    const bears = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const { revoke } = bears.grantAbility({ parts: { AbilityPart_Vigilance: {} } }, bears);
    expect(gameEventManager.checkEvent(new GameEvent_TapAttacker(bears))).toBe(false);
    expect(gameEventManager.performImmediate(new GameEvent_TapCard(bears))).toBe(true);
    expect(bears.tapped).toBe(true);
    revoke();
    expect(gameEventManager.checkEvent(new GameEvent_TapAttacker(bears))).toBe(true);
});

test("can withdraw an attacker before confirming and only taps confirmed attackers", () => {
    const withdrawn = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const attacking = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);

    game.startGame({allowAutoSkip: false});
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    const edit = new PlayerActions.DeclareAttacker(withdrawn);
    const keep = new PlayerActions.DeclareAttacker(attacking);
    edit.perform(playerA);
    keep.perform(playerA);

    expect(edit.withdraw(playerB)).toBe(false);
    expect(edit.withdraw(playerA)).toBe(true);
    expect([...CombatManager.attackingCreatures.keys()]).toEqual([attacking]);
    expect(attacking.tapped).toBe(false);

    gameEventManager.addEvent(new GameEvent_GoToNextStep());
    expect(withdrawn.tapped).toBe(false);
    expect(attacking.tapped).toBe(true);
    expect(keep.withdraw(playerA)).toBe(false);
});

test("can reassign and withdraw a block while keeping the previous assignment after an illegal edit", () => {
    const first = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const second = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const flying = addTestCard(cardData[AIR_ELEMENTAL], playerA, playerA.battlefield);
    const blocker = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);
    const attackers = [first, second, flying];

    game.startGame({allowAutoSkip: false});
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const attacker of attackers)
        new PlayerActions.DeclareAttacker(attacker).perform(playerA);
    gameEventManager.addEvent(new GameEvent_GoToNextStep());

    const edit = new PlayerActions.DeclareBlocker(blocker);
    edit.perform(playerB, [first]);
    edit.perform(playerB, [flying]);
    expect(CombatManager.blockingCreatures.get(blocker)).toEqual(new Set([first]));

    edit.perform(playerB, [second]);
    expect([...CombatManager.blockingCreatures]).toEqual([[blocker, new Set([second])]]);
    expect(edit.withdraw(playerA)).toBe(false);
    expect(edit.withdraw(playerB)).toBe(true);
    expect(CombatManager.blockingCreatures.has(blocker)).toBe(false);

    edit.perform(playerB, [second]);
    gameEventManager.addEvent(new GameEvent_ChangeCardZone(second, playerA.graveyard));
    expect(CombatManager.attackingCreatures.has(second)).toBe(false);
    expect(CombatManager.blockingCreatures.has(blocker)).toBe(false);
    edit.perform(playerB, [second]);
    expect(CombatManager.blockingCreatures.has(blocker)).toBe(false);
});

test("additional block permissions stack on their recipient and expire independently", () => {
    const blocker = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);
    const other = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);
    const grant = (count: number | AdditionalBlockCount) =>
        blocker.grantAbility({ parts: { AbilityPart_BlockAdditionalCreatures: { count } } }, other);

    const first = grant(1);
    const second = grant(2);
    expect(CombatManager.blockLimit(blocker)).toBe(4);
    expect(CombatManager.blockLimit(other)).toBe(1);
    const unlimited = grant(AdditionalBlockCount.Any);
    first.revoke();
    expect(CombatManager.blockLimit(blocker)).toBe(Infinity);
    unlimited.revoke();
    expect(CombatManager.blockLimit(blocker)).toBe(3);
    second.revoke();
    expect(CombatManager.blockLimit(blocker)).toBe(1);
});

test("permission to block multiple attackers leaves the choice of blocks to the defender", () => {
    const first = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const second = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const blocker = addTestCard({
        ...cardData[GRIZZLY_BEARS],
        abilities: [{ parts: { AbilityPart_BlockAdditionalCreatures: { count: AdditionalBlockCount.Any } } }],
    }, playerB, playerB.battlefield);

    game.startGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const attacker of [first, second])
        new PlayerActions.DeclareAttacker(attacker).perform(playerA);
    gameEventManager.addEvent(new GameEvent_GoToNextStep());

    expect(CombatManager.canConfirmBlocks()).toBe(true);
    const block = new PlayerActions.DeclareBlocker(blocker);
    block.perform(playerB, [first]);
    expect(CombatManager.canConfirmBlocks()).toBe(true);
    block.perform(playerB, [second]);
    expect(CombatManager.blockingCreatures.get(blocker)).toEqual(new Set([first, second]));

    gameEventManager.addEvent(new GameEvent_ChangeCardZone(first, playerA.graveyard));
    expect(CombatManager.blockingCreatures.get(blocker)).toEqual(new Set([second]));
    expect(CombatManager.canConfirmBlocks()).toBe(true);
});

function addBandingCreature(player: Player) {
    return addTestCard({
        ...cardData[GRIZZLY_BEARS],
        abilities: [{ keyword: Keyword.Banding, parts: {} }],
    }, player, player.battlefield);
}

test("validates and edits multiple bands during attacker declaration", () => {
    const bander = addBandingCreature(playerA);
    const secondBander = addBandingCreature(playerA);
    const first = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const second = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const otherDefender = game.addPlayer(BASIC_DECK);

    game.startGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    expect(CombatManager.setAttackingBands(playerA, [[bander, first]])).toBe(false);
    for (const attacker of [bander, secondBander, first, second])
        new PlayerActions.DeclareAttacker(attacker).perform(playerA, [playerB]);

    expect(CombatManager.setAttackingBands(playerA, [[first, second]])).toBe(false);
    expect(CombatManager.setAttackingBands(playerA, [[bander, first, second]])).toBe(false);
    expect(CombatManager.setAttackingBands(playerA, [[bander, first], [bander, second]])).toBe(false);
    expect(CombatManager.setAttackingBands(playerB, [[bander, first]])).toBe(false);
    CombatManager.attackingCreatures.set(second, otherDefender);
    expect(CombatManager.setAttackingBands(playerA, [[secondBander, second]])).toBe(false);
    CombatManager.attackingCreatures.set(second, playerB);

    expect(CombatManager.setAttackingBands(playerA, [[bander, secondBander, first]])).toBe(true);
    expect(CombatManager.setAttackingBands(playerA, [[bander, first], [secondBander, second]])).toBe(true);
    expect(new PlayerActions.DeclareAttacker(bander).withdraw(playerA)).toBe(true);
    expect(CombatManager.attackingBands).toEqual([new Set([secondBander, second])]);
    expect(CombatManager.setAttackingBands(playerA, [[secondBander, first]])).toBe(true);
    gameEventManager.addEvent(new GameEvent_GoToNextStep());
    expect(CombatManager.setAttackingBands(playerA, [])).toBe(false);
    expect(CombatManager.attackingBands).toEqual([new Set([secondBander, first])]);
});

test("a legal ground block also blocks a flyer in the band, even if the declared target leaves", () => {
    const bander = addBandingCreature(playerA);
    const flyer = addTestCard(cardData[AIR_ELEMENTAL], playerA, playerA.battlefield);
    const blocker = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);

    game.startGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const attacker of [bander, flyer])
        new PlayerActions.DeclareAttacker(attacker).perform(playerA);
    expect(CombatManager.setAttackingBands(playerA, [[bander, flyer]])).toBe(true);
    gameEventManager.addEvent(new GameEvent_GoToNextStep());

    const block = new PlayerActions.DeclareBlocker(blocker);
    block.perform(playerB, [flyer]);
    expect(CombatManager.blockingCreatures.has(blocker)).toBe(false);
    block.perform(playerB, [bander]);
    expect([...CombatManager.blockRelationships()]).toEqual([[blocker, bander], [blocker, flyer]]);
    const blockedBy = () => gameEventManager.records.thisTurn(GameRecordType.BecomesBlockedBy)
        .map(event => [event.blocker, event.attacker]);
    expect(blockedBy()).toEqual([]);
    CombatManager.confirmBlocks();
    expect(blockedBy()).toEqual([[blocker, bander], [blocker, flyer]]);
    gameEventManager.performImmediate(new GameEvent_BecomeBlocked(flyer, blocker));
    expect(blockedBy()).toHaveLength(2);
    gameEventManager.addEvent(new GameEvent_ChangeCardZone(bander, playerA.graveyard));
    expect(CombatManager.attackingBands).toEqual([new Set([flyer])]);
    expect([...CombatManager.blockRelationships()]).toEqual([[blocker, flyer]]);

    gameEventManager.addEvent(new GameEvent_GoToNextStep());
    expect(flyer.damageTaken).toBe(2);
    expect(blocker.retired).toBe(true);
    expect([...CombatManager.blockRelationships()]).toEqual([]);
    expect(CombatManager.isBlocked(flyer)).toBe(true);
    expect(blockedBy()).toEqual([[blocker, bander], [blocker, flyer]]);
});

test("a declared band persists after losing banding and an effect can block the whole band", () => {
    const bander = addBandingCreature(playerA);
    const attacker = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const blocker = addTestCard(cardData[AIR_ELEMENTAL], playerB, playerB.battlefield);

    game.startGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const member of [bander, attacker])
        new PlayerActions.DeclareAttacker(member).perform(playerA);
    expect(CombatManager.setAttackingBands(playerA, [[bander, attacker]])).toBe(true);

    const abilities = bander.abilities;
    bander.abilities = [];
    expect(game.nextStep(false)).toBe(false);
    bander.abilities = abilities;
    gameEventManager.addEvent(new GameEvent_GoToNextStep());
    bander.abilities = [];
    abilities.forEach(ability => ability.cleanup());

    gameEventManager.performImmediate(new GameEvent_BecomeBlocked(attacker));
    expect(CombatManager.isBlocked(bander)).toBe(true);
    expect(CombatManager.isBlocked(attacker)).toBe(true);
    expect([...CombatManager.blockRelationships()]).toEqual([]);

    new PlayerActions.DeclareBlocker(blocker).perform(playerB, [attacker]);
    gameEventManager.addEvent(new GameEvent_GoToNextStep());
    expect(game.pendingCombatDamageChoice).toMatchObject({ player: playerB, source: blocker, recipients: [bander, attacker] });
    game.pendingCombatDamageChoice.submit(playerB, [0, 4]);
    expect(bander.zone).toBe(playerA.battlefield);
    expect(attacker.retired).toBe(true);
    expect(blocker.retired).toBe(true);
});

test("an attacking creature with banding lets the attacker assign the blocker's damage", () => {
    const bander = addBandingCreature(playerA);
    const partner = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const blocker = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);

    game.startGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const attacker of [bander, partner])
        new PlayerActions.DeclareAttacker(attacker).perform(playerA);
    expect(CombatManager.setAttackingBands(playerA, [[bander, partner]])).toBe(true);
    gameEventManager.addEvent(new GameEvent_GoToNextStep());
    new PlayerActions.DeclareBlocker(blocker).perform(playerB, [partner]);
    gameEventManager.addEvent(new GameEvent_GoToNextStep());

    const choice = game.pendingCombatDamageChoice;
    expect(choice).toMatchObject({ player: playerA, source: blocker, recipients: [bander, partner], total: 2 });
    choice.submit(playerA, [2, 0]);
    expect(bander.retired).toBe(true);
    expect(partner.damageTaken).toBe(0);
    expect(blocker.damageTaken).toBe(4);
});

test("a blocking creature with banding lets the defender assign the attacker's damage", () => {
    const attacker = addTestCard({ ...cardData[GRIZZLY_BEARS], power: 4, toughness: 4 }, playerA, playerA.battlefield);
    const bander = addBandingCreature(playerB);
    const partner = addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield);

    game.startGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    new PlayerActions.DeclareAttacker(attacker).perform(playerA);
    gameEventManager.addEvent(new GameEvent_GoToNextStep());
    for (const blocker of [bander, partner])
        new PlayerActions.DeclareBlocker(blocker).perform(playerB, [attacker]);
    gameEventManager.addEvent(new GameEvent_GoToNextStep());

    const choice = game.pendingCombatDamageChoice;
    expect(choice).toMatchObject({ player: playerB, source: attacker, recipients: [bander, partner], total: 4 });
    choice.submit(playerB, [4, 0]);
    expect(bander.retired).toBe(true);
    expect(partner.damageTaken).toBe(0);
    expect(attacker.damageTaken).toBe(4);
});

test("collects and validates normal damage splits before dealing all assigned damage together", () => {
    const first = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const second = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const blockers = Array.from({ length: 4 }, () => addTestCard(cardData[GRIZZLY_BEARS], playerB, playerB.battlefield));
    blockers[0].damageTaken = 1;

    game.startGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const attacker of [first, second])
        new PlayerActions.DeclareAttacker(attacker).perform(playerA);
    gameEventManager.addEvent(new GameEvent_GoToNextStep());

    blockers.forEach((blocker, index) => new PlayerActions.DeclareBlocker(blocker).perform(playerB, [index < 2 ? first : second]));
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.EndOfCombat));
    const choice = game.pendingCombatDamageChoice;
    expect(choice).toMatchObject({ player: playerA, source: first, recipients: blockers.slice(0, 2), total: 2 });
    expect(game.currentStepIndex).toBe(StepIndex.CombatDamage);
    expect(game.nextStep(false)).toBe(false);
    expect(playerActionManager.getAvailableActions(playerA).size).toBe(0);
    choice.submit(playerB, [1, 1]);
    for (const amounts of [[2], [1, 0], [2, 1], [-1, 3], [0.5, 1.5], [NaN, 2]])
        choice.submit(playerA, amounts);
    expect(game.pendingCombatDamageChoice).toBe(choice);

    choice.submit(playerA, [1, 1]);
    const next = game.pendingCombatDamageChoice;
    expect(next).toMatchObject({ player: playerA, source: second, recipients: blockers.slice(2), total: 2 });
    expect(blockers.map(blocker => blocker.damageTaken)).toEqual([1, 0, 0, 0]);
    expect(first.damageTaken).toBe(0);
    choice.submit(playerA, [0, 2]);
    expect(game.pendingCombatDamageChoice).toBe(next);

    next.submit(playerA, [0, 2]);
    expect(game.hasPendingResolutionChoice).toBe(false);
    expect(game.pendingCombatDamageChoice).toBeNull();
    expect(game.currentStepIndex).toBe(StepIndex.EndOfCombat);
    expect(blockers.map(blocker => blocker.damageTaken)).toEqual([2, 1, 0, 2]);
    expect([first, second].map(attacker => attacker.damageTaken)).toEqual([4, 4]);
    expect(playerA.graveyard.objects.map(object => object.card)).toEqual(expect.arrayContaining([first.card, second.card]));
    expect(playerB.graveyard.objects.map(object => object.card)).toEqual(expect.arrayContaining([blockers[0].card, blockers[3].card]));
});

test("gaining or losing haste immediately changes attack and tap-cost eligibility", () => {
    game.startGame();
    const sorcerer = addTestCard(cardData.find(card => card.name === "Prodigal Sorcerer"), playerA, playerA.battlefield);
    const other = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    const tapAbility = sorcerer.abilities.find(ability => ability.activatable);
    expect([CombatManager.canAttack(sorcerer), tapAbility.canActivate()]).toEqual([false, false]);
    const { revoke } = sorcerer.grantAbility({ keyword: Keyword.Haste, parts: {} }, sorcerer);
    expect(sorcerer.controlledSinceTurnStart).toBe(false);
    expect([CombatManager.canAttack(other), other.canPayTapCost]).toEqual([false, false]);
    expect([CombatManager.canAttack(sorcerer), tapAbility.canActivate()]).toEqual([true, true]);
    expect(tapAbility.payActivationCost()).toBe(true);
    expect(sorcerer.tapped).toBe(true);
    expect([CombatManager.canAttack(sorcerer), tapAbility.canActivate()]).toEqual([false, false]);
    sorcerer.tapped = false;
    revoke();
    expect([CombatManager.canAttack(sorcerer), tapAbility.canActivate()]).toEqual([false, false]);
});

test("attacking and tap costs require continuous control since the turn began", () => {
    const bears = cardData[GRIZZLY_BEARS];
    const established = addTestCard(bears, playerA, playerA.battlefield);
    game.startGame();
    const fresh = addTestCard(bears, playerA, playerA.battlefield);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    expect(CombatManager.canAttack(fresh)).toBe(false);
    expect(fresh.canPayTapCost).toBe(false);
    expect(CombatManager.canAttack(established)).toBe(true);
    expect(established.canPayTapCost).toBe(true);

    established.controller = playerB;
    established.controller = playerA;
    expect(CombatManager.canAttack(established)).toBe(false);
    expect(established.canPayTapCost).toBe(false);
});

test("confirmation enforces legal required attacks and records only confirmed attackers, including vigilant creatures", () => {
    const required = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const vigilant = addTestCard(cardData.find(card => card.name === "Serra Angel"), playerA, playerA.battlefield);
    const optional = addTestCard(cardData[GRIZZLY_BEARS], playerA, playerA.battlefield);
    const wall = addTestCard(cardData.find(card => card.name === "Wall of Swords"), playerA, playerA.battlefield);
    game.startGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    const requiredCreatures = [required, vigilant, wall];
    const stop = gameEventManager.effects.startContinuous(vigilant.abilities[0], {
        kind: ContinuousEffectKind.EventCheck,
        check: ({ events }) => {
            for (const event of events) {
                if (event instanceof GameEvent_CheckRequiredAttack && requiredCreatures.includes(event.attacker))
                    event.required = true;
            }
        },
    });
    const attacks: Permanent[][] = [];
    gameEventManager.records.onBatch(events => {
        const declared = events.filter(event => event.type === GameRecordType.Attacks);
        if (declared.length) {
            expect(declared.every(event => event.defender === playerB && event.attacker.attackedThisTurn)).toBe(true);
            attacks.push(declared.map(event => event.attacker));
        }
    });
    const select = new PlayerActions.DeclareAttacker(optional);
    select.perform(playerA);
    select.withdraw(playerA);
    new PlayerActions.DeclareAttacker(required).perform(playerA);
    gameEventManager.addEvent(new GameEvent_Advance(playerA));
    expect(game.declarationPlayer).toBe(playerA);
    expect(attacks).toEqual([]);
    expect(required.attackedThisTurn).toBe(false);
    new PlayerActions.DeclareAttacker(vigilant).perform(playerA);
    gameEventManager.addEvent(new GameEvent_Advance(playerA));
    expect(game.declarationPlayer).toBeNull();
    expect(attacks).toEqual([[required, vigilant]]);
    expect(vigilant.tapped).toBe(false);
    expect(optional.attackedThisTurn).toBe(false);
    CombatManager.removeFromCombat(required);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.SecondMain));
    expect(required.attackedThisTurn && vigilant.attackedThisTurn).toBe(true);
    stop();
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    expect(required.attackedThisTurn || vigilant.attackedThisTurn).toBe(false);
});

test("additional blocking capacity maximizes requirements and permits equally good assignments", () => {
    const attacks = [2, 1, 1, 0].map(requirements => addTestCard({
        ...cardData[GRIZZLY_BEARS],
        abilities: Array.from({ length: requirements }, () => ({
            parts: { AbilityPart_RequireBlock: { continuous: true, attacker: "THIS" } },
        })),
    }, playerA, playerA.battlefield));
    const blocker = addTestCard({
        ...cardData[GRIZZLY_BEARS], abilities: [{ parts: { AbilityPart_BlockAdditionalCreatures: { count: 1 } } }],
    }, playerB, playerB.battlefield);
    game.startGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareAttackers));
    for (const attacker of attacks)
        new PlayerActions.DeclareAttacker(attacker).perform(playerA, [playerB]);
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.DeclareBlockers));

    const block = new PlayerActions.DeclareBlocker(blocker);
    for (const [first, second, legal] of [[1, 2, false], [0, 3, false], [0, 1, true], [0, 2, true]] as const) {
        block.withdraw(playerB);
        block.perform(playerB, [attacks[first]]);
        block.perform(playerB, [attacks[second]]);
        expect(CombatManager.canConfirmBlocks()).toBe(legal);
    }
});
