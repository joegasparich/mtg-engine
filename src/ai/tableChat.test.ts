import { tableChatBody } from "../../server/tableChat.mjs";
import Game,{ game } from "@engine/Game";
import { CombatManager } from "@engine/CombatManager";
import { ActionKind,DecisionKind } from "@engine/PlayerDecision";
import { SubjectKind } from "@engine/PlayerObservation";
import { StepIndex } from "@engine/Step";
import { ZoneKind } from "@engine/Zone";
import { addTestCard,BASIC_DECK,moveTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";
import { AIMode,DecisionModel } from "./decisionModel.mjs";
import { DecisionsPlayer } from "./decisionsPlayer";
import type { prepareOpenAIDecision } from "./openaiDecisions";
import type { PlaytestLog } from "./playtestLog";
import { TableChat,type TableChatAgendaRequest,type TableChatRequest } from "./tableChat";
import { TableChatWindow,type TableChatDraft,type TableChatMessage } from "./tableChatProtocol.mjs";
import { TurnThreatAssessment } from "./turnThreatAssessment";

const roster = [
    { name: "Jules", role: "Opportunist", guidance: "Make tactical trades." },
    { name: "Lina", role: "Guardian", guidance: "Protect players when it helps." },
    { name: "Iris", role: "Skeptic", guidance: "Ask for verifiable terms." },
    { name: "Dorian", role: "Immoralist", guidance: "Break deals when it helps you win." },
];
const personalities = new Map(roster.map((personality, seat) => [seat, personality]));
const silence: TableChatDraft = { text: null, recipient: null, wantsReply: false, remember: false };
const line = (text: string, recipient: number | null, wantsReply = false, remember = false): TableChatDraft =>
    ({ text, recipient, wantsReply, remember });
const def = (name: string) => cardData.find(card => card.name === name);
type DecisionRequest = ReturnType<typeof prepareOpenAIDecision>["request"];
type ChatSend = (request: TableChatRequest, signal: AbortSignal) => Promise<TableChatDraft>;

function setup() {
    Game.init();
    return roster.map(({ name }) => game.addPlayer(BASIC_DECK, name));
}

function agendaAnswer(request: TableChatAgendaRequest, choice: string) {
    const question = request.questions[0];
    expect(question.choices.some(option => option.value === choice)).toBe(true);
    return { answers: [{ type: "choice", name: question.name, choice }] };
}

function testChat(options: ConstructorParameters<typeof TableChat>[2], send: ChatSend,
    agenda?: ConstructorParameters<typeof TableChat>[4]) {
    let banterCount = 0;
    return new TableChat(game, personalities, options, send, agenda ?? (async request => {
        const values = request.questions[0].choices.map(choice => choice.value);
        const banter = values.filter(value => value.startsWith(TableChatWindow.Banter));
        const combat = values.find(value => value === "combat · Lina");
        return agendaAnswer(request, combat ?? (banter.length ? banter[banterCount++ % banter.length] : "Stay quiet"));
    }));
}

function choose(request: DecisionRequest, predicate: (label: string) => boolean) {
    const q = request.questions[0];
    const choice = q.choices.find(option => predicate(option.value));
    expect(choice).toBeDefined();
    return { answers: [{ type: "choice", name: q.name, choice: choice.value }] };
}

function pass() {
    const d = game.currentDecision();
    if (d.kind !== DecisionKind.Actions) throw new Error("Expected priority");
    expect(game.submitDecision(d.chooser, d.id, d.options.findIndex(option => option.kind === ActionKind.Pass))).toBe(true);
}

test.each(Object.values(AIMode))("%s lets Lina negotiate before Jules attacks and reconsider a turn shortcut", async mode => {
    const [jules, lina, iris, dorian] = setup();
    const attackers = Array.from({ length: 3 }, () => addTestCard(def("Kobolds of Kher Keep"), jules, jules.battlefield));
    const taskmaster = addTestCard(def("Kobold Taskmaster"), jules, jules.battlefield);
    startMainPhase({ openingHandSize: 0 });
    addTestCard(def("Black Lotus"), jules, jules.hand);
    addTestCard(def("Swords to Plowshares"), lina, lina.hand);
    addTestCard(def("Counterspell"), iris, iris.hand);
    const faceDown = addTestCard(def("Jade Statue"), dorian, dorian.battlefield);
    faceDown.faceDown = true;
    lina.life = 8;
    iris.life = 8; // Seat order breaks a tie.
    dorian.life = 10;

    const offer = "Jules, send the Kobolds at Iris and I’ll leave your Taskmaster alone through your next turn.";
    const counter = "Lina, deal if you save your removal for Dorian’s Killer Bees.";
    const agreement = "Agreed. Your Taskmaster is safe through your next turn.";
    const late = Promise.withResolvers<TableChatDraft>();
    const sendChat = vi.fn<ChatSend>()
        .mockResolvedValueOnce(line(offer, jules.id, true))
        .mockImplementationOnce(() => late.promise)
        .mockResolvedValueOnce(line(agreement, jules.id, false, true));
    const feed: TableChatMessage[] = [];
    const record = vi.fn<PlaytestLog["record"]>();
    const log = { record };
    const chat = testChat({ onMessage: message => feed.push(message), log }, sendChat);
    const send = vi.fn(async (request: DecisionRequest) => {
        const { data } = request.input[1].content[0];
        if (data.observation.step === StepIndex.Main) return choose(request, label => label.endsWith(". End my turn"));
        expect(data.tableChat.exchange.map(message => message.text)).toEqual([offer, counter, agreement]);
        return choose(request, label => label.endsWith(" and confirm") && !label.includes(`#${taskmaster.id}`)
            && label.split(", ").every(attack => attack.includes(`against ${iris.name}`))
            && attackers.every(attacker => label.includes(`#${attacker.id}`)));
    });
    const bot = new DecisionsPlayer(game, jules.id, send, vi.fn(), {
        tableChat: chat, getMode: () => mode, log, sendTurnPlan: async () => ({ scratchpad: "Hold the Kobolds back." }),
    });

    await bot.tick();
    expect(sendChat).not.toHaveBeenCalled(); // A routine, untargeted spell is not a window.
    expect(game.goToStep(StepIndex.DeclareAttackers)).toBe(true);
    const { id } = game.currentDecision(jules);
    const playing = bot.tick();
    await vi.waitFor(() => expect(sendChat).toHaveBeenCalledTimes(2));
    expect(send).toHaveBeenCalledOnce();
    expect(game.currentDecision(jules).id).toBe(id);
    expect(CombatManager.attackingCreatures.size).toBe(0);

    late.resolve(line(counter, lina.id, true));
    await playing;
    expect(sendChat.mock.calls.map(([request]) => request.speaker.seat)).toEqual([lina.id, jules.id, lina.id]);
    expect(sendChat.mock.calls.map(([request]) => request.replyTo?.id)).toEqual([undefined, feed[0].id, feed[1].id]);
    expect(feed.map(message => [message.seat, message.recipient, message.replyTo])).toEqual([
        [lina.id, jules.id, undefined], [jules.id, lina.id, feed[0].id], [lina.id, jules.id, feed[1].id],
    ]);
    expect(feed).toHaveLength(3);
    for (const [index, [request]] of sendChat.mock.calls.entries()) {
        expect(request.window).toBe(TableChatWindow.Combat);
        expect(request.model).toBe(DecisionModel.Luna);
        expect(request.privateView.hand.map(card => card.name)).toContain(index === 1 ? "Black Lotus" : "Swords to Plowshares");
        expect(JSON.stringify(request)).not.toMatch(/Counterspell|Jade Statue/);
        if (index === 1) expect(request.decision?.id).toBe(id);
        else {
            expect(request.decision).toBeUndefined();
            expect(JSON.stringify(request)).not.toContain("Black Lotus");
        }
    }
    expect(send.mock.calls[1][0]).toMatchObject({
        api: mode === AIMode.Responses ? AIMode.Responses : AIMode.Decisions, model: DecisionModel.Luna,
    });
    expect(attackers.every(attacker => CombatManager.attackingCreatures.get(attacker) === iris)).toBe(true);
    expect(chat.contextFor(lina.id).publicPlays).toContainEqual(expect.objectContaining({
        attacker: jules.id, defender: iris.id, creatures: attackers.map(attacker => attacker.displayName),
    }));
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ type: "decisionResult", id, exchangeId: 1, accepted: true }));
});

