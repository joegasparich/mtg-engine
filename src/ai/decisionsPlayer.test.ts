import { Readable } from "node:stream";
import type { IncomingMessage, ServerResponse } from "node:http";
import { decisionsMiddleware } from "../../server/decisions.mjs";
import Game,{ game } from "@engine/Game";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { CombatManager } from "@engine/CombatManager";
import { ActionKind,DecisionKind } from "@engine/PlayerDecision";
import { SubjectKind } from "@engine/PlayerObservation";
import { GameRecordType } from "@engine/events/GameRecord";
import { StepIndex } from "@engine/Step";
import { addTestCard,BASIC_DECK,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { actionMenu,setHumanPlayer,viewingPlayer } from "@ui/playerInput";
import { cardData } from "~/index";
import { AIMode,DecisionModel,type DecisionExplanation } from "./decisionModel.mjs";
import { DecisionsPlayer } from "./decisionsPlayer";
import { prepareOpenAIDecision } from "./openaiDecisions";

type Request = ReturnType<typeof prepareOpenAIDecision>["request"];
type Answers = { answers: { type: string; name: string; choice: string }[] };
const usage = { input_tokens: 100, output_tokens: 0, total_tokens: 100, input_tokens_details: { cached_tokens: 10, cache_write_tokens: 20 } };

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
    for (const player of [human, ai]) addTestCard(def("Forest"), player, player.battlefield);
    if (step !== StepIndex.Main) game.goToStep(step);
    for (const player of [human, ai]) {
        const decision = game.currentDecision(player);
        if (decision.kind !== DecisionKind.Actions) throw new Error("Expected priority");
        const { instructions } = prepareOpenAIDecision(game, player.id, decision.id).request.questions[0];
        expect(instructions.includes("second main phase")).toBe(beforeCombat);
        expect(instructions.includes(player === human ? "holding mana for the opponent’s turn" : "Reserve mana for later responses")).toBe(main);
        expect(instructions.includes("Weigh combat damage")).toBe(combat);
        expect(game.submitDecision(player, decision.id, decision.options.findIndex(o => o.kind === ActionKind.Pass))).toBe(true);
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
    const payload = prepareOpenAIDecision(game, human.id, game.currentDecision(human).id).request;
    const zones = JSON.parse(payload.input[1].content[0].text).cardZones;
    const visible = zones[human.id].battlefield.find((card: { id: number }) => card.id === knight.id);
    expect(visible.keywordReminders).toMatchObject({
        "First strike": expect.stringContaining("combat damage"), "Protection from white": expect.stringContaining("targeted"),
    });
    expect(JSON.stringify(payload)).not.toMatch(/Test advice|Serra Angel|Vigilance/);

    game.requestOptionalChoice({ player: ai, sourceName: "Test", prompt: "Act?", acceptLabel: "Yes", declineLabel: "No" }, () => {});
    const ownView = prepareOpenAIDecision(game, ai.id, game.currentDecision(ai).id).request;
    expect(JSON.parse(ownView.input[1].content[0].text).cardZones[ai.id].hand[0]).toMatchObject({ aiTips: [tip], keywordReminders: { Flying: expect.stringContaining("block") } });
});

