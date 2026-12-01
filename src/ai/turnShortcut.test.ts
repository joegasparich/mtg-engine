import Game,{ game } from "@engine/Game";
import { ActionKind,DecisionKind } from "@engine/PlayerDecision";
import { StepIndex } from "@engine/Step";
import { addTestCard,startMainPhase,stockLibrary } from "@engine/tests/testData";
import { cardData } from "~/index";
import { DecisionsPlayer } from "./decisionsPlayer";
import type { prepareOpenAIDecision } from "./openaiDecisions";
import { TurnShortcut } from "./turnShortcut";

type Request = ReturnType<typeof prepareOpenAIDecision>["request"];
const card = (name: string) => cardData.find(def => def.name === name);

function act(kind: ActionKind, source?: number) {
    const decision = game.currentDecision();
    if (decision?.kind !== DecisionKind.Actions) throw new Error("Expected an action menu");
    const index = decision.options.findIndex(option => option.kind === kind && (source === undefined || option.source === source));
    expect(game.submitDecision(decision.chooser, decision.id, index)).toBe(true);
}

function table(shortcut: TurnShortcut, requiredAttacker = false) {
    Game.init();
    const ai = game.addPlayer([]);
    const human = game.addPlayer([]);
    addTestCard(card("Island"), ai, ai.battlefield);
    addTestCard(card("Unsummon"), ai, ai.hand);
    addTestCard(card("Grizzly Bears"), ai, ai.battlefield);
    const juggernaut = requiredAttacker ? addTestCard(card("Juggernaut"), ai, ai.battlefield) : undefined;
    startMainPhase();
    stockLibrary(ai, 4);
    stockLibrary(human, 4);
    const send = vi.fn(async (request: Request) => {
        const q = request.questions[0];
        const chosen = q.choices.find(option => option.value.endsWith(`. ${shortcut}`))
            ?? q.choices.find(option => option.value.includes("Pass priority"))
            ?? q.choices[0];
        return { answers: [{ type: "choice", name: q.name, choice: chosen.value }] };
    });
    const controller = new DecisionsPlayer(game, ai.id, send, vi.fn());
    return { ai, human, send, controller, juggernaut };
}

test.each(Object.values(TurnShortcut))("%s passes locally through the AI turn and respects the selected opponent stop", async shortcut => {
    const { ai, human, send, controller } = table(shortcut);
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(1);
    expect(game.priorityPlayer).toBe(human);
    // Drive each seat normally, including the optional attack declaration and cleanup.
    for (let i = 0; i < 40 && game.turnNumber === 0; i++) {
        if (game.decisionPlayer === ai) await controller.tick();
        else act(ActionKind.Pass);
    }
    expect(game.turnNumber).toBe(1);
    expect(human.life).toBe(20);
    expect(send).toHaveBeenCalledTimes(1);
    act(ActionKind.Advance);
    expect(game.currentStepIndex).toBe(StepIndex.Upkeep);
    act(ActionKind.Pass);
    await controller.tick();
    const expectedCalls = shortcut === TurnShortcut.EndTurn ? 2 : 1;
    expect(send).toHaveBeenCalledTimes(expectedCalls);
    if (shortcut === TurnShortcut.EndTurn) {
        expect(send.mock.lastCall[0].questions[0].choices.some(option => option.value.includes("End my turn"))).toBe(false);
    }
    game.goToStep(StepIndex.Main);
    game.goToStep(StepIndex.Main);
    expect(game.currentTurnPlayer()).toBe(ai);
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(expectedCalls + 1);
});

test("opponent step skipping still asks after a land play, a spell, and its resolution", async () => {
    const { ai, human, send, controller } = table(TurnShortcut.EndTurnAndSkip);
    await controller.tick();
    game.goToStep(StepIndex.Main);
    expect(game.currentTurnPlayer()).toBe(human);
    const forest = addTestCard(card("Forest"), human, human.hand);
    act(ActionKind.Play, forest.id);
    act(ActionKind.Pass);
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(2);
    expect(game.currentStepIndex).toBe(StepIndex.BeginningOfCombat);

    game.infiniteMana = true;
    const bolt = addTestCard(card("Lightning Bolt"), human, human.hand);
    expect(game.stack.spellCast(human, bolt, [ai])).toBe(true);
    act(ActionKind.Pass);
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(3);
    expect(ai.life).toBe(17);
    act(ActionKind.Pass);
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(4);
});

test("attacks still offer responses and the defender chooses its blockers", async () => {
    const { ai, human, send, controller } = table(TurnShortcut.EndTurnAndSkip);
    const attacker = addTestCard(card("Grizzly Bears"), human, human.battlefield);
    await controller.tick();
    game.goToStep(StepIndex.Main);
    game.goToStep(StepIndex.DeclareAttackers);
    act(ActionKind.Attack, attacker.id);
    act(ActionKind.Confirm);
    act(ActionKind.Pass);
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(2);
    expect(game.declarationPlayer).toBe(ai);
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.lastCall[0].questions[0].choices.some(option => option.value.includes("Block Grizzly Bears"))).toBe(true);
});

test("a compulsory attack and an extra AI turn both require fresh decisions", async () => {
    const { ai, send, controller, juggernaut } = table(TurnShortcut.EndTurnAndSkip, true);
    await controller.tick();
    game.goToStep(StepIndex.DeclareAttackers);
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.lastCall[0].questions[0].choices.some(option => option.value.includes("End my turn"))).toBe(false);
    if (!game.currentStep().canConfirm()) act(ActionKind.Attack, juggernaut.id);
    act(ActionKind.Confirm);
    game.addExtraTurn(ai);
    game.goToStep(StepIndex.Main);
    expect(game.currentTurnPlayer()).toBe(ai);
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(3);
});

test("a stale end-turn reply leaves the next AI decision available", async () => {
    const { ai } = table(TurnShortcut.EndTurn);
    const pending = Promise.withResolvers<{ answers: { type: string; name: string; choice: string }[] }>();
    const send = vi.fn((_request: Request) => pending.promise);
    const controller = new DecisionsPlayer(game, ai.id, send, vi.fn());
    const waiting = controller.tick();
    const q = send.mock.lastCall[0].questions[0];
    act(ActionKind.Pass);
    act(ActionKind.Pass);
    expect(game.currentStepIndex).toBe(StepIndex.BeginningOfCombat);
    pending.resolve({ answers: [{ type: "choice", name: q.name, choice: q.choices.find(c => c.value.endsWith(TurnShortcut.EndTurn)).value }] });
    await waiting;
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(2);
    expect(game.priorityPlayer).toBe(ai);
});