test("the Decisions model can keep combat quiet using only the public board and attack options", async () => {
    const [jules, lina] = setup();
    const attacker = addTestCard(def("Grizzly Bears"), jules, jules.battlefield);
    startMainPhase({ openingHandSize: 0 });
    addTestCard(def("Black Lotus"), jules, jules.hand);
    game.goToStep(StepIndex.DeclareAttackers);
    const send = vi.fn<ChatSend>();
    const agenda = vi.fn(async (request: TableChatAgendaRequest) => agendaAnswer(request, "Stay quiet"));
    const chat = testChat({}, send, agenda);
    const decision = game.currentDecision(jules);
    await chat.beforeDecision(decision);
    expect(send).not.toHaveBeenCalled();
    expect(agenda).toHaveBeenCalledOnce();
    const request = agenda.mock.lastCall[0];
    expect(request.api).toBe(AIMode.Decisions);
    expect(request.questions[0].instructions).toContain("routine chip damage");
    expect(request.input[1].content[0].data.attacks).toContainEqual({ source: attacker.id, target: lina.id });
    expect(JSON.stringify(request)).not.toContain("Black Lotus");
    expect(chat.beforeDecision(decision)).toBeUndefined();
});

test("each speaker gets its latest scratchpad and recent explanations in a public exchange", async () => {
    const [jules, lina] = setup();
    const giant = addTestCard(def("Hill Giant"), jules, jules.battlefield);
    const threats = new TurnThreatAssessment(game, async request => ({
        answers: request.questions.map(({ name }) => ({ type: "score", name, score: 2 })),
    }));
    startMainPhase({ openingHandSize: 0 });
    const send = vi.fn<ChatSend>()
        .mockResolvedValueOnce(line("Jules, give me one more turn and I can help with Iris.", jules.id, true))
        .mockResolvedValueOnce(line("Lina, agreed.", lina.id));
    const agenda = vi.fn(async (request: TableChatAgendaRequest) => agendaAnswer(request, "combat · Lina"));
    const chat = testChat({ threats }, send, agenda);
    const notes = (name: string, index: number) => `${name} private plan ${index}`;
    const reason = (name: string, index: number) => `${name} private reason ${index}`;
    for (const [player, count] of [[jules, 7], [lina, 1]] as const) {
        let index = 0;
        const bot = new DecisionsPlayer(game, player.id, async request => {
            const { answers: [answer] } = choose(request, label => label.endsWith(". Yes"));
            index++;
            return { answers: [{ ...answer, reason: reason(player.name, index), scratchpad: notes(player.name, index) }] };
        }, vi.fn(), { tableChat: chat, getMode: () => AIMode.Responses });
        const submit = vi.fn();
        for (let i = 0; i < count; i++) {
            game.requestOptionalChoice({ player, sourceName: "Test", prompt: "Continue?", acceptLabel: "Yes", declineLabel: "No" }, submit);
            await bot.tick();
        }
        expect(submit).toHaveBeenCalledTimes(count);
    }

    expect(game.goToStep(StepIndex.DeclareAttackers)).toBe(true);
    await chat.beforeDecision(game.currentDecision(jules));
    expect(send.mock.calls.map(([request]) => request.speaker.seat)).toEqual([lina.id, jules.id]);
    const [offer, reply] = send.mock.calls.map(([request]) => request);
    const expected = { threatScore: 50, battlefield: [expect.objectContaining({ id: giant.id, threatScore: 50 })] };
    expect(offer.board.players[jules.id]).toMatchObject(expected);
    expect(reply.board.players[jules.id]).toMatchObject(expected);
    const agendaData = agenda.mock.lastCall[0].input[1].content[0].data;
    expect(agendaData.board.players[jules.id]).toMatchObject(expected);
    const chatData = JSON.parse(tableChatBody(offer).input[1].content);
    expect(chatData.board.players[jules.id]).toMatchObject(expected);
    expect(JSON.stringify([offer, reply, agendaData, chatData])).not.toMatch(/saltScore|"threatAssessment"/);
    expect(offer.privateView.notes.scratchpad).toBe(notes(lina.name, 1));
    expect(offer.privateView.notes.recentExplanations.map(entry => entry.reason)).toEqual([reason(lina.name, 1)]);
    expect(reply.privateView.notes.scratchpad).toBe(notes(jules.name, 7));
    expect(reply.privateView.notes.recentExplanations.map(entry => entry.reason)).toEqual(
        Array.from({ length: 6 }, (_, index) => reason(jules.name, index + 2)));
    expect(JSON.stringify(offer)).not.toContain("Jules private");
    expect(JSON.stringify(reply)).not.toContain("Lina private");
    expect(JSON.stringify(agenda.mock.lastCall[0])).not.toMatch(/private plan|private reason/);
    expect(JSON.stringify(chat.contextFor(jules.id))).not.toMatch(/private plan|private reason/);
});

