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
import { DraftDecisionKind } from "./draftProtocol.mjs";
import { DecisionsPlayer } from "./decisionsPlayer";
import { prepareOpenAIDecision,prepareTurnPlan } from "./openaiDecisions";
import { assignBotPersonalities } from "./botPersonalities";
import { TableChatWindow,type TableChatContext,type TableChatDraft } from "./tableChatProtocol.mjs";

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
    const { you } = payload.input[1].content[0].data.observation;
    const visible = you.battlefieldState.find(card => card.id === knight.id);
    expect(visible.keywordReminders).toMatchObject({
        "First strike": expect.stringContaining("combat damage"), "Protection from white": expect.stringContaining("targeted"),
    });
    expect(JSON.stringify(payload)).not.toMatch(/Test advice|Serra Angel|Vigilance/);

    game.requestOptionalChoice({ player: ai, sourceName: "Test", prompt: "Act?", acceptLabel: "Yes", declineLabel: "No" }, () => {});
    const ownView = prepareOpenAIDecision(game, ai.id, game.currentDecision(ai).id).request;
    expect(ownView.input[1].content[0].data.observation.you.hand[0]).toMatchObject({ aiTips: [tip], keywordReminders: { Flying: expect.stringContaining("block") } });
});

test("Mana Vault's upkeep hint is visible before choosing whether to tap it", () => {
    const { ai } = table();
    const vault = addTestCard(def("Mana Vault"), ai, ai.battlefield);
    game.goToStep(StepIndex.Upkeep);

    const decision = game.currentDecision(ai);
    expect(decision?.kind).toBe(DecisionKind.Actions);
    const { request } = prepareOpenAIDecision(game, ai.id, decision.id);
    const [live] = request.input[1].content;
    expect(live.data.observation.you.battlefieldState).toContainEqual(expect.objectContaining({
        id: vault.id, name: "Mana Vault", tapped: false, aiTips: [expect.stringContaining("leave it untapped and decline the {4} payment")],
    }));
    expect(request.questions[0].choices.some(choice => choice.value.includes("Mana Vault: {T}: Add"))).toBe(true);
});