test("phase changes, taps and new decisions preserve the cache prefix and update the live state", () => {
    const { human } = table();
    const forest = addTestCard(def("Forest"), human, human.battlefield);
    const menu = () => prepareOpenAIDecision(game, human.id, game.currentDecision(human).id).request;
    const initial = menu();
    expect(initial.input.map(m => m.role)).toEqual(["developer", "user"]);
    expect(initial.input[0].content[0].text).toContain("prefer passing with lands untapped");
    expect(JSON.stringify(initial.input[1])).not.toContain("prefer passing with lands untapped");
    expect(initial.prompt_cache_options).toEqual({ mode: "explicit", ttl: "30m" });
    expect(initial.input[1].content[0].prompt_cache_breakpoint.mode).toBe("explicit");

    forest.tapped = true;
    game.goToStep(StepIndex.SecondMain);
    game.requestOptionalChoice({ player: human, sourceName: "Test", prompt: "Act?", acceptLabel: "Yes", declineLabel: "No" }, () => {});
    const next = menu();
    expect(next.input[0]).toEqual(initial.input[0]);
    expect(next.input[1].content[0]).toEqual(initial.input[1].content[0]);
    const live = next.input[1].content[1].data;
    expect(live.observation.step).toBe(StepIndex.SecondMain);
    expect(live.observation.players[human.id].battlefieldState).toContainEqual(expect.objectContaining({ id: forest.id, tapped: true }));
    expect(live.decision.id).not.toBe(initial.input[1].content[1].data.decision.id);

    addTestCard(def("Giant Growth"), human, human.hand);
    expect(menu().input[1].content[0].text).toContain("Giant Growth");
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
    expect(targetQuestion.instructions).toMatch(/^Choose 1 target for Lightning Bolt\. Lightning Bolt deals 3 damage to any target\./);
    expect(targetQuestion.instructions).not.toMatch(/main phase|mana|pass priority/i);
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

test("target selection identifies the active ability on a card with several abilities", () => {
    Game.init();
    const player = game.addPlayer([]);
    game.addPlayer([]);
    addTestCard(def("Island"), player, player.battlefield);
    const ship = addTestCard(def("Pirate Ship"), player, player.battlefield);
    startMainPhase();
    const decision = game.currentDecision(player);
    if (decision.kind !== DecisionKind.Actions) throw new Error("Expected priority");
    const activate = decision.options.findIndex(o => o.source === ship.id && o.kind === ActionKind.Activate);
    expect(game.submitDecision(player, decision.id, activate)).toBe(true);
    const { instructions } = prepareOpenAIDecision(game, player.id, game.currentDecision(player).id, { mode: AIMode.Dynamic }).request.questions[0];
    expect(instructions).toMatch(/^Choose 1 target for Pirate Ship\. .*deals 1 damage to any target/);
    expect(instructions).not.toContain("sacrifice");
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
    const data = prepared.request.input[1].content[1].data;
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
    const previews = req.input[1].content[1].data.spellPaymentPreviews;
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
            return { answers: [{ type: "choice", name: q.name, choice: q.choices[0].value }], usage };
        });
    const status = vi.fn();
    const recordUsage = vi.fn();
    const controller = new DecisionsPlayer(game, ai.id, send, status, { recordUsage });
    const source = addTestCard(def("Hill Giant"), ai, ai.battlefield);
    const assignment = vi.fn();
    game.requestCombatDamageChoice({ player: ai, source, recipients: [source, ai], total: 3 }, false, () => true, assignment);
    const id = game.currentDecision(ai).id;
    await controller.tick();
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(1);
    expect(game.currentDecision(ai).id).toBe(id);
    expect(status).toHaveBeenLastCalledWith("API unavailable", true);
    expect(recordUsage).not.toHaveBeenCalled();
    controller.retry();
    await controller.tick();
    expect(assignment).toHaveBeenCalledWith([3, 0]);

    game.requestCombatDamageChoice({ player: ai, source, recipients: [source, ai], total: 3 }, false, a => a[0] === 2, assignment);
    await controller.tick();
    expect(send).toHaveBeenCalledTimes(2);
    expect(assignment).toHaveBeenLastCalledWith([2, 1]);
    expect(recordUsage).toHaveBeenCalledExactlyOnceWith(usage, DecisionModel.Luna);
});