test("a model-selected reaction to a resolved wipe addresses the caster and permits one reply", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
        const [jules, lina, iris] = setup();
        for (const player of [lina, iris]) for (let i = 0; i < 2; i++) addTestCard(def("Grizzly Bears"), player, player.battlefield);
        startMainPhase({ openingHandSize: 0 });
        game.infiniteMana = true;
        const send = vi.fn<ChatSend>()
            .mockResolvedValueOnce(line("Jules, you just took out both boards. Where’s that truce now?", jules.id))
            .mockResolvedValueOnce(line("Lina, I had to buy time. Iris was about to run us both over.", lina.id, true));
        const agenda = vi.fn(async (request: TableChatAgendaRequest) => agendaAnswer(request, "bigPlay · Lina"));
        const chat = testChat({}, send, agenda);
        const wrath = addTestCard(def("Wrath of God"), jules, jules.hand);
        expect(game.stack.spellCast(jules, wrath)).toBe(true);
        await vi.advanceTimersByTimeAsync(45_000);
        chat.tick();
        expect(agenda).not.toHaveBeenCalled();

        passPriorityRound();
        chat.tick();
        await vi.advanceTimersByTimeAsync(0);
        expect(agenda).toHaveBeenCalledOnce();
        const { board, newPlays } = agenda.mock.lastCall[0].input[1].content[0].data;
        expect(board).not.toHaveProperty("stack");
        expect(newPlays).toContainEqual(expect.objectContaining({ outcomes: expect.arrayContaining([
            expect.objectContaining({ seat: lina.id, card: "Grizzly Bears", from: "battlefield", to: "graveyard" }),
            expect.objectContaining({ seat: iris.id, card: "Grizzly Bears", from: "battlefield", to: "graveyard" }),
        ]) }));
        expect(send.mock.calls.map(([request]) => [request.window, request.speaker.seat, request.replyTo?.seat])).toEqual([
            [TableChatWindow.BigPlay, lina.id, undefined], [TableChatWindow.BigPlay, jules.id, lina.id],
        ]);
        expect(send.mock.lastCall[0].recipients).toEqual([lina.id]);

        await vi.advanceTimersByTimeAsync(44_999);
        addTestCard(def("Forest"), jules, jules.battlefield);
        chat.tick();
        expect(agenda).toHaveBeenCalledOnce();
    } finally {
        vi.useRealTimers();
    }
});

