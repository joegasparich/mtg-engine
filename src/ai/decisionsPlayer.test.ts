import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { decisionsMiddleware } from "../../server/decisions.mjs";
import Game,{ game } from "@engine/Game";
import { ActionKind,DecisionKind } from "@engine/PlayerDecision";
import { SubjectKind } from "@engine/PlayerObservation";
import { GameRecordType } from "@engine/events/GameRecord";
import { StepIndex } from "@engine/Step";
import { addTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { actionMenu,setHumanPlayer,viewingPlayer } from "@ui/playerInput";
import { cardData } from "~/index";
import { DecisionsPlayer } from "./decisionsPlayer";
import { prepareOpenAIDecision } from "./openaiDecisions";

type Request = ReturnType<typeof prepareOpenAIDecision>["request"];
type Answers = { answers: { type: string; name: string; choice: string }[] };

const def = (name: string) => cardData.find(card => card.name === name);
function table() {
    Game.init();
    const human = game.addPlayer([]);
    const ai = game.addPlayer([]);
    setHumanPlayer(human);
    startMainPhase();
    return { human, ai };
}

test.each([
    [StepIndex.Main, true, true, false],
    [StepIndex.BeginningOfCombat, false, false, true],
    [StepIndex.SecondMain, false, true, false],
    [StepIndex.End, false, false, false],
] as const)("step %i supplies tactical guidance for either chooser", (step, beforeCombat, main, combat) => {
    const { human, ai } = table();
    if (step !== StepIndex.Main) game.goToStep(step);
    expect(game.currentStepIndex).toBe(step);
    for (const player of [human, ai]) {
        game.requestOptionalChoice({ player, sourceName: "Test", prompt: "Take the action?", acceptLabel: "Yes", declineLabel: "No" }, () => {});
        const decision = game.currentDecision(player);
        const { instructions } = prepareOpenAIDecision(game, player.id, decision.id).request.questions[0];
        expect(instructions.includes("second main phase")).toBe(beforeCombat);
        expect(instructions.includes(player === human ? "available on the opponent's turn" : "responses you may still need this turn")).toBe(main);
        expect(instructions.includes("whether combat favors your side")).toBe(combat);
        expect(game.submitDecision(player, decision.id, 0)).toBe(true);
    }
});

test("the AI receives current keyword reminders and configured tips only for visible card faces", () => {
    const { human, ai } = table();
    const tip = "Test advice for Serra Angel";
    const angel = { ...def("Serra Angel"), aiTips: [tip] };
    addTestCard(angel, ai, ai.hand);
    const masked = addTestCard(angel, ai, ai.battlefield);
    masked.faceDown = true;
    const knight = addTestCard(def("Black Knight"), human, human.battlefield);
    addTestCard(def("Forest"), human, human.battlefield);
    const payload = prepareOpenAIDecision(game, human.id, game.currentDecision(human).id).request.input[0].content[0].data;
    const visible = payload.observation.players[human.id].battlefield.find(card => card.id === knight.id);
    expect(visible.keywordReminders).toMatchObject({
        "First strike": expect.stringContaining("combat damage"), "Protection from white": expect.stringContaining("targeted"),
    });
    expect(JSON.stringify(payload)).not.toMatch(/Test advice|Serra Angel|Vigilance/);

    game.requestOptionalChoice({ player: ai, sourceName: "Test", prompt: "Act?", acceptLabel: "Yes", declineLabel: "No" }, () => {});
    const ownView = prepareOpenAIDecision(game, ai.id, game.currentDecision(ai).id).request.input[0].content[0].data.observation;
    expect(ownView.players[ai.id].hand[0]).toMatchObject({ aiTips: [tip], keywordReminders: { Flying: expect.stringContaining("block") } });
});

test("Player 1 sees the effect of Bolt and can distinguish either side's identically named creature", () => {
    const { human, ai } = table();
    const friendly = addTestCard(def("Grizzly Bears"), ai, ai.battlefield);
    const enemy = addTestCard(def("Grizzly Bears"), human, human.battlefield);
    const bolt = addTestCard(def("Lightning Bolt"), ai, ai.hand);
    const mountains = Array.from({ length: 2 }, () => addTestCard(def("Mountain"), ai, ai.battlefield));
    const priority = game.currentDecision(human);
    if (priority.kind !== DecisionKind.Actions) throw new Error("Expected human priority");
    game.submitDecision(human, priority.id, priority.options.findIndex(option => option.kind === ActionKind.Pass));

    const menu = () => prepareOpenAIDecision(game, ai.id, game.currentDecision(ai).id);
    const choose = (prepared: ReturnType<typeof menu>, text: string) => {
        const q = prepared.request.questions[0];
        const option = q.choices.find(choice => choice.value.includes(text));
        expect(option).toBeDefined();
        expect(prepared.submitResponse({ answers: [{ type: "choice", name: q.name, choice: option.value }] })).toBe(true);
    };
    const actions = menu();
    const q = actions.request.questions[0];
    expect(q.choices.find(choice => choice.value.includes("Pass priority")).value).toContain("hold resources");
    expect(q.choices.find(choice => choice.value.includes("Play Lightning Bolt")).description).toMatch(/3 damage/i);
    choose(actions, "Play Lightning Bolt");
    const targets = menu();
    const targetQuestion = targets.request.questions[0];
    expect(targetQuestion.instructions).toMatch(/You are Player 1.*Choose targets for Lightning Bolt.*3 damage/);
    const choices = targetQuestion.choices.map(choice => choice.value);
    expect(choices).toEqual(expect.arrayContaining([
        expect.stringContaining(`Your Grizzly Bears (battlefield #${friendly.id}, 2/2)`),
        expect.stringContaining(`Opponent's Grizzly Bears (battlefield #${enemy.id}, 2/2)`),
        expect.stringContaining("Yourself (Player 1, 20 life)"),
        expect.stringContaining("Opponent (Player 0, 20 life)"),
    ]));
    choose(targets, "Cancel");
    expect(ai.hand.objects).toContain(bolt);
    expect(mountains.every(land => !land.tapped)).toBe(true);
    choose(menu(), "Play Lightning Bolt");
    choose(menu(), "Opponent's Grizzly Bears");
    expect(game.observe(ai).stack[0].targets).toEqual([{ kind: SubjectKind.Object, id: enemy.id }]);
    expect(mountains.filter(land => land.tapped)).toHaveLength(1);
    expect(game.observe(human).recentPublicActions).toMatchObject([
        { type: GameRecordType.AbilityActivated, player: ai.id, source: { name: "Mountain" } },
        { type: GameRecordType.SpellCast, player: ai.id, source: { name: "Lightning Bolt" }, targets: [{ id: enemy.id, name: "Grizzly Bears" }] },
    ]);
});

test.each([false, true])("three Forests and two Wild Growths offer and pay for Giant Spider (stacked = %s)", stacked => {
    const { human } = table();
    const forests = Array.from({ length: 3 }, () => addTestCard(def("Forest"), human, human.battlefield));
    for (let i = 0; i < 2; i++) {
        const growth = addTestCard(def("Wild Growth"), human, human.hand);
        expect(game.stack.spellCast(human, growth, [forests[stacked ? 0 : i]])).toBe(true);
        passPriorityRound();
    }
    const spider = addTestCard(def("Giant Spider"), human, human.hand);
    const prepared = prepareOpenAIDecision(game, human.id, game.currentDecision(human).id);
    const q = prepared.request.questions[0];
    const choice = q.choices.find(option => option.value.includes("Play Giant Spider"));
    expect(choice).toBeDefined();
    expect(choice.description).toContain("leave an estimated 1 mana available");
    const data = prepared.request.input[0].content[0].data;
    expect(data.availableMana).toMatchObject({ total: 5, floating: "{0}" });
    expect(data.availableMana.sources.map(s => s.tapOutputs)).toEqual(stacked
        ? [["{G}{G}{G}"], ["{G}"], ["{G}"]] : [["{G}{G}"], ["{G}{G}"], ["{G}"]]);
    expect(data.spellPaymentPreviews.find(p => p.spell.id === spider.id)).toMatchObject({ totalManaLeft: 1 });
    expect(prepared.submitResponse({ answers: [{ type: "choice", name: q.name, choice: choice.value }] })).toBe(true);
    expect(game.stack.objects[0]).toMatchObject({ card: spider.card });
    passPriorityRound();
    expect(human.battlefield.objects.some(card => card.card === spider.card)).toBe(true);
});

test("a spell preview respects colored sources, surplus mana and the end of the step", () => {
    const { human, ai } = table();
    const ring = addTestCard(def("Sol Ring"), human, human.battlefield);
    addTestCard(def("Island"), human, human.battlefield);
    // A cost of three uses both sources. A cost of {1}{U} leaves one floating colorless.
    const spell = addTestCard(def("Disrupting Scepter"), human, human.hand);
    const short = addTestCard({ ...def("Sol Ring"), cost: "{U}{1}" }, human, human.hand);
    addTestCard({ ...def("Giant Growth"), name: "One generic response", cost: "{1}" }, human, human.hand);
    addTestCard(def("Lightning Bolt"), human, human.hand);
    addTestCard(def("Ancestral Recall"), ai, ai.hand);
    const snapshot = game.observe(human);
    const req = prepareOpenAIDecision(game, human.id, game.currentDecision(human).id).request;
    const previews = req.input[0].content[0].data.spellPaymentPreviews;
    expect(previews.find(p => p.spell.id === spell.id)).toMatchObject({ totalManaLeft: 0, affordableInstants: [] });
    expect(previews.find(p => p.spell.id === short.id)).toMatchObject({
        totalManaLeft: 1, floatingMana: "{C}", affordableInstants: ["One generic response"], affordableAfterManaEmpties: [],
    });
    expect(JSON.stringify(req)).not.toContain("Ancestral Recall");
    expect(game.observe(human)).toEqual(snapshot);
    expect(ring.tapped).toBe(false);
});

test.each([ActionKind.Pass, ActionKind.Activate])("Player 1 can choose %s with only a Forest available", async kind => {
    const { human, ai } = table();
    const forest = addTestCard(def("Forest"), ai, ai.battlefield);
    const priority = game.currentDecision(human);
    if (priority.kind !== DecisionKind.Actions) throw new Error("Expected human priority");
    game.submitDecision(human, priority.id, priority.options.findIndex(option => option.kind === ActionKind.Pass));
    const send = vi.fn(async (request: Request) => {
        const q = request.questions[0];
        const pass = q.choices.find(choice => choice.value.includes("Pass priority"));
        const tap = q.choices.find(choice => choice.value.includes("{T}: Add {G}"));
        expect(pass).toBeDefined();
        expect(tap).toBeDefined();
        const selected = kind === ActionKind.Pass ? pass : tap;
        return { answers: [{ type: "choice", name: q.name, choice: selected.value }] };
    });
    vi.useFakeTimers();
    try {
        const controller = new DecisionsPlayer(game, ai.id, send, vi.fn());
        const pending = controller.tick();
        await vi.advanceTimersByTimeAsync(0);
        expect(send).toHaveBeenCalledOnce();
        if (kind === ActionKind.Activate) {
            await controller.tick();
            await vi.advanceTimersByTimeAsync(499);
            expect(forest.tapped).toBe(false);
            await vi.advanceTimersByTimeAsync(1);
            expect(forest.tapped).toBe(true);
        } else expect(game.currentDecision(ai)).toBeNull();
        await pending;
        expect(send).toHaveBeenCalledOnce();
    } finally { vi.useRealTimers(); }
});

test("passing with playable removal preserves the card and untapped mana", () => {
    const { human, ai } = table();
    addTestCard(def("Grizzly Bears"), human, human.battlefield);
    const terror = addTestCard(def("Terror"), human, human.hand);
    const swamps = Array.from({ length: 2 }, () => addTestCard(def("Swamp"), human, human.battlefield));
    const menu = prepareOpenAIDecision(game, human.id, game.currentDecision(human).id);
    const q = menu.request.questions[0];
    expect(q.choices.some(choice => choice.value.includes("Play Terror"))).toBe(true);
    const pass = q.choices.find(choice => choice.value.includes("Pass priority"));
    expect(menu.submitResponse({ answers: [{ type: "choice", name: q.name, choice: pass.value }] })).toBe(true);
    expect(game.priorityPlayer).toBe(ai);
    expect(human.hand.objects).toContain(terror);
    expect(swamps.every(swamp => !swamp.tapped)).toBe(true);
});

test("only the AI seat drives the live request, with one request in flight and a fixed human view", async () => {
    const { human, ai } = table();
    addTestCard(def("Counterspell"), human, human.hand);
    const pending = Promise.withResolvers<Answers>();
    const send = vi.fn((_request: Request) => pending.promise);
    const controller = new DecisionsPlayer(game, ai.id, send, vi.fn());
    await controller.tick();
    expect(send).not.toHaveBeenCalled();

    const picked = vi.fn();
    game.requestOptionalChoice({ player: ai, sourceName: "Test", prompt: "Take the action?", acceptLabel: "Yes", declineLabel: "No" }, picked);
    const first = controller.tick();
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(1);
    expect(viewingPlayer()).toBe(human);
    expect(actionMenu()).toBeUndefined();
    const [request] = send.mock.lastCall;
    expect(JSON.stringify(request)).not.toContain("Counterspell");
    const question = request.questions[0];
    pending.resolve({ answers: [{ type: "choice", name: question.name, choice: question.choices[1].value }] });
    await first;
    expect(picked).toHaveBeenCalledOnce();
    expect(viewingPlayer()).toBe(human);
    expect(actionMenu()).toBeDefined();
});

test("failed requests pause until retry, and local forced choices skip the network", async () => {
    const { ai } = table();
    const send = vi.fn<(request: Request) => Promise<Answers>>()
        .mockRejectedValueOnce(new Error("API unavailable"))
        .mockImplementation(async request => {
            const q = request.questions[0];
            return { answers: [{ type: "choice", name: q.name, choice: q.choices[0].value }] };
        });
    const status = vi.fn();
    const controller = new DecisionsPlayer(game, ai.id, send, status);
    const source = addTestCard(def("Hill Giant"), ai, ai.battlefield);
    const assignment = vi.fn();
    game.requestCombatDamageChoice({ player: ai, source, recipients: [source, ai], total: 3 }, false, () => true, assignment);
    const id = game.currentDecision(ai).id;
    await controller.tick();
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(1);
    expect(game.currentDecision(ai).id).toBe(id);
    expect(status).toHaveBeenLastCalledWith("API unavailable", true);
    controller.retry();
    await controller.tick();
    expect(assignment).toHaveBeenCalledWith([3, 0]);

    game.requestCombatDamageChoice({ player: ai, source, recipients: [source, ai], total: 3 }, false, a => a[0] === 2, assignment);
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(2);
    expect(assignment).toHaveBeenLastCalledWith([2, 1]);
});

test("a stale remote choice never acts for the next chooser", async () => {
    const { human, ai } = table();
    const finish = Promise.withResolvers<{ answers: [] }>();
    const controller = new DecisionsPlayer(game, ai.id, () => finish.promise, vi.fn());
    game.requestOptionalChoice({ player: ai, sourceName: "Test", prompt: "Choose", acceptLabel: "Yes", declineLabel: "No" }, () => {});
    const waiting = controller.tick();
    const d = game.currentDecision(ai);
    if (d.kind !== DecisionKind.Options) throw new Error("Expected options");
    game.submitDecision(ai, d.id, 0);
    const next = game.currentDecision(human);
    finish.resolve({ answers: [] });
    await waiting;
    expect(game.currentDecision(human).id).toBe(next.id);
});

test("the local relay supplies the server credential and returns only the decision answers", async () => {
    const request = { model: "gpt-6-luna", input: ["Game board"], questions: [{ type: "choice" }] };
    const send = vi.fn(async () => Response.json({ answers: [], usage: { input_tokens: 10 } }));
    const invoke = async (key: string, origin = "http://localhost:5173", host = "localhost:5173") => {
        const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(request))]), {
            url: "/api/decisions", method: "POST", headers: { host, "content-type": "application/json", origin },
            socket: { remoteAddress: "127.0.0.1" },
        });
        const res = { writeHead: vi.fn(), end: vi.fn() };
        await decisionsMiddleware(() => key, send)(req as unknown as IncomingMessage, res as unknown as ServerResponse, vi.fn());
        return res;
    };
    expect((await invoke("")).writeHead).toHaveBeenCalledWith(503, expect.anything());
    expect((await invoke("test-key", "https://other.example")).writeHead).toHaveBeenCalledWith(403, expect.anything());
    expect((await invoke("test-key", "http://other.example", "other.example")).writeHead).toHaveBeenCalledWith(403, expect.anything());
    expect(send).not.toHaveBeenCalled();
    expect((await invoke("test-key")).end).toHaveBeenCalledWith('{"answers":[]}');
    expect(send).toHaveBeenCalledWith("https://api.openai.com/v1/decisions", expect.objectContaining({
        method: "POST", headers: { Authorization: "Bearer test-key", "Content-Type": "application/json" },
    }));
});