test("phase changes and taps update the visible cards in one compact game snapshot", () => {
    const { human, ai } = table();
    const forest = addTestCard(def("Forest"), human, human.battlefield);
    const bears = addTestCard(def("Grizzly Bears"), ai, ai.battlefield);
    const graveyard = addTestCard(def("Giant Growth"), ai, ai.graveyard);
    addTestCard(def("Field of Dreams"), ai, ai.battlefield);
    const revealed = addTestCard(def("Lightning Bolt"), ai, ai.library);
    const threatAssessment = { turn: game.turnNumber, players: { [human.id]: 0, [ai.id]: 50 }, permanents: { [bears.id]: 33 } };
    const menu = () => prepareOpenAIDecision(game, human.id, game.currentDecision(human).id, { threatAssessment }).request;
    const initial = menu();
    expect(initial.input.map(m => m.role)).toEqual(["developer", "user"]);
    expect(initial.input[0].content[0].text).toContain("prefer passing with lands untapped");
    expect(JSON.stringify(initial.input[1])).not.toContain("prefer passing with lands untapped");
    expect(initial.input[1].content).toHaveLength(1);
    const before = initial.input[1].content[0].data;
    expect(before).not.toHaveProperty("decision");
    expect(before).not.toHaveProperty("threatAssessment");
    expect(before.observation).not.toHaveProperty("exile");
    expect(before.observation).not.toHaveProperty("stack");
    expect(before.observation).not.toHaveProperty("players");
    expect(before.observation.you).toMatchObject({ id: human.id, threatScore: 0, handSize: 0, battlefieldState: [
        { id: forest.id, name: "Forest", tapped: false, rules: ["{T}: Add {G}."] },
    ] });
    expect(before.observation.you).not.toHaveProperty("hand");
    expect(before.observation.you).not.toHaveProperty("counters");
    expect(before.observation.opponents[0]).toMatchObject({ id: ai.id, threatScore: 50,
        battlefieldState: expect.arrayContaining([expect.objectContaining({ id: bears.id, name: "Grizzly Bears", threatScore: 33 })]),
        graveyard: [{ id: graveyard.id, name: "Giant Growth" }], libraryTop: { id: revealed.id, name: "Lightning Bolt" },
    });
    expect(initial.questions[0].choices).toContainEqual({ value: `2. Forest: {T}: Add {G} (#${forest.id})`, description: undefined });
    expect(JSON.stringify(initial)).not.toContain("saltScore");

    forest.tapped = true;
    game.goToStep(StepIndex.SecondMain);
    game.requestOptionalChoice({ player: human, sourceName: "Test", prompt: "Act?", acceptLabel: "Yes", declineLabel: "No" }, () => {});
    const next = menu();
    expect(next.input[0]).toEqual(initial.input[0]);
    const live = next.input[1].content[0].data;
    expect(live.observation.step).toBe(StepIndex.SecondMain);
    expect(live.observation.you.battlefieldState).toContainEqual(expect.objectContaining({ id: forest.id, tapped: true }));
    expect(next.questions[0].name).not.toBe(initial.questions[0].name);

    addTestCard(def("Giant Growth"), human, human.hand);
    expect(menu().input[1].content[0].data.observation.you.hand[0].name).toBe("Giant Growth");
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
    const data = prepared.request.input[1].content[0].data;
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
    const previews = req.input[1].content[0].data.spellPaymentPreviews;
    expect(previews.find(p => p.spell.id === spell.id)).toMatchObject({ totalManaLeft: 0 });
    expect(previews.find(p => p.spell.id === spell.id)).not.toHaveProperty("affordableInstants");
    expect(previews.find(p => p.spell.id === short.id)).toMatchObject({
        totalManaLeft: 1, floatingMana: "{C}", affordableInstants: ["One generic response"],
    });
    expect(previews.find(p => p.spell.id === short.id)).not.toHaveProperty("affordableAfterManaEmpties");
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

async function relayDecision(request: unknown, send: typeof fetch, key = "test-key",
    origin = "http://localhost:5173", host = "localhost:5173", url = "/api/decisions") {
    const req = Object.assign(Readable.from([Buffer.from(JSON.stringify(request))]), {
        url, method: "POST", headers: { host, "content-type": "application/json", origin },
        socket: { remoteAddress: "127.0.0.1" },
    });
    const res = { writeHead: vi.fn(), end: vi.fn() };
    await decisionsMiddleware(() => key, send)(req as unknown as IncomingMessage, res as unknown as ServerResponse, vi.fn());
    return res;
}

test("the local relay supplies the server credential and returns the answers and token usage", async () => {
    const request = { model: "gpt-6-luna", input: ["Game board"], questions: [{ type: "choice" }] };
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

test("the Decisions relay preserves one readable snapshot when it exceeds the structured value limit", async () => {
    const send = vi.fn<typeof fetch>(async () => Response.json({ answers: [] }));
    const you = { id: 0, threatScore: 0, battlefieldState: Array.from({ length: 3400 }, (_, id) => ({
        id, name: "Soldier", tapped: false, saltScore: 0.25, rules: [] as string[], attachedTo: null as number | null,
    })) };
    const request = { api: AIMode.Decisions, model: DecisionModel.Luna, questions: [{ type: "choice" }],
        input: [{ role: "user", content: [{ type: "input_json", data: { observation: { you } } }] }] };
    expect((await relayDecision(request, send)).writeHead).toHaveBeenCalledWith(200, expect.anything());
    const [snapshot] = JSON.parse(send.mock.lastCall[1].body as string).input[0].content;
    expect(snapshot.type).toBe("input_text");
    const player = JSON.parse(snapshot.text).observation.you;
    expect(player.threatScore).toBe(0);
    expect(player.battlefieldState).toHaveLength(3400);
    expect(player.battlefieldState[3399]).toEqual({ id: 3399, name: "Soldier", tapped: false });
});

test.each([DraftDecisionKind.Pick, DraftDecisionKind.Build])("the draft relay sends a private %s request to Responses", async kind => {
    const plan = { archetype: "Midrange", colours: ["G"], strategy: "Start with Grizzly Bears and pick up removal." };
    const answer = kind === DraftDecisionKind.Pick ? { id: 2, ...plan, strategy: "Protect Grizzly Bears with Giant Growth." }
        : { cards: [1], basicLands: [0, 0, 0, 0, 39], guidance: "Green midrange" };
    const send = vi.fn<typeof fetch>(async () => Response.json({ status: "completed", usage,
        output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(answer) }] }],
    }));
    const pool = [{ id: 1, name: "Grizzly Bears" }];
    const pack = [{ id: 2, name: "Giant Growth" }, { id: 3, name: "Fireball" }];
    const manaCurve = [0, 0, 1, 0, 0, 0, 0, 0];
    const request = { model: DecisionModel.Luna, kind, pool: [{ ...pool[0], saltScore: 0.9 }], pack, plan, manaCurve,
        opponentPool: [{ name: "Black Lotus" }] };
    const result = await relayDecision(request, send, undefined, undefined, undefined, "/api/draft");
    expect(result.end).toHaveBeenCalledWith(JSON.stringify({ answer, usage }));
    expect(send.mock.lastCall[0]).toBe("https://api.openai.com/v1/responses");
    const body = JSON.parse(send.mock.lastCall[1].body as string);
    expect(body).toMatchObject({ model: DecisionModel.Luna, store: false });
    expect(body.input[0].content).toContain(kind === DraftDecisionKind.Pick ? "provisional archetype" : "40-card Limited deck");
    expect(body.input[0].content).toContain("even if you drafted none");
    expect(body.input[0].content).toContain("manaCurve array counts nonland cards");
    expect(JSON.parse(body.input[1].content)).toEqual(kind === DraftDecisionKind.Pick ? { pool, pack, plan, manaCurve } : { pool, plan, manaCurve });
    expect(body.text.format).toMatchObject({ strict: true, name: `draft_${kind}` });
    if (kind === DraftDecisionKind.Pick) {
        expect(body.input[0].content).toContain("Take an ordinary basic land only when it is forced or every other card is less useful.");
        expect(body.text.format.schema.required).toContain("strategy");
    }
});