test("a stale remote choice never acts for the next chooser", async () => {
    const { human, ai } = table();
    const finish = Promise.withResolvers<{ answers: []; usage: typeof usage }>();
    const recordUsage = vi.fn();
    const controller = new DecisionsPlayer(game, ai.id, () => finish.promise, vi.fn(), { recordUsage });
    game.requestOptionalChoice({ player: ai, sourceName: "Test", prompt: "Choose", acceptLabel: "Yes", declineLabel: "No" }, () => {});
    const waiting = controller.tick();
    const d = game.currentDecision(ai);
    if (d.kind !== DecisionKind.Options) throw new Error("Expected options");
    game.submitDecision(ai, d.id, 0);
    const next = game.currentDecision(human);
    finish.resolve({ answers: [], usage });
    await waiting;
    expect(game.currentDecision(human).id).toBe(next.id);
    expect(recordUsage).toHaveBeenCalledExactlyOnceWith(usage, DecisionModel.Luna);
});

async function relayDecision(request: unknown, send: typeof fetch, key = "test-key", origin = "http://localhost:5173", host = "localhost:5173") {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(request))]), {
        url: "/api/decisions", method: "POST", headers: { host, "content-type": "application/json", origin },
        socket: { remoteAddress: "127.0.0.1" },
    });
    const res = { writeHead: vi.fn(), end: vi.fn() };
    await decisionsMiddleware(() => key, send)(req as unknown as IncomingMessage, res as unknown as ServerResponse, vi.fn());
    return res;
}

test("the local relay supplies the server credential and returns the answers and token usage", async () => {
    const request = { model: "gpt-6-luna", prompt_cache_options: { mode: "explicit", ttl: "30m" }, input: ["Game board"], questions: [{ type: "choice" }] };
    const send = vi.fn<typeof fetch>(async () => Response.json({ model: "gpt-6-luna", answers: [], usage }));
    const invoke = async (key: string, origin = "http://localhost:5173", host = "localhost:5173") => {
        return relayDecision({ ...request, api: AIMode.Decisions }, send, key, origin, host);
    };
    expect((await invoke("")).writeHead).toHaveBeenCalledWith(503, expect.anything());
    expect((await invoke("test-key", "https://other.example")).writeHead).toHaveBeenCalledWith(403, expect.anything());
    expect((await invoke("test-key", "http://other.example", "other.example")).writeHead).toHaveBeenCalledWith(403, expect.anything());
    expect(send).not.toHaveBeenCalled();
    expect((await invoke("test-key")).end).toHaveBeenCalledWith(JSON.stringify({ answers: [], usage }));
    expect(JSON.parse(send.mock.lastCall[1].body as string)).toEqual(request);
    expect(send).toHaveBeenCalledWith("https://api.openai.com/v1/decisions", expect.objectContaining({
        method: "POST", headers: { Authorization: "Bearer test-key", "Content-Type": "application/json" },
    }));
});

