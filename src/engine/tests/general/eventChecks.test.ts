import { ResolutionChoiceKind } from "@engine/events/GameEvent_ResolutionChoice";
import { GameRecordType } from "@engine/events/GameRecord";
import Card from "@engine/Card";
import { GameEvent_DrawCard,GameEvent_GainLife,GameEvent_RegeneratePermanent,GameEvent_TapCard,GameEvent_UntapCard } from "@engine/events";
import { GameEvent_DeclareAttacker } from "@engine/events/GameEvent_CardInteractionChecks";
import { Permanent } from "@engine/GameObject";
import gameEventManager,{ type CheckSource,type EventCheck,type GameEvent,GameEvent_Log,GameEventType } from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { addTestCard,GRIZZLY_BEARS } from "@engine/tests/testData";
import { Keyword } from "~/defs";
import { cardData } from "~/index";

test("becomes-tapped listeners observe only actual tap transitions", () => {
    Game.init();
    const player = game.addPlayer([]);
    const creature = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const other = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const tap = new GameEvent_TapCard(creature);
    const regenerate = new GameEvent_RegeneratePermanent(other);
    const listener = vi.fn();
    const batch = vi.fn();
    gameEventManager.records.onBatch(batch);
    gameEventManager.records.on(GameRecordType.BecomesTapped, listener);
    const firstTap = { type: GameRecordType.BecomesTapped, permanent: creature };
    const secondTap = { type: GameRecordType.BecomesTapped, permanent: other };

    gameEventManager.performSimultaneous([tap, new GameEvent_TapCard(creature), regenerate]);
    expect(listener.mock.calls).toEqual([[firstTap], [secondTap]]);
    expect(batch).toHaveBeenCalledExactlyOnceWith([firstTap, secondTap]);

    gameEventManager.addEvent(new GameEvent_RegeneratePermanent(other));
    expect(listener).toHaveBeenCalledTimes(2);
    gameEventManager.addEvent(new GameEvent_UntapCard(creature));
    const retap = new GameEvent_TapCard(creature);
    gameEventManager.addEvent(retap);
    expect(listener.mock.calls).toEqual([[firstTap], [secondTap], [firstTap]]);
});

test("a draw, its nested zone move, and a simultaneous tap reach observers together", () => {
    Game.init();
    const player = game.addPlayer([]);
    const top = addTestCard(cardData[GRIZZLY_BEARS], player, player.library);
    const permanent = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const batch = vi.fn(() => expect(permanent.tapped).toBe(true));
    gameEventManager.records.onBatch(batch);

    gameEventManager.performSimultaneous([new GameEvent_DrawCard(player), new GameEvent_TapCard(permanent)]);

    expect(batch).toHaveBeenCalledExactlyOnceWith([
        expect.objectContaining({ type: GameRecordType.ZoneChanged, oldObject: top, oldZone: player.library,
            newObject: player.hand.objects[0], newZone: player.hand }),
        { type: GameRecordType.CardDrawn, player, card: player.hand.objects[0], step: game.currentStepIndex },
        { type: GameRecordType.BecomesTapped, permanent },
    ]);
});

test("sequential taps publish separate batches and game subscriptions expire on reset", () => {
    Game.init();
    const player = game.addPlayer([]);
    const first = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const second = addTestCard(cardData[GRIZZLY_BEARS], player, player.battlefield);
    const batch = vi.fn();
    const application = vi.fn();
    gameEventManager.records.onBatch(batch);
    const stop = gameEventManager.records.on(GameRecordType.BecomesTapped, application, { acrossGames: true });
    try {
        gameEventManager.addEvents([new GameEvent_TapCard(first), new GameEvent_TapCard(second)]);
        expect(batch.mock.calls).toEqual([
            [[{ type: GameRecordType.BecomesTapped, permanent: first }]],
            [[{ type: GameRecordType.BecomesTapped, permanent: second }]],
        ]);
        Game.init();
        const nextPlayer = game.addPlayer([]);
        const third = addTestCard(cardData[GRIZZLY_BEARS], nextPlayer, nextPlayer.battlefield);
        gameEventManager.addEvent(new GameEvent_TapCard(third));
        expect(batch).toHaveBeenCalledTimes(2);
        expect(application).toHaveBeenCalledTimes(3);
    } finally {
        stop();
    }
});