test("the model can start a coalition against a public threat and preserve the agreement", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
        const [jules, lina, iris, dorian] = setup();
        startMainPhase({ openingHandSize: 0 });
        const send = vi.fn<ChatSend>()
            .mockResolvedValueOnce(line("Iris, I’ll take out Dorian’s dragon if you leave me alone through my next turn.", iris.id, true))
            .mockResolvedValueOnce(line("Lina, agreed. I’ll hold my attackers back through your next turn.", lina.id, false, true));
        const agenda = vi.fn(async (request: TableChatAgendaRequest) => agendaAnswer(request, "coalition · Lina against Dorian"));
        const chat = testChat({}, send, agenda);
        addTestCard(def("Shivan Dragon"), dorian, dorian.battlefield);
        await vi.advanceTimersByTimeAsync(45_000);
        chat.tick();
        await vi.advanceTimersByTimeAsync(0);
        expect(agenda.mock.lastCall[0].input[1].content[0].data.board.players[dorian.id].battlefield[0].name).toBe("Shivan Dragon");
        expect(send.mock.calls.map(([request]) => request.window)).toEqual([TableChatWindow.Coalition, TableChatWindow.Coalition]);
        expect(send.mock.calls.map(([request]) => request.speaker.seat)).toEqual([lina.id, iris.id]);
        expect(send.mock.calls.every(([request]) => request.against === dorian.id && !request.recipients.includes(dorian.id))).toBe(true);
        expect(game.currentDecision(jules)).toBeTruthy();
        expect(chat.contextFor(iris.id).remembered[0]).toHaveLength(2);
        expect(chat.revisionFor(iris.id)).toBeGreaterThan(0);
    } finally {
        vi.useRealTimers();
    }
});

