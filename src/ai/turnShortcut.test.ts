import Game,{ game } from "@engine/Game";
import { CombatManager } from "@engine/CombatManager";
import { ActionKind,DecisionKind } from "@engine/PlayerDecision";
import { StepIndex } from "@engine/Step";
import { addTestCard,startMainPhase,stockLibrary } from "@engine/tests/testData";
import { cardData } from "~/index";
import { DecisionsPlayer } from "./decisionsPlayer";
import { AIMode } from "./decisionModel.mjs";
import type { prepareOpenAIDecision } from "./openaiDecisions";
import { hasCombatShortcutDecision,TurnShortcut } from "./turnShortcut";
import { GameEvent_CheckRequiredBlock } from "@engine/events/GameEvent_CardInteractionChecks";
import { OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import gameEventManager from "@engine/events/GameEventManager";

type Request = ReturnType<typeof prepareOpenAIDecision>["request"];
const card = (name: string) => cardData.find(def => def.name === name);

function act(kind: ActionKind, source?: number) {
    const decision = game.currentDecision();
    if (decision?.kind !== DecisionKind.Actions) throw new Error("Expected an action menu");
    const index = decision.options.findIndex(option => option.kind === kind && (source === undefined || option.source === source));
    expect(game.submitDecision(decision.chooser, decision.id, index)).toBe(true);
}

function table(shortcut: TurnShortcut, requiredAttacker = false, selection: AIMode = AIMode.Decisions) {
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
    const controller = new DecisionsPlayer(game, ai.id, send, vi.fn(), {
        getMode: () => selection, sendTurnPlan: async () => ({ scratchpad: "Hold mana for Unsummon." }),
    });
    return { ai, human, send, controller, juggernaut };
}

test.each([TurnShortcut.EndTurn, TurnShortcut.EndTurnAndSkip])("%s passes locally through the AI turn and respects the selected opponent stop", async shortcut => {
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

test.each([AIMode.Decisions, AIMode.Dynamic, AIMode.Responses] as const)("%s can skip just combat and still act in second main", async selection => {
    const { ai, human, send, controller } = table(TurnShortcut.SkipCombat, false, selection);
    await controller.tick();
    expect(send.mock.lastCall[0].questions[0].choices.some(c => c.value.includes(TurnShortcut.SkipCombat))).toBe(false);
    act(ActionKind.Pass);
    expect(game.currentStepIndex).toBe(StepIndex.BeginningOfCombat);
    await controller.tick();
    expect(send.mock.lastCall[0].questions[0].choices.some(c => c.value.endsWith(TurnShortcut.SkipCombat))).toBe(true);
    for (let i = 0; i < 30 && game.currentStepIndex !== StepIndex.SecondMain; i++) {
        if (game.decisionPlayer === ai) await controller.tick();
        else act(ActionKind.Pass);
    }
    expect(game.currentStepIndex).toBe(StepIndex.SecondMain);
    expect(human.life).toBe(20);
    expect(send).toHaveBeenCalledTimes(2);
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(3);
});

test.each([false, true])("skipping a defending combat handles blocks locally (required block: %s)", async required => {
    const { ai, human, send, controller } = table(TurnShortcut.SkipCombat, false, AIMode.Dynamic);
    const attacker = addTestCard(card("Grizzly Bears"), human, human.battlefield);
    game.goToStep(StepIndex.Main);
    game.goToStep(StepIndex.BeginningOfCombat);
    gameEventManager.onCheck(({ events }) => {
        for (const event of events)
            if (required && event instanceof GameEvent_CheckRequiredBlock && event.attacker === attacker) event.requirements++;
    });
    act(ActionKind.Pass);
    await controller.tick();
    act(ActionKind.Attack, attacker.id);
    act(ActionKind.Confirm);
    for (let i = 0; i < 30 && game.currentStepIndex !== StepIndex.SecondMain; i++) {
        if (game.decisionPlayer === ai) await controller.tick();
        else act(ActionKind.Pass);
    }
    expect(game.currentStepIndex).toBe(StepIndex.SecondMain);
    expect(send).toHaveBeenCalledTimes(1);
    expect(ai.life).toBe(required ? 20 : 18);
});

test("skipping combat declares only compulsory attackers", async () => {
    const { ai, human, controller, send } = table(TurnShortcut.SkipCombat, true);
    game.goToStep(StepIndex.BeginningOfCombat);
    for (let i = 0; i < 30 && game.currentStepIndex !== StepIndex.SecondMain; i++) {
        if (game.decisionPlayer === ai) await controller.tick();
        else act(game.declarationPlayer ? ActionKind.Confirm : ActionKind.Pass);
    }
    expect(game.currentStepIndex).toBe(StepIndex.SecondMain);
    expect(human.life).toBe(15);
    expect(send).toHaveBeenCalledTimes(1);
});

test("an opponent cast cancels the skip for the rest of combat", async () => {
    const { ai, human, send, controller } = table(TurnShortcut.SkipCombat, false, AIMode.Responses);
    game.goToStep(StepIndex.BeginningOfCombat);
    await controller.tick();
    game.infiniteMana = true;
    const bolt = addTestCard(card("Lightning Bolt"), human, human.hand);
    act(ActionKind.Play, bolt.id);
    const targets = game.currentDecision(human.id);
    expect(targets?.kind).toBe(DecisionKind.Targets);
    if (targets.kind !== DecisionKind.Targets) throw new Error("Expected Lightning Bolt targets");
    expect(game.submitDecision(human.id, targets.id, [targets.options.findIndex(option => option.label === `Player ${ai.id}`)])).toBe(true);
    act(ActionKind.Pass);
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.lastCall[0]).toMatchObject({ api: AIMode.Responses });
    expect(send.mock.lastCall[0].questions[0].instructions).toContain("Lightning Bolt");
    expect(send.mock.lastCall[0].questions[0].choices.some(c => c.value.includes(TurnShortcut.SkipCombat))).toBe(false);
    expect(ai.life).toBe(17);
    game.goToStep(StepIndex.DeclareAttackers);
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(3);
    expect(send.mock.lastCall[0].questions[0].choices.some(c => c.value.includes("as an attacker"))).toBe(true);
});

test("a mana ability leaves the shortcut active and optional combat effects are declined locally", async () => {
    const { ai, human, send, controller } = table(TurnShortcut.SkipCombat);
    const land = addTestCard(card("Forest"), human, human.battlefield);
    game.goToStep(StepIndex.BeginningOfCombat);
    await controller.tick();
    act(ActionKind.Activate, land.id);
    const picked = vi.fn();
    game.requestOptionalChoice({ player: ai, sourceName: "Test", prompt: "Act?", acceptLabel: "Yes", declineLabel: "No" }, picked);
    await controller.tick();
    expect(picked).toHaveBeenCalledExactlyOnceWith(OptionalDecision.Decline);
    act(ActionKind.Pass);
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(1);
});

test("auto-pass offers the opening combat shortcut with an attacker and no instant-speed play", async () => {
    const { ai, send, controller } = table(TurnShortcut.SkipCombat);
    ai.battlefield.objects.find(object => object.name === "Island").tapped = true;
    game.options.allowAutoSkip = true;
    game.options.holdPriority = player => player === ai && hasCombatShortcutDecision(game, ai.id);
    act(ActionKind.Pass);
    expect(game.currentStepIndex).toBe(StepIndex.BeginningOfCombat);
    expect(game.priorityPlayer).toBe(ai);
    await controller.tick();
    await controller.tick();
    expect(game.currentStepIndex).toBe(StepIndex.SecondMain);
    expect(send).toHaveBeenCalledTimes(1);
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
    const declaration = game.currentDecision(ai);
    if (declaration.kind !== DecisionKind.Actions) throw new Error("Expected attacker declaration");
    const optional = declaration.options.findIndex(option => option.kind === ActionKind.Attack && option.source !== juggernaut.id);
    expect(optional).toBeGreaterThanOrEqual(0);
    expect(game.canSubmitDecision(ai, declaration.id, { combat: [optional] })).toBe(false);
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(2);
    expect(send.mock.lastCall[0].questions[0].choices.some(option => option.value.includes("End my turn"))).toBe(false);
    expect(game.declarationPlayer).toBeNull();
    expect(CombatManager.isAttacking(juggernaut)).toBe(true);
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