test.each(Object.values(DecisionModel))("%s uses Responses and carries accepted explanations across decisions", async model => {
    const { ai } = table();
    const explain = vi.fn();
    const onScratchpadChange = vi.fn();
    const meter = vi.fn();
    const status = vi.fn();
    const replies = [
        { option: 2, reason: "Save the mana.", scratchpad: "Hold removal for their end step." }, { option: 99, reason: "Invalid move.", scratchpad: "Bad plan." },
        { option: 1, reason: "The opponent is tapped out.", scratchpad: null }, { option: 1, reason: "Press the advantage.", scratchpad: "" }, { option: 1, reason: "Develop the board.", scratchpad: null },
    ];
    const upstream = vi.fn<typeof fetch>(async (_url, init) => {
        const body = JSON.parse(init.body as string);
        expect(body.reasoning).toEqual({ effort: "medium" });
        expect(body.text.format).toMatchObject({ type: "json_schema", strict: true });
        expect(body.input.map((m: { role: string }) => m.role)).toEqual(["developer", "user", "developer"]);
        expect(body.input[0].content[0].text).toContain("prefer passing with lands untapped");
        expect(body.input[2].content).toContain("Act?");
        expect(body.input[2].content).toContain("2. Yes");
        expect(body.input[1].content[0].prompt_cache_breakpoint.mode).toBe("explicit");
        expect(body.input[1].content.every((p: { type: string }) => p.type === "input_text")).toBe(true);
        return Response.json({ status: "completed", usage, output: [
            { type: "reasoning" }, { type: "message", role: "assistant", phase: "commentary", content: [{ type: "output_text", text: "Considering the board." }] },
            { type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(replies.shift()) }] },
        ] });
    });
    const histories: DecisionExplanation[][] = [];
    const plans: string[] = [];
    const send = async (request: Request) => {
        const reply = await relayDecision(request, upstream);
        expect(reply.writeHead).toHaveBeenCalledWith(200, expect.anything());
        const body = JSON.parse(upstream.mock.lastCall[1].body as string);
        const data = JSON.parse(body.input[1].content[1].text);
        histories.push(data.previousChoices ?? []);
        plans.push(data.scratchpad);
        return JSON.parse(reply.end.mock.lastCall[0]);
    };
    const controller = new DecisionsPlayer(game, ai.id, send, status, {
        getMode: () => AIMode.Responses, getResponsesModel: () => model, onExplanation: explain, recordUsage: meter, onScratchpadChange,
    });
    const ask = () => game.requestOptionalChoice({ player: ai, sourceName: "Test", prompt: "Act?", acceptLabel: "Yes", declineLabel: "No" }, () => {});
    ask();
    await controller.tick();
    ask();
    await controller.tick();
    expect(status).toHaveBeenLastCalledWith(expect.stringContaining("unusable choice"), true);
    controller.retry();
    await controller.tick();
    ask();
    await controller.tick();

    expect(upstream.mock.calls.map(([url]) => url)).toEqual(Array(4).fill("https://api.openai.com/v1/responses"));
    expect(upstream.mock.calls.map(([, init]) => JSON.parse(init.body as string).model)).toEqual(Array(4).fill(model));
    expect(meter.mock.calls.map(([, billedModel]) => billedModel)).toEqual(Array(4).fill(model));
    const entries = explain.mock.calls.map(([entry]) => entry);
    expect(entries.map(entry => entry.reason)).toEqual(["Save the mana.", "The opponent is tapped out.", "Press the advantage."]);
    expect(histories).toEqual([[], [entries[0]], [entries[0]], entries.slice(0, 2)]);
    expect(onScratchpadChange.mock.calls).toEqual([["Hold removal for their end step."], [""]]);
    expect(entries[0]).toMatchObject({ step: "Main", source: "Test", prompt: "Act?", choice: "2. Yes" });

    ask();
    await new DecisionsPlayer(game, ai.id, send, status, { getMode: () => AIMode.Responses, getResponsesModel: () => model }).tick();
    expect(histories.at(-1)).toEqual([]);
    expect(plans).toEqual(["", ...Array(3).fill("Hold removal for their end step."), ""]);
});