test("the full bot roster has one permanent name per personality", () => {
    const seats = Array.from({ length: 11 }, (_, seat) => seat);
    const roster = () => new Map([...assignBotPersonalities(seats).values()].map(({ name, role }) => [role, name]));
    const first = roster();
    expect(first.size).toBe(seats.length);
    expect(new Set(first.values()).size).toBe(seats.length);
    expect(roster()).toEqual(first);
});

test("the local table chat relay keeps replies structured and sends the current exchange", async () => {
    const offer = { id: 1, seat: 1, name: "Lina", recipient: 0, text: "Spare me and I'll spare your Taskmaster.", turn: 4, step: "Declare attackers" };
    const draft = { text: "Deal, through the end of my next turn.", recipient: 1, wantsReply: false, remember: true };
    const context: TableChatContext = { recent: [offer], exchange: [offer], remembered: [], publicPlays: [] };
    const data = {
        decisionSeat: 0,
        speaker: { seat: 0, name: "Jules", role: "Opportunist", guidance: "Pitch tactical deals." },
        recipients: [1], board: { players: [{ id: 0, name: "Jules", threatScore: 70 }] }, privateView: {
            notes: { scratchpad: "Save removal for Iris.", recentExplanations: [
                { turn: 3, step: "End", choice: "Pass priority", reason: "Wait for Iris to tap out." },
            ] },
        }, context, replyTo: offer,
    };
    const request = { ...data, model: DecisionModel.Sol, window: TableChatWindow.Combat };
    const upstream = (answer: object) => vi.fn<typeof fetch>(async () => Response.json({
        status: "completed", usage, output: [{ type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify(answer) }] }],
    }));
    const invoke = (send: typeof fetch, data: object = request) => relayDecision(data, send, undefined, undefined, undefined, "/api/table-chat");

    const send = upstream(draft);
    expect((await invoke(send)).end).toHaveBeenCalledWith(JSON.stringify({ ...draft, usage }));
    const body = JSON.parse(send.mock.lastCall[1].body as string);
    expect(body).toMatchObject({ store: false, text: { format: { strict: true, name: "table_chat",
        schema: { properties: { recipient: { enum: [1, null] } }, required: ["text", "recipient", "wantsReply", "remember"] },
    } } });
    expect(body.input[0].content).toContain("Answer replyTo directly");
    expect(body.input[0].content).toContain("Keep your hand, legal menu, scratchpad, and decision notes private");
    expect(body.input[0].content).toContain("Keep hand hints and bluffs generic");
    expect(body.input[0].content).toContain("Avoid card names, exact quantities, costs, and identifying rules text");
    expect(body.input[0].content).toContain("Name public cards when discussing the board");
    expect(JSON.parse(body.input[1].content)).toEqual({ ...data, context: { recent: [offer], exchange: [offer] } });

    expect((await invoke(upstream({ ...draft, recipient: 3 }))).writeHead).toHaveBeenCalledWith(502, expect.anything());
    const silence: TableChatDraft = { text: null, recipient: null, wantsReply: false, remember: false };
    expect((await invoke(upstream(silence))).end).toHaveBeenCalledWith(JSON.stringify({ ...silence, usage }));
    send.mockClear();
    expect((await invoke(send, { ...request, decision: { chooser: 1 } })).writeHead).toHaveBeenCalledWith(400, expect.anything());
    expect(send).not.toHaveBeenCalled();
});