test("a one-shot game listener waits for a matching event and cancels before calling back", () => {
    Game.init();
    const skipped = new GameEvent_Log(GameEventType.Log, "Skip");
    const matching = new GameEvent_Log(GameEventType.Log, "Match");
    const callback = vi.fn(() => gameEventManager.performImmediate(matching));
    gameEventManager.onGamePerformed(GameEventType.Log, callback, {
        once: true,
        matches: event => event.label === matching.label,
    });

    gameEventManager.addEvent(skipped);
    expect(callback).not.toHaveBeenCalled();
    gameEventManager.addEvent(matching);
    expect(callback).toHaveBeenCalledExactlyOnceWith(matching);
});

test("a one-shot listener captures once per batch and fires for its first successful match", () => {
    Game.init();
    const skipped = new GameEvent_Log(GameEventType.Log, "Skip");
    const matching = new GameEvent_Log(GameEventType.Log, "Match");
    const rejected = new GameEvent_Log(GameEventType.Log, "Rejected match");
    rejected.perform = () => false;
    const captureBeforeBatch = vi.fn(() => "Before the batch");
    const callback = vi.fn();
    gameEventManager.onGamePerformed(GameEventType.Log, callback, {
        once: true,
        matches: event => event !== skipped,
        captureBeforeBatch,
    });

    gameEventManager.performSimultaneous([skipped, rejected, matching, new GameEvent_Log(GameEventType.Log, "Another match")]);

    expect(captureBeforeBatch).toHaveBeenCalledTimes(1);
    expect(callback).toHaveBeenCalledExactlyOnceWith(matching, "Before the batch");
});

test("cancelled game listeners and listeners from a previous game do not observe events", () => {
    Game.init();
    const cancelled = vi.fn();
    const cancel = gameEventManager.onGamePerformed(GameEventType.Log, cancelled);
    cancel();
    cancel();
    const oldGameListener = vi.fn();
    const stopOldGameListener = gameEventManager.onGamePerformed(GameEventType.Log, oldGameListener);
    const applicationListener = vi.fn();
    gameEventManager.onPerformed(GameEventType.Log, applicationListener);
    const beforeReset = new GameEvent_Log(GameEventType.Log, "Before reset");
    const afterReset = new GameEvent_Log(GameEventType.Log, "After reset");
    try {
        gameEventManager.addEvent(beforeReset);
        Game.init();
        const newGameListener = vi.fn();
        const stopNewGameListener = gameEventManager.onGamePerformed(GameEventType.Log, newGameListener);
        stopOldGameListener();
        gameEventManager.addEvent(afterReset);
        stopNewGameListener();

        expect(cancelled).not.toHaveBeenCalled();
        expect(oldGameListener).toHaveBeenCalledExactlyOnceWith(beforeReset);
        expect(newGameListener).toHaveBeenCalledExactlyOnceWith(afterReset);
        expect(applicationListener.mock.calls).toEqual([[beforeReset], [afterReset]]);
    } finally {
        gameEventManager.offPerformed(GameEventType.Log, applicationListener);
    }
});