test("a targeted-play window opens once per turn and keeps older promises after unrelated exchanges", async () => {
    const [jules, lina] = setup();
    startMainPhase({ openingHandSize: 0 });
    game.infiniteMana = true;
    const send = vi.fn<ChatSend>((request) => {
        if (request.board.turn === 0) return Promise.resolve(line("Through Jules’s next turn, your Taskmaster is safe.", lina.id, false, true));
        const recipient = request.replyTo?.seat ?? request.recipients[0];
        return Promise.resolve(line(`Terms from turn ${request.board.turn}, line ${request.context.exchange.length + 1}.`, recipient, true));
    });
    const chat = testChat({}, send);
    addTestCard(def("Lightning Bolt"), jules, jules.hand);

    const first = game.currentDecision(jules);
    await chat.beforeDecision(first);
    expect(send.mock.calls[0][0].window).toBe(TableChatWindow.BeforePlay);
    expect(chat.beforeDecision(first)).toBeUndefined();

    for (let turn = 1; turn <= 3; turn++) {
        expect(game.goToStep(StepIndex.Main)).toBe(true);
        const player = game.currentTurnPlayer();
        addTestCard(def("Lightning Bolt"), player, player.hand);
        await chat.beforeDecision(game.currentDecision(player));
    }
    expect(send).toHaveBeenCalledTimes(19); // One remembered line, then three exchanges of six lines.
    const context = chat.contextFor(jules.id);
    expect(context.recent).toHaveLength(12);
    expect(context.recent.every(message => message.turn >= 2)).toBe(true);
    expect(context.remembered[0][0].text).toContain("your Taskmaster is safe");
    expect(send.mock.lastCall[0].context.remembered).toEqual(context.remembered);

    game.requestOptionalChoice({ player: jules, sourceName: "Test", prompt: "Act?", acceptLabel: "Yes", declineLabel: "No" }, () => {});
    const decide = vi.fn(async (request: DecisionRequest) => choose(request, label => label.endsWith(". No")));
    await new DecisionsPlayer(game, jules.id, decide, vi.fn(), { tableChat: chat }).tick();
    expect(decide.mock.lastCall[0].input[1].content[0].data.tableChat.remembered).toEqual(context.remembered);
});

test("a legal nonmana activation opens a window and routine mana actions stay quiet", async () => {
    const [jules] = setup();
    startMainPhase({ openingHandSize: 0 });
    addTestCard(def("Forest"), jules, jules.battlefield);
    const send = vi.fn<ChatSend>().mockResolvedValue(silence);
    const chat = testChat({}, send);
    expect(chat.beforeDecision(game.currentDecision(jules))).toBeUndefined();

    addTestCard(def("Killer Bees"), jules, jules.battlefield);
    await chat.beforeDecision(game.currentDecision(jules));
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.lastCall[0]).toMatchObject({ window: TableChatWindow.BeforePlay, speaker: { seat: jules.id } });
});

