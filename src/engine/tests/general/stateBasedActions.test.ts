import { TargetTypeKeys } from "@engine/actions/PlayerActionManager";
import { ZoneKind } from "@engine/Zone";
import { GameRecordType,type ZoneChanged } from "@engine/events/GameRecord";
import { GameEvent_ChangeCardZone,GameEvent_DestroyPermanent,GameEvent_DrawCard,GameEvent_GainLife,GameEvent_GoToStep,GameEvent_LoseGame,GameEvent_StepStart,GameLossReason } from "@engine/events";
import gameEventManager,{ type EventCheck,GameEvent_Log,GameEventType } from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { type CardObject,Spell,StackAbility } from "@engine/GameObject";
import { StepIndex } from "@engine/Step";
import { addTestCard,ANCESTRAL_RECALL,FOREST,GRIZZLY_BEARS,passPriorityRound,startTestGame } from "@engine/tests/testData";
import { CardType } from "~/defs";
import { cardData } from "~/index";

beforeEach(() => Game.init());

test("drawing the last card and skipping a draw are safe, and a prevented empty-library loss is checked only once", () => {
    const player = game.addPlayer([]);
    addTestCard(cardData[FOREST], player, player.library);
    const draw = () => gameEventManager.addEvent(new GameEvent_DrawCard(player));
    draw();
    expect(player.library.objects).toHaveLength(0);
    expect(game.isOver).toBe(false);
    const skip = (check: EventCheck) => check.removeWhere(event => event instanceof GameEvent_DrawCard);
    gameEventManager.onCheck(skip);
    try {
        draw();
    } finally {
        gameEventManager.offCheck(skip);
    }
    expect(game.isOver).toBe(false);
    const preventLoss = (check: EventCheck) => check.removeWhere(event => event instanceof GameEvent_LoseGame);
    gameEventManager.onCheck(preventLoss);
    try {
        draw();
    } finally {
        gameEventManager.offCheck(preventLoss);
    }
    game.checkState();
    expect(game.isOver).toBe(false);
    draw();
    expect(player.lossReason).toBe(GameLossReason.EmptyLibrary);
});

test("zero toughness and lethal damage are processed together outside combat", () => {
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const zero = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const lethal = addTestCard(cardData[GRIZZLY_BEARS], opponent, opponent.battlefield);
    const onMove = vi.fn(() => {
        expect(player.graveyard.objects.map(object => object.card)).toEqual([zero.card]);
        expect(opponent.graveyard.objects.map(object => object.card)).toEqual([lethal.card]);
    });
    const onDestroy = vi.fn();
    const stopObservingMoves = gameEventManager.records.on(GameRecordType.ZoneChanged, onMove);
    gameEventManager.onPerformed(GameEventType.DestroyPermanent, onDestroy);
    try {
        const changeState = new GameEvent_Log(GameEventType.Log, "Change toughness and mark damage");
        changeState.then(() => {
            zero.toughness = 0;
            lethal.damageTaken = lethal.toughness;
        });
        gameEventManager.addEvent(changeState);
        expect(onMove).toHaveBeenCalledTimes(2);
        expect(onDestroy).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ permanent: lethal }));
    } finally {
        stopObservingMoves();
        gameEventManager.offPerformed(GameEventType.DestroyPermanent, onDestroy);
    }
});

test("a prevented destruction leaves a lethal creature in play without repeating the batch", () => {
    const player = game.addPlayer([]);
    const creature = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const prevented = vi.fn();
    const preventDestruction = (check: EventCheck) => {
        if (check.removeWhere(event => event instanceof GameEvent_DestroyPermanent && event.permanent === creature))
            prevented();
    };
    gameEventManager.onCheck(preventDestruction);
    try {
        creature.damageTaken = creature.toughness;
        game.checkState();
        expect(prevented).toHaveBeenCalledTimes(1);
        expect(creature.zone).toBe(player.battlefield);
    } finally {
        gameEventManager.offCheck(preventDestruction);
    }
});