test("a game listener registered while observing a simultaneous batch sees only later events", () => {
    Game.init();
    const later = new GameEvent_Log(GameEventType.Log, "Later");
    const addedDuringDispatch = vi.fn();
    let cancel: () => void;
    gameEventManager.onGamePerformed(GameEventType.Log, () => {
        cancel = gameEventManager.onGamePerformed(GameEventType.Log, addedDuringDispatch);
    }, { once: true });

    gameEventManager.performSimultaneous([
        new GameEvent_Log(GameEventType.Log, "First"),
        new GameEvent_Log(GameEventType.Log, "Second"),
    ]);
    expect(addedDuringDispatch).not.toHaveBeenCalled();
    gameEventManager.addEvent(later);
    expect(addedDuringDispatch).toHaveBeenCalledExactlyOnceWith(later);
    cancel();
});

test.each(["queued", "immediate"])("event checks can replace a %s event and add another to the batch", execution => {
    const original = new GameEvent_Log(GameEventType.Log, "Original");
    const replacement = new GameEvent_Log(GameEventType.Log, "Replacement");
    const additional = new GameEvent_Log(GameEventType.Log, "Additional");
    const performed = vi.fn();
    replacement.then(() => performed(replacement));
    additional.then(() => performed(additional));
    original.then(() => performed(original));

    const change = (check: EventCheck) => {
        if (check.events.includes(original)) {
            check.replace(original, replacement);
            check.add(additional);
        }
    };
    gameEventManager.onCheck(change);
    try {
        expect(gameEventManager.checkEvent(original)).toBe(true);
        expect(performed).not.toHaveBeenCalled();
        if (execution === "queued")
            gameEventManager.addEvent(original);
        else
            expect(gameEventManager.performImmediate(original)).toBe(true);
        expect(performed.mock.calls).toEqual([[replacement], [additional]]);
    } finally {
        gameEventManager.offCheck(change);
    }
});

test("adding a separate event does not make a removed event pass its check", () => {
    const original = new GameEvent_Log(GameEventType.Log, "Original");
    const additional = new GameEvent_Log(GameEventType.Log, "Additional");
    const performOriginal = vi.spyOn(original, "perform");
    const performAdditional = vi.spyOn(additional, "perform");
    const change = (check: EventCheck) => {
        check.removeWhere(event => event === original);
        check.add(additional);
    };
    gameEventManager.onCheck(change);
    try {
        expect(gameEventManager.checkEvent(original)).toBe(false);
        expect(performAdditional).not.toHaveBeenCalled();
        expect(gameEventManager.performImmediate(original)).toBe(false);
        expect(performOriginal).not.toHaveBeenCalled();
        expect(performAdditional).toHaveBeenCalledTimes(1);
    } finally {
        gameEventManager.offCheck(change);
    }
});

test.each(["before", "after"])("overrides only the named check with a veto registered %s it", order => {
    Game.init();
    const player = game.addPlayer([]);
    const object = new Permanent(new Card(cardData[0], player), player);
    const declaration = new GameEvent_DeclareAttacker(object);
    const otherEvent = new GameEvent_Log(GameEventType.Log, "Other event");
    const otherDeclaration = new GameEvent_DeclareAttacker(object);
    const veto = (check: EventCheck) => check.removeWhere(event => event === declaration);
    const defender = (check: EventCheck) => check.removeWhere(event => event === declaration || event === otherDeclaration);
    const override = (event: GameEvent, source: CheckSource) =>
        event === declaration && source.object === object && source.keyword === Keyword.Defender;

    if (order === "before")
        gameEventManager.onCheck(veto);
    gameEventManager.withCheckSource({ object, keyword: Keyword.Defender }, () => gameEventManager.onCheck(defender));
    if (order === "after")
        gameEventManager.onCheck(veto);
    gameEventManager.onCheckRemovalOverride(override);

    try {
        expect(gameEventManager.checkEvent(declaration)).toBe(false);
        gameEventManager.offCheck(veto);
        const batch = [declaration, otherDeclaration, otherEvent];
        gameEventManager.checkForEffects(batch);
        expect(batch).toEqual([declaration, otherEvent]);
    } finally {
        gameEventManager.offCheck(veto);
        gameEventManager.offCheck(defender);
        gameEventManager.offCheckRemovalOverride(override);
    }
});