test("a stack object opens one exchange at the first legal response, with room to dispute an earlier promise", async () => {
    const [jules, lina, iris, dorian] = setup();
    startMainPhase({ openingHandSize: 0 });
    game.infiniteMana = true;
    const spell = addTestCard(def("Syphon Soul"), jules, jules.hand);
    addTestCard(def("Forest"), lina, lina.battlefield);
    addTestCard(def("Counterspell"), iris, iris.hand);
    addTestCard(def("Dark Ritual"), dorian, dorian.hand); // A mana spell can still be a legal stack response.
    const bolt = addTestCard(def("Lightning Bolt"), jules, jules.hand);
    const promise = "I’ll keep my attackers away from Lina if you hold your removal this turn.";
    const send = vi.fn<ChatSend>()
        .mockResolvedValueOnce(line(promise, iris.id, false, true))
        .mockResolvedValueOnce(line("Jules, you promised to leave Lina alone. I can stop this if you won't back off.", jules.id, true))
        .mockResolvedValueOnce(line("I promised to keep attackers away. That deal says nothing about Syphon Soul.", iris.id));
    const chat = testChat({}, send);
    await chat.beforeDecision(game.currentDecision(jules));
    moveTestCard(bolt, jules.graveyard);
    expect(game.stack.spellCast(jules, spell, [])).toBe(true);

    expect(chat.beforeDecision(game.currentDecision(jules))).toBeUndefined();
    pass();
    expect(chat.beforeDecision(game.currentDecision(lina))).toBeUndefined();
    pass();
    const decide = vi.fn(async (request: DecisionRequest) => choose(request, label => label.includes("Play Counterspell")));
    await new DecisionsPlayer(game, iris.id, decide, vi.fn(), { tableChat: chat }).tick();
    expect(send.mock.calls.slice(1).map(([request]) => [request.window, request.speaker.seat, request.board.stack.at(-1).name])).toEqual([
        [TableChatWindow.StackResponse, iris.id, "Syphon Soul"], [TableChatWindow.StackResponse, jules.id, "Syphon Soul"],
    ]);
    expect(send.mock.lastCall[0].decision).toBeUndefined();
    expect(JSON.stringify(send.mock.lastCall[0])).not.toContain("Counterspell");
    const dispute = decide.mock.lastCall[0].input[1].content[0].data.tableChat;
    expect(dispute.exchange.map(message => message.text)).toEqual([expect.stringContaining("you promised"), expect.stringContaining("nothing about")]);
    expect(dispute.remembered[0][0].text).toBe(promise);
    expect(dispute.publicPlays).toContainEqual(expect.objectContaining({ action: expect.objectContaining({ source: { id: expect.any(Number),
        kind: expect.any(String), name: "Syphon Soul" } }) }));
    const targets = game.currentDecision(iris);
    expect(targets.kind).toBe(DecisionKind.Targets);
    expect(game.submitDecision(iris, targets.id, null)).toBe(true);
    pass();
    expect(chat.beforeDecision(game.currentDecision(dorian))).toBeUndefined();
    expect(send).toHaveBeenCalledTimes(3);
});

test("a Disenchant negotiation identifies who can act and what passing will cost", async () => {
    const [caster, vaultOwner, ally] = setup();
    startMainPhase({ openingHandSize: 0 });
    game.infiniteMana = true;
    const vault = addTestCard(def("Mana Vault"), vaultOwner, vaultOwner.battlefield);
    addTestCard(def("Clergy of the Holy Nimbus"), caster, caster.battlefield);
    addTestCard(def("Counterspell"), ally, ally.hand);
    const spell = addTestCard(def("Disenchant"), caster, caster.hand);
    const send = vi.fn<ChatSend>().mockResolvedValue(silence);
    const chat = testChat({}, send);

    expect(game.stack.spellCast(caster, spell, [vault])).toBe(true);
    pass();
    await chat.beforeDecision(game.currentDecision(vaultOwner));
    expect(send).toHaveBeenCalledOnce();
    const [request] = send.mock.lastCall;
    expect(request).toMatchObject({
        window: TableChatWindow.StackResponse, decisionSeat: vaultOwner.id, decision: { chooser: vaultOwner.id },
        board: {
            priorityPlayer: vaultOwner.id, priorityPlayerName: vaultOwner.name,
            stack: [expect.objectContaining({
                name: "Disenchant", controller: caster.id, controllerName: caster.name,
                targets: [{ kind: SubjectKind.Object, id: vault.id, name: "Mana Vault", zone: ZoneKind.Battlefield,
                    controller: vaultOwner.id, controllerName: vaultOwner.name }],
            })],
        },
    });
    expect(request.decision.options).toContainEqual(expect.objectContaining({ kind: ActionKind.Pass }));
    expect(request.decision.options.some(option => option.label.includes("regenerated"))).toBe(true);
    const body = tableChatBody(request);
    expect(body.input[0].content).toContain("A round of passes resolves the top object");
    expect(body.input[0].content).toContain("ask another player for help or stay silent");
    expect(body.input[1].content).not.toContain("Counterspell");
});