test("Dynamic hands a choice to Responses once, retries Responses, and starts the next choice with Decisions", async () => {
    const { ai } = table();
    const meter = vi.fn();
    const explain = vi.fn();
    const picked = vi.fn();
    const status = vi.fn();
    const ask = () => game.requestOptionalChoice({ player: ai, sourceName: "Test", prompt: "Act?", acceptLabel: "Yes", declineLabel: "No" }, picked);
    let failResponses = true;
    const send = vi.fn(async (request: Request) => {
        const q = request.questions[0];
        const escalate = q.choices.find(c => c.value.endsWith(". Think harder"));
        if (request.model === DecisionModel.Sol && failResponses) {
            failResponses = false;
            throw new Error("Try again");
        }
        const choice = request.model === DecisionModel.Luna && !picked.mock.calls.length ? escalate : q.choices[0];
        return { answers: [{ type: "choice", name: q.name, choice: choice.value,
            reason: request.model === DecisionModel.Sol ? "Save the card." : undefined }], usage };
    });
    const controller = new DecisionsPlayer(game, ai.id, send, status, { getMode: () => AIMode.Dynamic, recordUsage: meter, onExplanation: explain });
    ask();
    const id = game.currentDecision(ai).id;
    await controller.tick();
    expect(game.currentDecision(ai).id).toBe(id);
    expect(picked).not.toHaveBeenCalled();
    await controller.tick();
    expect(status).toHaveBeenLastCalledWith("Try again", true);
    controller.retry();
    await controller.tick();
    expect(picked).toHaveBeenCalledOnce();
    expect(explain).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ reason: "Save the card." }));
    ask();
    await controller.tick();
    const requests = send.mock.calls.map(([request]) => request);
    expect(requests.map(r => r.model)).toEqual([DecisionModel.Luna, DecisionModel.Sol, DecisionModel.Sol, DecisionModel.Luna]);
    const [first, delegated, retry, next] = requests;
    const firstQuestion = first.questions[0];
    expect(firstQuestion.instructions).toContain(`Prefer "${firstQuestion.choices.at(-1).value}"`);
    expect(delegated.questions[0].instructions).toBe("Test — Act?");
    expect(firstQuestion.instructions.startsWith(delegated.questions[0].instructions)).toBe(true);
    expect(delegated.questions[0].choices).toEqual(firstQuestion.choices.slice(0, -1));
    expect(delegated.questions[0].name).toBe(firstQuestion.name);
    expect(delegated.input).toEqual(first.input);
    expect(retry).toEqual(delegated);
    expect(next.input[1].content[1].data.previousChoices).toEqual([explain.mock.calls[0][0]]);
    expect(meter.mock.calls.map(([, model]) => model)).toEqual([DecisionModel.Luna, DecisionModel.Sol, DecisionModel.Luna]);

    const source = addTestCard(def("Hill Giant"), ai, ai.battlefield);
    game.requestCombatDamageChoice({ player: ai, source, recipients: [source, ai], total: 3 }, false, a => a[0] === 2, picked);
    await controller.tick();
    expect(picked).toHaveBeenLastCalledWith([2, 1]);
    expect(send).toHaveBeenCalledTimes(4);
});

test("a stale Think harder reply never escalates the next decision", async () => {
    const { ai } = table();
    const ask = () => game.requestOptionalChoice({ player: ai, sourceName: "Test", prompt: "Act?", acceptLabel: "Yes", declineLabel: "No" }, () => {});
    const pending = Promise.withResolvers<Answers>();
    const send = vi.fn((_request: Request) => pending.promise);
    const controller = new DecisionsPlayer(game, ai.id, send, vi.fn(), { getMode: () => AIMode.Dynamic });
    ask();
    const waiting = controller.tick();
    const q = send.mock.lastCall[0].questions[0];
    expect(game.submitDecision(ai, game.currentDecision(ai).id, 0)).toBe(true);
    ask();
    pending.resolve({ answers: [{ type: "choice", name: q.name, choice: q.choices.at(-1).value }] });
    await waiting;
    await controller.tick();
    expect(send.mock.calls.map(([r]) => r.model)).toEqual([DecisionModel.Luna, DecisionModel.Luna]);
});

