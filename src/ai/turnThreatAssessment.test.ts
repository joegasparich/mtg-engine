import Game,{ game } from "@engine/Game";
import { GameEvent_GoToNextTurn } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import { addTestCard,BASIC_DECK,startMainPhase } from "@engine/tests/testData";
import { callModel,ModelRoute } from "../../server/modelService.mjs";
import { cardData,tokenDefinitions } from "~/index";
import { AIMode,DecisionRequestKind } from "./decisionModel.mjs";
import { DecisionsPlayer } from "./decisionsPlayer";
import type { ThreatAssessmentRequest,ThreatAssessmentResponse } from "./threatProtocol.mjs";
import { TurnThreatAssessment } from "./turnThreatAssessment";

const def = (name: string) => cardData.find(card => card.name === name);

test("the catalogue records EDHREC salt, with null for cards without a published score", () => {
    for (const card of [...cardData, ...Object.values(tokenDefinitions)]) {
        expect(card.saltScore === null || Number.isFinite(card.saltScore) && card.saltScore >= 0 && card.saltScore <= 4).toBe(true);
    }
    expect(def("Stasis").saltScore).toBe(3.05);
    expect(def("Black Lotus").saltScore).toBeNull();
});

test("turn-start ratings use a public snapshot and include nonbasic lands and face-down permanents", async () => {
    Game.init();
    const human = game.addPlayer(BASIC_DECK);
    const bot = game.addPlayer(BASIC_DECK);
    const basic = addTestCard(def("Forest"), human, human.battlefield);
    const dual = addTestCard(def("Bayou"), human, human.battlefield);
    const disguised = addTestCard(def("Serra Angel"), bot, bot.battlefield);
    disguised.faceDown = true;
    dual.tapped = true;
    addTestCard(def("Lightning Bolt"), bot, bot.hand);
    const send = vi.fn(async (request: ThreatAssessmentRequest) => ({
        answers: request.questions.filter(question => question.name !== `permanents_${disguised.id}`)
            .reverse().map(({ name }) => ({ type: "score", name, score: name === `players_${human.id}` ? 0 : 2.5 })),
    }));
    const threats = new TurnThreatAssessment(game, send);
    expect(threats.current()).toBeUndefined();
    startMainPhase();
    const [assessment, shared] = await Promise.all([threats.current(), threats.current()]);
    expect(send).toHaveBeenCalledOnce();
    expect(shared).toBe(assessment);
    expect(threats.latest).toBe(assessment);
    expect(assessment).toEqual({ turn: 0, players: { [human.id]: 0, [bot.id]: 63 },
        permanents: { [dual.id]: 63, [disguised.id]: null } });
    const [request] = send.mock.lastCall;
    expect(request.kind).toBe(DecisionRequestKind.ThreatAssessment);
    const snapshot = JSON.parse(request.input) as ReturnType<Game["observe"]>;
    expect(snapshot.players[human.id].battlefield).toContainEqual(expect.objectContaining({ id: dual.id, tapped: true, saltScore: def("Bayou").saltScore }));
    expect(snapshot.players[human.id].battlefield).toContainEqual(expect.objectContaining({ id: basic.id }));
    expect(snapshot.players.every(player => !player.hand)).toBe(true);
    expect(request.input).not.toMatch(/Serra Angel|Lightning Bolt/);
    expect(snapshot.players[bot.id].battlefield.find(card => card.id === disguised.id).saltScore).toBeUndefined();
    expect(dual.tapped).toBe(false);
});

test("the new turn cancels an older assessment and rejects a late result", async () => {
    Game.init();
    game.addPlayer(BASIC_DECK);
    game.addPlayer(BASIC_DECK);
    const late = Promise.withResolvers<ThreatAssessmentResponse>();
    const send = vi.fn<(_: ThreatAssessmentRequest, signal: AbortSignal) => Promise<ThreatAssessmentResponse>>()
        .mockReturnValueOnce(late.promise).mockResolvedValue({ answers: [] });
    const threats = new TurnThreatAssessment(game, send);
    startMainPhase();
    const old = threats.current();
    await Promise.resolve();
    gameEventManager.addEvent(new GameEvent_GoToNextTurn());
    expect(send.mock.calls[0][1].aborted).toBe(true);
    expect((await threats.current()).turn).toBe(1);
    late.resolve({ answers: [{ type: "score", name: "players_0", score: 4 }] });
    expect(await old).toBeUndefined();
    expect(threats.latest.players[0]).toBeNull();
});

test.each([AIMode.Decisions, AIMode.Responses])("%s receives the completed public ratings alongside its private observation", async mode => {
    Game.init();
    const bot = game.addPlayer(BASIC_DECK);
    game.addPlayer(BASIC_DECK);
    addTestCard(def("Lightning Bolt"), bot, bot.hand);
    const threats = new TurnThreatAssessment(game, async request => ({
        answers: request.questions.map(({ name }) => ({ type: "score", name, score: 4 })),
    }));
    startMainPhase();
    game.requestOptionalChoice({ player: bot, sourceName: "Test", prompt: "Act?", acceptLabel: "Yes", declineLabel: "No" }, () => {});
    const send = vi.fn<ConstructorParameters<typeof DecisionsPlayer>[2]>(async request => {
        const [question] = request.questions;
        return { answers: [{ type: "choice", name: question.name, choice: question.choices[0].value }] };
    });
    await new DecisionsPlayer(game, bot.id, send, vi.fn(), { getMode: () => mode, threats }).tick();
    const [request] = send.mock.lastCall;
    expect(request.api).toBe(mode);
    const { observation } = request.input[1].content[0].data;
    expect(observation.you.threatScore).toBe(100);
    expect(observation.opponents.map(player => player.threatScore)).toEqual([100]);
    expect(observation.you.hand).toContainEqual(expect.objectContaining({ name: "Lightning Bolt" }));
    expect(JSON.stringify(request)).not.toContain("saltScore");
});

test("the relay forwards score batches to Decisions and rejects malformed assessments", async () => {
    Game.init();
    game.addPlayer(BASIC_DECK);
    game.addPlayer(BASIC_DECK);
    const upstream = vi.fn<typeof fetch>(async () => Response.json({ answers: [{ type: "score", name: "players_0", score: 2 }] }));
    const relay = vi.fn(async (request: ThreatAssessmentRequest) => (await callModel(ModelRoute.Decisions, request, () => "test", upstream)).data as ThreatAssessmentResponse);
    const threats = new TurnThreatAssessment(game, relay);
    startMainPhase();
    expect((await threats.current()).players[0]).toBe(50);
    expect(upstream.mock.lastCall[0]).toBe("https://api.openai.com/v1/decisions");
    const { questions, input } = JSON.parse(upstream.mock.lastCall[1].body as string);
    expect(questions).toHaveLength(2);
    expect(JSON.parse(input).viewer).toBeNull();
    const invalid = { ...relay.mock.lastCall[0], questions: [{ ...questions[0], levels: [] }] };
    expect((await callModel(ModelRoute.Decisions, invalid, () => "test", upstream)).status).toBe(400);
    expect(upstream).toHaveBeenCalledOnce();
});