test.each(["timeout", "stale", "error"])("a %s ends chat and skips a late reply", async reason => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
        const [jules, lina] = setup();
        startMainPhase({ openingHandSize: 0 });
        game.infiniteMana = true;
        addTestCard(def("Lightning Bolt"), jules, jules.hand);
        const finish = Promise.withResolvers<TableChatDraft>();
        const sendChat = vi.fn<ChatSend>().mockImplementation(() => finish.promise);
        const record = vi.fn<PlaytestLog["record"]>();
        const onMessage = vi.fn();
        const chat = testChat({ log: { record }, onMessage }, sendChat);
        const decide = vi.fn(async (request: DecisionRequest) => choose(request, label => label.includes("Pass priority")));
        const bot = new DecisionsPlayer(game, jules.id, decide, vi.fn(), { tableChat: chat });
        const playing = bot.tick();
        expect(sendChat).toHaveBeenCalledOnce();
        expect(decide).not.toHaveBeenCalled();
        if (reason === "timeout") {
            await vi.advanceTimersByTimeAsync(39_999);
            expect(decide).not.toHaveBeenCalled();
            await vi.advanceTimersByTimeAsync(1);
        } else if (reason === "stale") {
            pass();
            chat.tick();
        } else {
            finish.reject(new Error("Relay unavailable"));
        }
        await playing;
        finish.resolve(line("Too late for this offer.", lina.id));
        await vi.advanceTimersByTimeAsync(0);
        expect(sendChat.mock.lastCall[1].aborted).toBe(true);
        expect(onMessage).not.toHaveBeenCalled();
        expect(decide).toHaveBeenCalledTimes(reason === "stale" ? 0 : 1);
        expect(game.currentDecision(lina)).toBeTruthy();
        expect(record).toHaveBeenCalledWith(expect.objectContaining({ type: "tableChatExchangeEnded", reason }));
    } finally {
        vi.useRealTimers();
    }
});

test("quiet banter uses the chosen speaker, respects the cooldown, and permits one reply", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
        const [jules, lina] = setup();
        startMainPhase({ openingHandSize: 0 });
        const send = vi.fn<ChatSend>()
            .mockResolvedValueOnce(line("Does anyone here know how to shuffle?", null))
            .mockResolvedValueOnce(line("Jules, you can stop blaming the shuffle.", jules.id, true))
            .mockResolvedValueOnce(silence);
        const chat = testChat({}, send);
        await vi.advanceTimersByTimeAsync(89_999);
        chat.tick();
        expect(send).not.toHaveBeenCalled();
        await vi.advanceTimersByTimeAsync(1);
        chat.tick();
        await vi.advanceTimersByTimeAsync(0);
        expect(send.mock.calls[0][0]).toMatchObject({ speaker: { seat: jules.id }, window: TableChatWindow.Banter });
        const decision = game.currentDecision(jules);
        expect(chat.beforeDecision(decision)).toBeUndefined();
        await vi.advanceTimersByTimeAsync(0);
        expect(send).toHaveBeenCalledTimes(2);
        expect(send.mock.lastCall[0]).toMatchObject({ speaker: { seat: lina.id }, replyTo: { seat: jules.id }, recipients: [jules.id] });
        expect(chat.contextFor(jules.id).recent[1].replyTo).toBe(chat.contextFor(jules.id).recent[0].id);

        await vi.advanceTimersByTimeAsync(90_000);
        game.goToStep(StepIndex.Main);
        game.goToStep(StepIndex.Main);
        chat.tick();
        expect(send).toHaveBeenCalledTimes(2);
        game.goToStep(StepIndex.Main);
        chat.tick();
        await vi.advanceTimersByTimeAsync(0);
        expect(send).toHaveBeenCalledTimes(3);
        expect(send.mock.lastCall[0].speaker.seat).toBe(lina.id);
    } finally {
        vi.useRealTimers();
    }
});

test("quiet banter waits for Khabál Ghoul to resolve and sees it on the battlefield", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
        const [jules] = setup();
        startMainPhase({ openingHandSize: 0 });
        game.infiniteMana = true;
        const send = vi.fn<ChatSend>().mockResolvedValue(silence);
        const chat = testChat({}, send);
        const ghoul = addTestCard(def("Khabál Ghoul"), jules, jules.hand);
        expect(game.stack.spellCast(jules, ghoul)).toBe(true);
        expect(game.stack.objects).toHaveLength(1);
        await vi.advanceTimersByTimeAsync(90_000);
        chat.tick();
        expect(send).not.toHaveBeenCalled();

        passPriorityRound();
        expect(game.stack.objects).toHaveLength(0);
        chat.tick();
        await vi.advanceTimersByTimeAsync(0);
        expect(send).toHaveBeenCalledOnce();
        const { window, board } = send.mock.lastCall[0];
        expect(window).toBe(TableChatWindow.Banter);
        expect(board.stack).toEqual([]);
        expect(board.players[jules.id].battlefield).toContainEqual(expect.objectContaining({ name: "Khabál Ghoul" }));
    } finally {
        vi.useRealTimers();
    }
});