test("Dynamic lets Responses assign and confirm attackers and blockers, even after End my turn", async () => {
    Game.init();
    const attacker = game.addPlayer([]);
    const defender = game.addPlayer([]);
    addTestCard(def("Grizzly Bears"), attacker, attacker.battlefield);
    addTestCard(def("Forest"), attacker, attacker.battlefield);
    addTestCard(def("White Knight"), defender, defender.battlefield);
    startMainPhase();

    const send = vi.fn(async (request: Request) => {
        const q = request.questions[0];
        const choice = q.choices.find(c => c.value.includes("as an attacker") || c.value.includes("Block Grizzly Bears"))
            ?? q.choices.find(c => c.value.includes("Confirm declaration"))
            ?? q.choices.find(c => c.value.endsWith(". End my turn"))
            ?? q.choices[0];
        return { answers: [{ type: "choice", name: q.name, choice: choice.value }] };
    });
    const options = { getMode: (): typeof AIMode.Dynamic => AIMode.Dynamic };
    const attackAI = new DecisionsPlayer(game, attacker.id, send, vi.fn(), options);
    const blockAI = new DecisionsPlayer(game, defender.id, send, vi.fn(), options);

    await attackAI.tick();
    expect(game.priorityPlayer).toBe(defender);
    game.goToStep(StepIndex.DeclareAttackers);
    await attackAI.tick();
    await attackAI.tick();
    expect(game.declarationPlayer).toBeNull();
    game.goToStep(StepIndex.DeclareBlockers);
    expect(game.declarationPlayer).toBe(defender);
    await blockAI.tick();
    await blockAI.tick();
    expect(game.declarationPlayer).toBeNull();
    await attackAI.tick(); // Regular priority after blockers, still in the same step.
    const prompts = send.mock.calls.map(([r]) => r.questions[0].instructions);
    expect(prompts[1]).toMatch(/^Choose your attackers/);
    expect(prompts[3]).toMatch(/^Assign blockers/);
    expect(prompts[5]).not.toContain("Assign blockers");
    expect(send.mock.calls.map(([r]) => r.model)).toEqual([
        DecisionModel.Luna, DecisionModel.Sol, DecisionModel.Sol, DecisionModel.Sol, DecisionModel.Sol, DecisionModel.Luna,
    ]);
});

test("a creature without a legal attack does not send Dynamic to Responses", async () => {
    const { human } = table();
    addTestCard(def("Grizzly Bears"), human, human.battlefield); // Summoning sickness.
    game.goToStep(StepIndex.DeclareAttackers);
    const send = vi.fn(async (request: Request) => {
        const q = request.questions[0];
        return { answers: [{ type: "choice", name: q.name, choice: q.choices[0].value }] };
    });
    await new DecisionsPlayer(game, human.id, send, vi.fn(), { getMode: () => AIMode.Dynamic }).tick();
    expect(send.mock.calls.map(([r]) => r.model)).toEqual([DecisionModel.Luna]);
});

test("Responses uses Decisions for combat windows and damage, and can take back the same choice", async () => {
    const model = DecisionModel.Sol;
    const { human, ai } = table();
    game.infiniteMana = true;
    const bear = addTestCard(def("Grizzly Bears"), human, human.battlefield);
    addTestCard(def("Unsummon"), human, human.hand);
    const bolt = addTestCard(def("Lightning Bolt"), ai, ai.hand);
    const note = "Hold Unsummon until the opponent targets my Bears.";
    let askForHelp = true;
    const send = vi.fn(async (request: Request) => {
        const q = request.questions[0];
        const handoff = q.choices.find(c => c.value.endsWith(". Think harder"));
        const choice = handoff && askForHelp ? handoff : q.choices.find(c => c.value.includes("Pass priority")) ?? q.choices[0];
        if (choice === handoff) askForHelp = false;
        return { answers: [{ type: "choice", name: q.name, choice: choice.value,
            scratchpad: request.model === model ? note : undefined, reason: request.model === model ? "Hold mana." : undefined }], usage };
    });
    const controller = new DecisionsPlayer(game, human.id, send, vi.fn(), { getMode: () => AIMode.Responses, getResponsesModel: () => model });
    await controller.tick();
    const first = send.mock.lastCall[0];
    expect(first.model).toBe(model);
    expect(first.questions[0].choices.some(c => c.value.endsWith(". End my turn"))).toBe(true);
    expect(first.questions[0].choices.some(c => c.value.includes("opponent’s steps"))).toBe(false);
    game.goToStep(StepIndex.BeginningOfCombat);
    const id = game.currentDecision(human).id;
    await controller.tick();
    const cheap = send.mock.lastCall[0];
    expect(cheap.model).toBe(DecisionModel.Luna);
    expect(cheap.input[1].content[1].data.scratchpad).toBe(note);
    expect(game.currentDecision(human).id).toBe(id);
    await controller.tick();
    expect(send.mock.lastCall[0].model).toBe(model);
    expect(send.mock.lastCall[0].questions[0].name).toBe(cheap.questions[0].name);
    expect(game.priorityPlayer).toBe(ai);

    // A spell in the same combat step now opens a response window.
    expect(game.stack.spellCast(ai, bolt, [bear])).toBe(true);
    const priority = game.currentDecision(ai);
    if (priority.kind !== DecisionKind.Actions) throw new Error("Expected priority");
    game.submitDecision(ai, priority.id, priority.options.findIndex(o => o.kind === ActionKind.Pass));
    await controller.tick();
    expect(send.mock.lastCall[0].model).toBe(model);

    game.goToStep(StepIndex.EndOfCombat);
    await controller.tick();
    expect(send.mock.lastCall[0].model).toBe(DecisionModel.Luna);
    game.goToStep(StepIndex.SecondMain);
    await controller.tick();
    expect(send.mock.lastCall[0].model).toBe(model);
    const source = addTestCard(def("Hill Giant"), human, human.battlefield);
    game.requestCombatDamageChoice({ player: human, source, recipients: [source, ai], total: 3 }, false, () => true, () => {});
    await controller.tick();
    expect(send.mock.lastCall[0].model).toBe(DecisionModel.Luna);
    expect(send.mock.lastCall[0].questions[0].choices.at(-1).value).toContain("Think harder");
});