test("a temporary zero toughness during spell resolution does not remove a creature", () => {
    const player = game.addPlayer([FOREST, FOREST, FOREST]);
    const creature = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const recall = addTestCard(cardData[ANCESTRAL_RECALL], player, player.hand);
    expect(game.stack.spellCast(player, recall, [player])).toBe(true);
    expect(game.stack.objects[0]).toBeInstanceOf(Spell);

    const afterDraw = () => {
        creature.toughness = 0;
        const restore = new GameEvent_Log(GameEventType.Log, "Restore toughness before resolution finishes");
        restore.then(() => { creature.toughness = creature.def.toughness; });
        gameEventManager.addEvent(restore);
    };
    gameEventManager.onPerformed(GameEventType.DrawCard, afterDraw);
    try {
        game.stack.resolveAll();
        expect(creature.zone).toBe(player.battlefield);
        expect(creature.toughness).toBe(creature.def.toughness);
        expect(player.hand.objects).toHaveLength(3);
    } finally {
        gameEventManager.offPerformed(GameEventType.DrawCard, afterDraw);
    }
});

test("a host and its Aura are dealt with before a waiting trigger is put on the stack", () => {
    const player = game.addPlayer([FOREST]);
    const host = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const aura = addTestCard(cardData.find(def => def.name === "Animate Wall"), player, player.hand);
    // Use the actual Aura with a Wall as its host.
    host.subtypes = ["Wall"];
    expect(game.stack.spellCast(player, aura, [host])).toBe(true);
    game.stack.resolveAll();
    const attached = player.battlefield.objects.find(permanent => permanent.card === aura.card);
    expect(attached.attachedTo).toBe(host);

    addTestCard({
        ...cardData[FOREST],
        types: [CardType.Enchantment],
        abilities: [{ parts: {
            AbilityPart_Trigger_Enters: { type: CardType.Creature, outSignal: "DRAW" },
            AbilityPart_Effect_DrawCards: { inSignal: "DRAW", playersFrom: "CONTROLLER", count: 1 },
        } }],
    }, player, player.battlefield);
    const incoming = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
    const enter = new GameEvent_ChangeCardZone(incoming, player.battlefield);
    const observeZoneChange = (event: ZoneChanged) => {
        if (event.newZone === player.graveyard) {
            expect(game.stack.objects).toHaveLength(0);
            removed.push(event.oldObject);
        }
    };
    const removed: CardObject[] = [];
    enter.then(() => {
        host.damageTaken = host.toughness;
        gameEventManager.onIdle(() => {
            expect(removed).toEqual([host, attached]);
            expect(game.stack.objects[0]).toBeInstanceOf(StackAbility);
        });
    });
    const stopObservingMoves = gameEventManager.records.on(GameRecordType.ZoneChanged, observeZoneChange);
    try {
        gameEventManager.addEvent(enter);
        expect(removed).toEqual([host, attached]);
        game.stack.resolveAll();
        expect(player.hand.objects).toHaveLength(1);
    } finally {
        stopObservingMoves();
    }
});

test("cleanup checks state-based actions after removing marked damage", () => {
    const player = game.addPlayer([]);
    const doomed = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const survivor = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    startTestGame();
    gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.End));
    expect(game.currentStepIndex).toBe(StepIndex.End);

    const lowerToughnessDuringCleanup = (event: GameEvent_StepStart) => {
        if (event.stepIndex === StepIndex.Cleanup)
            doomed.toughness = 0;
    };
    gameEventManager.onPerformed(GameEventType.StepStart, lowerToughnessDuringCleanup);
    try {
        survivor.damageTaken = 1;
        gameEventManager.addEvent(new GameEvent_GoToStep(StepIndex.Cleanup));
        expect(game.currentStepIndex).toBe(StepIndex.Cleanup);
        expect(player.battlefield.objects).toEqual([survivor]);
        expect(survivor.damageTaken).toBe(0);
        expect(game.priorityPlayer).toBe(player);
        passPriorityRound();
        expect(game.currentStepIndex).toBe(StepIndex.Cleanup);
        expect(game.priorityPlayer).toBeNull();
    } finally {
        gameEventManager.offPerformed(GameEventType.StepStart, lowerToughnessDuringCleanup);
    }
});