test("a spell that is cast and resolves between chat ticks invalidates in-flight banter", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
        const [jules, lina] = setup();
        startMainPhase({ openingHandSize: 0 });
        game.infiniteMana = true;
        const ghoul = addTestCard(def("Khabál Ghoul"), jules, jules.hand);
        const pending = Promise.withResolvers<TableChatDraft>();
        const send = vi.fn<ChatSend>().mockImplementation(() => pending.promise);
        const onMessage = vi.fn();
        const record = vi.fn<PlaytestLog["record"]>();
        const chat = testChat({ onMessage, log: { record } }, send);
        await vi.advanceTimersByTimeAsync(90_000);
        chat.tick();
        await vi.advanceTimersByTimeAsync(0);
        expect(send).toHaveBeenCalledOnce();
        const turn = game.turnNumber;

        expect(game.stack.spellCast(jules, ghoul)).toBe(true);
        passPriorityRound();
        expect(game.turnNumber).toBe(turn);
        expect(game.stack.objects).toHaveLength(0);
        pending.resolve(line("Let the Ghoul resolve and I’ll spare you this combat.", lina.id, true));
        await vi.advanceTimersByTimeAsync(0);

        expect(onMessage).not.toHaveBeenCalled();
        expect(send).toHaveBeenCalledOnce();
        expect(send.mock.lastCall[1].aborted).toBe(true);
        expect(record).toHaveBeenCalledWith(expect.objectContaining({
            type: "tableChatExchangeEnded", window: TableChatWindow.Banter, reason: "stale", messageCount: 0,
        }));
    } finally {
        vi.useRealTimers();
    }
});

test("a negotiation supersedes in-flight banter and a quiet defender hands the floor to the attacker", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "performance"] });
    try {
        const [jules, lina] = setup();
        addTestCard(def("Kobold Taskmaster"), jules, jules.battlefield);
        startMainPhase({ openingHandSize: 0 });
        lina.life = 8;
        const pendingBanter = Promise.withResolvers<TableChatDraft>();
        const send = vi.fn<ChatSend>()
            .mockImplementationOnce(() => pendingBanter.promise)
            .mockResolvedValueOnce(silence)
            .mockResolvedValueOnce(line("Lina, offer me a reason to attack somewhere else.", lina.id));
        const chat = testChat({}, send);
        await vi.advanceTimersByTimeAsync(90_000);
        chat.tick();
        await vi.advanceTimersByTimeAsync(0);
        expect(send).toHaveBeenCalledOnce();
        game.goToStep(StepIndex.DeclareAttackers);
        const decision = game.currentDecision(jules);
        await chat.beforeDecision(decision);
        pendingBanter.resolve(line("This background message is out of date.", null));
        await vi.advanceTimersByTimeAsync(0);
        expect(send.mock.calls.map(([request]) => request.speaker.seat)).toEqual([jules.id, lina.id, jules.id]);
        expect(send.mock.calls[0][1].aborted).toBe(true);
        expect(chat.contextFor(jules.id).recent).toEqual([expect.objectContaining({ seat: jules.id, recipient: lina.id })]);

        if (decision.kind !== DecisionKind.Actions) throw new Error("Expected declaration");
        expect(game.submitDecision(jules, decision.id, decision.options.findIndex(option => option.kind === ActionKind.Attack))).toBe(true);
        expect(chat.beforeDecision(game.currentDecision(jules))).toBeUndefined();
        expect(send).toHaveBeenCalledTimes(3);
    } finally {
        vi.useRealTimers();
    }
});

test("negotiation charges usage to the selected chat model", async () => {
    const [jules] = setup();
    startMainPhase({ openingHandSize: 0 });
    game.infiniteMana = true;
    addTestCard(def("Lightning Bolt"), jules, jules.hand);
    const usage = { input_tokens: 100, output_tokens: 50, total_tokens: 150 };
    const meter = vi.fn();
    const send = vi.fn(async () => ({ ...silence, usage }));
    const chat = testChat({ getModel: () => DecisionModel.Sol, recordUsage: meter }, send);
    await chat.beforeDecision(game.currentDecision(jules));
    expect(meter).toHaveBeenCalledExactlyOnceWith(usage, DecisionModel.Sol);
});