test.each([true, false])("rechecks a substituted event for its new affected player and never reapplies the same effect: %s", applyFirst => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const original = new GameEvent_GainLife(player, 1);
    const applied: string[] = [];
    const stops = [
        gameEventManager.onCheck({ playerOrdered: check => {
            if (check.event instanceof GameEvent_GainLife)
                check.replace(new GameEvent_GainLife(opponent, 3), {
                    player: check.event.player, label: "Change recipient", onApply: () => applied.push("change"),
                });
        } }),
        gameEventManager.onCheck({ playerOrdered: check => {
            if (check.event === original) check.replace(undefined, { player, label: "Skip gain" });
        } }),
        ...["Double", "Triple"].map((label, index) => gameEventManager.onCheck({ playerOrdered: check => {
            const event = check.event;
            if (event instanceof GameEvent_GainLife && event.player === opponent)
                check.replace(new GameEvent_GainLife(opponent, event.amount * (index + 2)),
                    { player: opponent, label, onApply: () => applied.push(label) });
        } })),
    ];
    try {
        expect(gameEventManager.checkEvent(original)).toBe(true);
        expect(game.pendingReplacementChoice).toBeNull();
        gameEventManager.addEvent(original);
        const choice = game.pendingReplacementChoice;
        if (choice?.kind !== ResolutionChoiceKind.ReplacementOrder) throw new Error("Expected replacement order");
        expect(choice.player).toBe(player);
        choice.submit(player, choice.options.indexOf(applyFirst ? "Change recipient" : "Skip gain"));
        if (applyFirst) {
            const next = game.pendingReplacementChoice;
            if (next?.kind !== ResolutionChoiceKind.ReplacementOrder) throw new Error("Expected replacement order");
            expect(next.player).toBe(opponent);
            expect(next.options).toEqual(["Double", "Triple"]);
            expect(opponent.life).toBe(20);
            next.submit(opponent, 1);
        }
        expect(game.pendingReplacementChoice).toBeNull();
        expect(player.life).toBe(20);
        expect(opponent.life).toBe(applyFirst ? 38 : 20);
        expect(applied).toEqual(applyFirst ? ["change", "Triple", "Double"] : []);
    } finally {
        stops.forEach(stop => stop());
    }
});

test("a replacement event goes through ordinary checks before committing", () => {
    Game.init();
    const player = game.addPlayer([]);
    const original = new GameEvent_GainLife(player, 1);
    const substitute = new GameEvent_DrawCard(player);
    const extra = new GameEvent_GainLife(player, 4);
    const stopReplacement = gameEventManager.onCheck({ playerOrdered: check => {
        if (check.event === original) check.replace(substitute, { player, label: "Draw a card" });
    } });
    const stopCheck = gameEventManager.onCheck(check => {
        if (check.removeWhere(event => event === substitute)) check.add(extra);
    });
    try {
        gameEventManager.addEvent(original);
        expect(player.life).toBe(24);
        expect(player.attemptedDrawFromEmptyLibrary).toBe(false);
    } finally {
        stopCheck();
        stopReplacement();
    }
});

test("one replacement can enable another for a different event in the same batch", () => {
    Game.init();
    const player = game.addPlayer([]);
    const first = new GameEvent_GainLife(player, 2);
    const second = new GameEvent_GainLife(player, 5);
    let enabled = false;
    const stopFirst = gameEventManager.onCheck({ playerOrdered: check => {
        if (check.event === first && enabled) check.replace(undefined, { player, label: "Skip the gain" });
    } });
    const stopSecond = gameEventManager.onCheck({ playerOrdered: check => {
        if (check.event === second)
            check.replace(second, { player, label: "Apply effect", onApply: () => { enabled = true; } });
    } });
    try {
        gameEventManager.performSimultaneous([first, second]);
        expect(player.life).toBe(25);
    } finally {
        stopFirst();
        stopSecond();
    }
});