test("the AI evaluates its own redraw and bottom choice alongside the human", async () => {
    Game.init();
    const deck = (name: string) => Array<number>(12).fill(cardData.indexOf(def(name)));
    const human = game.addPlayer(deck("Mountain"));
    const ai = game.addPlayer(deck("Forest"));
    let calls = 0;
    const send = vi.fn(async (request: Request) => {
        const question = request.questions[0];
        const choice = question.choices[calls++ === 0 ? 1 : 0];
        return { answers: [{ type: "choice", name: question.name, choice: choice.value }] };
    });
    const opponent = new DecisionsPlayer(game, ai.id, send, vi.fn());
    game.startGame({ allowAutoSkip: true, mulligans: true });
    await opponent.tick();
    game.submitDecision(human, game.currentDecision(human).id, 1);
    await opponent.tick();
    game.submitDecision(human, game.currentDecision(human).id, 0);
    await opponent.tick();
    expect(send).toHaveBeenCalledTimes(3);
    game.submitDecision(human, game.currentDecision(human).id, [0]);
    expect(send).toHaveBeenCalledTimes(3);
    const requests = send.mock.calls.map(([request]) => request);
    for (const request of requests) {
        expect(request.questions[0].instructions).toMatch(/mana sources.*colors.*early spells/);
        expect(request.input[1].content[0].text).toContain("Forest");
        expect(JSON.stringify(request)).not.toContain("Mountain");
    }
    expect(requests[1].questions[0].choices[0].value).toContain("Keep 6");
    expect(requests[2].questions[0].instructions).toContain("bottom");
    expect(ai.hand.objects).toHaveLength(6);
    expect(game.currentStepIndex).not.toBe(StepIndex.OpeningHand);
});