test("targeted triggers choose after state-based actions and before priority, independently of casting", () => {
    const player = game.addPlayer([]);
    const def = { ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {
        AbilityPart_Trigger_StepStart: { step: "Upkeep" },
        AbilityPart_Target: { targets: [{ saveAs: "TARGET", zone: ZoneKind.Battlefield, predicate: { cardType: CardType.Land } }] },
        AbilityPart_Effect_GainLife: { target: "TARGET.controller", amount: 1 },
    } }] };
    const card = addTestCard(def, player, player.hand);
    expect(game.stack.spellCast(player, card)).toBe(true);
    game.stack.resolveAll();
    gameEventManager.addEvent(new GameEvent_StepStart(player, StepIndex.Upkeep));
    expect(game.hasPendingPlayerInput).toBe(false);
    expect(game.stack.objects).toHaveLength(0);

    const land = addTestCard(cardData[FOREST], player, player.battlefield);
    const dying = addTestCard({ ...def, types: [CardType.Land, CardType.Creature], abilities: [] }, player, player.battlefield);
    dying.damageTaken = dying.toughness;
    gameEventManager.addEvent(new GameEvent_StepStart(player, StepIndex.Upkeep));
    expect(game.pendingTargeter.validateTargets([land])).toBe(true);
    expect(game.pendingTargeter.validateTargets([dying])).toBe(false);
    expect(game.priorityPlayer).toBeNull();
    game.pendingTargeter.onTargeted([land], player);
    const life = player.life;
    game.stack.resolveAll();
    expect(player.life).toBe(life + 1);
});

test("a targeted death trigger keeps its controller and can target a player after losing its source", () => {
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const source = addTestCard({ ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {
        AbilityPart_Trigger_Dies: {},
        AbilityPart_Target: { targets: [{ saveAs: "TARGET", validTargets: [TargetTypeKeys.Player] }] },
        AbilityPart_Effect_GainLife: { target: "TARGET", amount: 1 },
    } }] }, player, player.battlefield);
    gameEventManager.addEvent(new GameEvent_DestroyPermanent(source));
    expect(source.retired).toBe(true);
    const choice = game.pendingTargeter;
    expect(choice.player).toBe(player);
    expect(choice.onCancelled).toBeUndefined();
    choice.onTargeted([opponent], opponent);
    expect(game.pendingTargeter).toBe(choice);
    expect(game.stack.objects).toHaveLength(0);
    choice.onTargeted([opponent], player);
    expect(game.pendingTargeter).toBeNull();
    const life = opponent.life;
    game.stack.resolveAll();
    expect(opponent.life).toBe(life + 1);
});

test("life gain records the actual gain and state-based actions see the final life total", () => {
    const player = game.addPlayer([]);
    const gained = vi.fn();
    gameEventManager.records.on(GameRecordType.LifeGained, gained);
    const recover = new GameEvent_Log(GameEventType.Log, "Lose and regain life during resolution");
    recover.then(() => {
        player.life = -1;
        gameEventManager.addEvents([new GameEvent_GainLife(player, 0), new GameEvent_GainLife(player, 2)]);
    });
    gameEventManager.addEvent(recover);
    expect(gained).toHaveBeenCalledExactlyOnceWith({ type: GameRecordType.LifeGained, player, amount: 2 });
    expect(player.life).toBe(1);
    expect(game.isOver).toBe(false);
});

test("all players at zero or less lose simultaneously before anyone receives priority", () => {
    const first = game.addPlayer([]);
    const second = game.addPlayer([]);
    const batches: number[][] = [];
    gameEventManager.records.onBatch(events => {
        const losses = events.filter(event => event.type === GameRecordType.PlayerLost);
        if (losses.length) batches.push(losses.map(loss => loss.player.id));
    });
    first.life = 0;
    second.life = -1;
    game.checkState();
    expect(batches).toEqual([[first.id, second.id]]);
    expect([first.lossReason, second.lossReason]).toEqual([GameLossReason.LifeTotal, GameLossReason.LifeTotal]);
    expect(game.isOver).toBe(true);
    expect(game.priorityPlayer).toBeNull();
    gameEventManager.addEvent(new GameEvent_GainLife(first, 3));
    expect(first.life).toBe(0);
    expect(game.nextStep(false)).toBe(false);
});