test.each(Object.values(DecisionModel))("%s uses Responses and carries deck guidance and accepted explanations across decisions", async model => {
    const { ai } = table();
    const deckGuidance = "Build an air force with Serra Angel and save removal for opposing flyers.";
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
        expect(body.input[1].content).toHaveLength(1);
        expect(body.text.format.schema.required).toContain("scratchpad");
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
        const data = JSON.parse(body.input[1].content[0].text);
        histories.push(data.previousChoices ?? []);
        plans.push(data.scratchpad);
        return JSON.parse(reply.end.mock.lastCall[0]);
    };
    const controller = new DecisionsPlayer(game, ai.id, send, status, {
        getMode: () => AIMode.Responses, getResponsesModel: () => model, onExplanation: explain, recordUsage: meter, onScratchpadChange,
        deckGuidance,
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
    for (const [, init] of upstream.mock.calls)
        expect(JSON.parse(init.body as string).input[0].content[0].text).toContain(deckGuidance);
    expect(meter.mock.calls.map(([, billedModel]) => billedModel)).toEqual(Array(4).fill(model));
    const entries = explain.mock.calls.map(([entry]) => entry);
    expect(entries.map(entry => entry.reason)).toEqual(["Save the mana.", "The opponent is tapped out.", "Press the advantage."]);
    expect(histories).toEqual([[], [entries[0]], [entries[0]], entries.slice(0, 2)]);
    expect(onScratchpadChange.mock.calls).toEqual([["Hold removal for their end step."], [""]]);
    expect(entries[0]).toMatchObject({ step: "Main", source: "Test", prompt: "Act?", choice: "2. Yes" });

    ask();
    await new DecisionsPlayer(game, ai.id, send, status, { getMode: () => AIMode.Responses, getResponsesModel: () => model }).tick();
    expect(JSON.parse(upstream.mock.lastCall[1].body as string).input[0].content[0].text).not.toContain(deckGuidance);
    expect(histories.at(-1)).toEqual([]);
    expect(plans).toEqual([undefined, ...Array(3).fill("Hold removal for their end step."), undefined]);
});

test.each([2, 4])("Dynamic plans at the first post-draw action window with %i players and uses Decisions for choices", async count => {
    Game.init();
    const ai = game.addPlayer(Array(12).fill(cardData.indexOf(def("Forest"))));
    for (let i = 1; i < count; i++) game.addPlayer(Array(12).fill(cardData.indexOf(def("Mountain"))));
    const note = "Play a Forest in main and hold up a blocker.";
    const sendTurnPlan = vi.fn(async (_request: ReturnType<typeof prepareTurnPlan>) => ({ scratchpad: note, usage }));
    const send = vi.fn(async (request: Request) => {
        const q = request.questions[0];
        const choice = q.choices.find(choice => choice.value.includes("Pass priority")) ?? q.choices[0];
        return { answers: [{ type: "choice", name: q.name, choice: choice.value }] };
    });
    const onScratchpadChange = vi.fn();
    const recordUsage = vi.fn();
    const controller = new DecisionsPlayer(game, ai.id, send, vi.fn(), {
        getMode: () => AIMode.Dynamic, sendTurnPlan, onScratchpadChange, recordUsage,
    });
    game.startGame({ allowAutoSkip: true, holdPriority: player => player === ai && controller.holdDrawPriority() });
    expect(game.currentStepIndex).toBe(count === 4 ? StepIndex.Draw : StepIndex.Main);
    await controller.tick();
    const [plan] = sendTurnPlan.mock.lastCall;
    expect(plan.api).toBe(AIMode.Responses);
    expect(plan.model).toBe(DecisionModel.Luna);
    const { you, opponents } = plan.input[1].content[0].data.observation;
    expect(you.id).toBe(ai.id);
    expect(you.hand).toHaveLength(count === 4 ? 8 : 7);
    expect(opponents).toHaveLength(count - 1);
    expect(JSON.stringify(plan)).not.toContain("Mountain");
    expect(onScratchpadChange).toHaveBeenCalledExactlyOnceWith(note);
    expect(recordUsage).toHaveBeenCalledWith(usage, DecisionModel.Luna);

    const picked = vi.fn();
    game.requestOptionalChoice({ player: ai, sourceName: "Test", prompt: "Act?", acceptLabel: "Yes", declineLabel: "No" }, picked);
    await controller.tick();
    expect(sendTurnPlan).toHaveBeenCalledOnce();
    expect(picked).toHaveBeenCalledOnce();
    for (const [request] of send.mock.calls) {
        expect(request.api).toBe(AIMode.Decisions);
        expect(request.input[1].content[0].data.scratchpad).toBe(note);
        expect(request.questions[0].choices.some(choice => choice.value.includes("Think harder"))).toBe(false);
    }
});

test("the turn planning relay requests only a scratchpad from Responses", async () => {
    const { human } = table();
    const scratchpad = "Protect Grizzly Bears with Giant Growth.";
    const send = vi.fn<typeof fetch>(async () => Response.json({ status: "completed", output: [
        { type: "message", role: "assistant", content: [{ type: "output_text", text: JSON.stringify({ scratchpad }) }] },
    ], usage }));
    const res = await relayDecision(prepareTurnPlan(game, human.id, {}), send);
    expect(send.mock.lastCall[0]).toBe("https://api.openai.com/v1/responses");
    const body = JSON.parse(send.mock.lastCall[1].body as string);
    expect(body.text.format.schema.required).toEqual(["scratchpad"]);
    expect(res.end).toHaveBeenCalledWith(JSON.stringify({ scratchpad, usage }));
});

test("pausing a bot holds its in-flight reply until resume", async () => {
    const { ai } = table();
    const pending = Promise.withResolvers<Answers>();
    const pause = Promise.withResolvers<void>();
    let paused = false;
    const send = vi.fn((_request: Request) => pending.promise);
    const picked = vi.fn();
    const controller = new DecisionsPlayer(game, ai.id, send, vi.fn(), { waitForResume: () => paused ? pause.promise : undefined });
    game.requestOptionalChoice({ player: ai, sourceName: "Test", prompt: "Act?", acceptLabel: "Yes", declineLabel: "No" }, picked);
    const waiting = controller.tick();
    const q = send.mock.lastCall[0].questions[0];
    paused = true;
    pending.resolve({ answers: [{ type: "choice", name: q.name, choice: q.choices[0].value }] });
    await controller.tick();
    expect(picked).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledOnce();
    paused = false;
    pause.resolve();
    await waiting;
    expect(picked).toHaveBeenCalledOnce();
});

test("Dynamic confirms multiple attackers and blockers in one Decisions request per seat and skips targeting previews", async () => {
    Game.init();
    const attacker = game.addPlayer([]);
    const defender = game.addPlayer([]);
    const attackers = ["Grizzly Bears", "Hill Giant"].map(name => addTestCard(def(name), attacker, attacker.battlefield));
    addTestCard(def("Forest"), attacker, attacker.battlefield);
    const blockers = ["White Knight", "Black Knight"].map(name => addTestCard(def(name), defender, defender.battlefield));
    startMainPhase();

    const send = vi.fn(async (request: Request) => {
        const q = request.questions[0];
        const choice = q.choices.find(c => c.value.includes("Grizzly Bears") && c.value.includes("Hill Giant") && c.value.endsWith(" and confirm"))
            ?? q.choices.find(c => c.value.endsWith(". End my turn"))
            ?? q.choices[0];
        return { answers: [{ type: "choice", name: q.name, choice: choice.value }] };
    });
    const previewTargets = vi.fn(async () => {});
    const options = { getMode: (): typeof AIMode.Dynamic => AIMode.Dynamic, previewTargets,
        sendTurnPlan: async () => ({ scratchpad: "Attack with both creatures." }) };
    const attackAI = new DecisionsPlayer(game, attacker.id, send, vi.fn(), options);
    const blockAI = new DecisionsPlayer(game, defender.id, send, vi.fn(), options);

    await attackAI.tick();
    expect(game.priorityPlayer).toBe(defender);
    game.goToStep(StepIndex.DeclareAttackers);
    await attackAI.tick();
    expect(game.declarationPlayer).toBeNull();
    expect([...CombatManager.attackingCreatures]).toEqual(attackers.map(creature => [creature, defender]));
    game.goToStep(StepIndex.DeclareBlockers);
    expect(game.declarationPlayer).toBe(defender);
    const decision = game.currentDecision(defender);
    if (decision.kind !== DecisionKind.Actions) throw new Error("Expected blocker declaration");
    const doubleBlock = decision.options.flatMap((option, index) =>
        option.kind === ActionKind.Block && option.source === blockers[0].id ? [index] : []);
    expect(doubleBlock).toHaveLength(2);
    expect(game.submitDecision(defender, decision.id, { combat: doubleBlock })).toBe(false);
    expect(CombatManager.blockingCreatures.size).toBe(0);
    await blockAI.tick();
    expect(game.declarationPlayer).toBeNull();
    expect([...CombatManager.blockRelationships()]).toEqual(blockers.map((creature, index) => [creature, attackers[index]]));
    expect(previewTargets).not.toHaveBeenCalled();
    await attackAI.tick(); // Regular priority after blockers, still in the same step.
    const prompts = send.mock.calls.map(([r]) => r.questions[0].instructions);
    expect(prompts[1]).toMatch(/^Choose your attackers/);
    expect(prompts[2]).toMatch(/^Assign blockers/);
    expect(prompts[3]).not.toContain("Assign blockers");
    expect(send.mock.calls.map(([r]) => r.model)).toEqual([
        DecisionModel.Luna, DecisionModel.Luna, DecisionModel.Luna, DecisionModel.Luna,
    ]);
});

test("a forced attack confirmation in Dynamic needs no Decisions request", async () => {
    const { human } = table();
    addTestCard(def("Grizzly Bears"), human, human.battlefield); // Summoning sickness.
    game.goToStep(StepIndex.DeclareAttackers);
    const send = vi.fn(async (request: Request) => {
        const q = request.questions[0];
        return { answers: [{ type: "choice", name: q.name, choice: q.choices[0].value }] };
    });
    await new DecisionsPlayer(game, human.id, send, vi.fn(), {
        getMode: () => AIMode.Dynamic, sendTurnPlan: async () => ({ scratchpad: "Pass combat." }),
    }).tick();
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
    expect(cheap.input[1].content[0].data.scratchpad).toBe(note);
    expect(cheap.questions[0].instructions).toContain("Check the scratchpad first and follow any plan that still applies");
    expect(cheap.questions[0].instructions).toContain("pass when the plan calls for waiting");
    expect(cheap.questions[0].instructions).toContain("the scratchpad leaves a difficult decision unresolved");
    expect(game.currentDecision(human).id).toBe(id);
    await controller.tick();
    expect(send.mock.lastCall[0].model).toBe(model);
    expect(send.mock.lastCall[0].questions[0].name).toBe(cheap.questions[0].name);
    expect(send.mock.lastCall[0].questions[0].instructions).not.toContain("Check the scratchpad first");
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
        expect(request.input[1].content[0].data.observation.you.hand).toContainEqual(expect.objectContaining({ name: "Forest" }));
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
        const { you, opponents } = send.mock.calls[i][0].input[1].content[0].data.observation;
        expect(you.id).toBe(player.id);
        expect(you.hand.map(card => card.name)).toEqual(player.hand.objects.map(card => card.name));
        expect(opponents.map(opponent => opponent.id)).toEqual(seats.filter(seat => seat !== player).map(seat => seat.id));
        expect(opponents.every(opponent => opponent.hand === undefined)).toBe(true);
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

test.each(["Lightning Bolt", "Prodigal Sorcerer"])(
    "%s waits for its target arrow before committing the bot choice", async name => {
        Game.init();
        const seats = ["Maya", "Felix", "Nora", "Theo"].map(player => game.addPlayer(BASIC_DECK, player));
        const [bot, , defender] = seats;
        setHumanPlayer(null);
        const source = addTestCard(def(name), bot, name === "Lightning Bolt" ? bot.hand : bot.battlefield);
        game.infiniteMana = true;
        startMainPhase();
        playerActionManager.getCardActions(source, bot)[0].perform(bot);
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
        expect(game.stack.objects.at(-1).targets).toEqual([defender]);
    });