test.each([false, true])("all bot opening requests overlap and stay private (bots only: %s)", async botsOnly => {
    Game.init();
    const seats = ["Plains", "Island", "Mountain", "Forest"].map(name =>
        game.addPlayer(Array(16).fill(cardData.indexOf(def(name)))));
    setHumanPlayer(botsOnly ? null : seats[0]);
    game.startGame({ allowAutoSkip: false, mulligans: true });
    const bots = botsOnly ? seats : seats.slice(1);
    const release: (() => void)[] = [];
    const send = vi.fn(async (request: Request) => {
        await new Promise<void>(resolve => release.push(resolve));
        const q = request.questions[0];
        return { answers: [{ type: "choice", name: q.name, choice: q.choices[0].value }] };
    });
    const controllers = bots.map(player => new DecisionsPlayer(game, player.id, send, vi.fn()));
    const ticks = controllers.map(controller => controller.tick());
    await Promise.all(controllers.map(controller => controller.tick()));
    expect(send).toHaveBeenCalledTimes(bots.length);
    expect(viewingPlayer()).toBe(botsOnly ? null : seats[0]);
    for (const [i, player] of bots.entries()) {
        const zones: { id: number; hand?: { name: string }[] }[] = JSON.parse(send.mock.calls[i][0].input[1].content[0].text).cardZones;
        expect(zones.filter(zone => zone.hand).map(zone => zone.id)).toEqual([player.id]);
        expect(zones[player.id].hand.map(card => card.name)).toEqual(player.hand.objects.map(card => card.name));
    }
    const first = game.currentDecision(seats[0]).id;
    for (let i = bots.length - 1; i >= 0; i--) {
        release[i]();
        await ticks[i];
    }
    if (!botsOnly) {
        expect(game.currentStepIndex).toBe(StepIndex.OpeningHand);
        expect(game.submitDecision(seats[0], first, 0)).toBe(true);
    } else {
        expect(actionMenu()).toBeUndefined();
    }
    expect(game.currentStepIndex).toBe(StepIndex.Untap);
});

test("four bots finish a match while the spectator has no active seat", async () => {
    Game.init();
    const land = cardData.indexOf(def("Forest"));
    const seats = ["Maya", "Felix", "Nora", "Theo"].map((name, i) => game.addPlayer(Array(7 + i).fill(land), name));
    setHumanPlayer(null);
    const send = async (request: Request) => {
        const q = request.questions[0];
        const choice = q.choices.find(option => option.value.includes("Pass priority")) ?? q.choices[0];
        return { answers: [{ type: "choice", name: q.name, choice: choice.value }] };
    };
    const bots = seats.map(seat => new DecisionsPlayer(game, seat.id, send, vi.fn()));
    game.startGame({ allowAutoSkip: true, mulligans: true });
    for (let frame = 0; frame < 200 && !game.isOver; frame++) {
        expect(actionMenu()).toBeUndefined();
        await Promise.all(bots.map(bot => bot.tick()));
    }
    expect(game.isOver).toBe(true);
    expect(game.remainingPlayers).toEqual([seats[3]]);
});

test.each(["Lightning Bolt", "Prodigal Sorcerer", "Grizzly Bears"])(
    "%s waits for its target arrow before committing the bot choice", async name => {
        Game.init();
        const seats = ["Maya", "Felix", "Nora", "Theo"].map(player => game.addPlayer(BASIC_DECK, player));
        const [bot, , defender] = seats;
        setHumanPlayer(null);
        const attacking = name === "Grizzly Bears";
        const source = addTestCard(def(name), bot, name === "Lightning Bolt" ? bot.hand : bot.battlefield);
        game.infiniteMana = true;
        startMainPhase();
        if (attacking) game.goToStep(StepIndex.DeclareAttackers);
        else playerActionManager.getCardActions(source, bot)[0].perform(bot);
        const wait = Promise.withResolvers<void>();
        const preview = vi.fn(() => wait.promise);
        const send = vi.fn(async (request: Request) => {
            const q = request.questions[0];
            return { answers: [{ type: "choice", name: q.name, choice: q.choices.find(c => c.value.includes(defender.name)).value }] };
        });
        const controller = new DecisionsPlayer(game, bot.id, send, vi.fn(), { previewTargets: preview });
        const id = game.currentDecision(bot).id;
        const playing = controller.tick();
        await Promise.resolve();
        expect(preview).toHaveBeenCalledExactlyOnceWith(source, [defender]);
        expect(game.currentDecision(bot).id).toBe(id);
        await controller.tick();
        expect(send).toHaveBeenCalledOnce();
        wait.resolve();
        await playing;
        expect(game.currentDecision(bot)?.id).not.toBe(id);
        if (attacking) expect([...CombatManager.attackingCreatures]).toEqual([[source, defender]]);
        else expect(game.stack.objects.at(-1).targets).toEqual([defender]);
    });
