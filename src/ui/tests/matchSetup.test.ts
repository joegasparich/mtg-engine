import { AIMode,DecisionModel } from "~/ai/decisionModel.mjs";
import type { BotPersonality } from "~/ai/botPersonalities";
import { quickTestDeck } from "~/decks/quickTest";
import { DeckSet,deckSets } from "~/decks/deckCollections";
import { DraftDecisionKind,type DraftRequest } from "~/ai/draftProtocol.mjs";
import { DraftFormat } from "~/draft/formats";
import { DraftSpeed } from "@ui/draftSpeed";

const renderer = vi.hoisted(() => ({
    initRenderer: vi.fn(), default: { init: vi.fn() },
    uiRoot: { onPlayerAdded: vi.fn(), addAIStatus: vi.fn(() => ({ status: vi.fn() })),
        addTableChat: vi.fn<(personalities: ReadonlyMap<number, BotPersonality>) => void>() },
    pixi: { ticker: { add: vi.fn<(callback: () => void) => void>() } },
}));
vi.mock("@ui/UIRoot", () => renderer);
vi.mock("@ui/cardImage", () => ({ cardImage: () => document.createElement("canvas") }));

function stubSetupForm() {
    const select = () => Object.assign(new EventTarget(), { value: "", append: vi.fn(), parentElement: { hidden: false } });
    const fields = {
        startGame: Object.assign(new EventTarget(), { disabled: false }),
        quickTest: Object.assign(new EventTarget(), { disabled: false }),
        players: select(),
        mode: Object.assign(new EventTarget(), { value: "play" }),
        botChat: Object.assign(new EventTarget(), { checked: true, disabled: false }),
        deckSet: select(),
        format: select(),
        draftFormat: select(),
        commander: select(),
    };
    const form = Object.assign(new EventTarget(), {
        elements: { namedItem: (key: keyof typeof fields) => fields[key] },
        querySelector: () => ({ append: vi.fn() }), parentElement: { append: vi.fn(), remove: vi.fn() },
    });
    function makeElement(tagName: string) {
        return Object.assign(new EventTarget(), {
            tagName, textContent: "", className: "", style: {}, classList: { add: vi.fn(), remove: vi.fn() },
            append: vi.fn(), replaceChildren: vi.fn(), setAttribute: vi.fn(), remove: vi.fn(),
        });
    }
    const created: ReturnType<typeof makeElement>[] = [];
    vi.stubGlobal("document", {
        querySelector: () => form,
        createElement: (tag: string) => {
            const element = makeElement(tag);
            created.push(element);
            return element;
        },
    });
    return { form, created, ...fields };
}

test.each([
    [2, false, true, DeckSet.AlphaBeta],
    [2, true, true, DeckSet.ArabianNights],
    [4, false, true, DeckSet.ArabianNights],
    [4, true, true, DeckSet.AlphaBeta],
    [4, true, false, DeckSet.ArabianNights],
    [2, false, true, DeckSet.Antiquities],
    [4, false, true, DeckSet.Antiquities],
    [2, false, true, DeckSet.Revised],
    [4, true, true, DeckSet.Revised],
    [2, false, true, DeckSet.Legends],
    [4, true, true, DeckSet.Legends],
] as const)(
    "%i seats, bots only %s, chat %s starts with %s decks and sends the bots' opening hands on the first tick",
    async (count, botsOnly, chatEnabled, set) => {
        vi.resetModules();
        vi.clearAllMocks();
        const { form, players, mode, botChat, deckSet } = stubSetupForm();
        vi.stubGlobal("window", new EventTarget());
        vi.stubGlobal("localStorage", { getItem: (): string | null => null, setItem: vi.fn() });
        vi.stubGlobal("location", new URL("http://playtest.example/"));
        const send = vi.fn(async (_url: string, init: RequestInit) => {
            const payload = JSON.parse(init.body as string);
            const q = payload.questions[0];
            return Response.json({ answers: [{ type: "choice", name: q.name, choice: q.choices[0].value }] });
        });
        vi.stubGlobal("fetch", send);
        try {
            await import("~/main");
            expect(renderer.initRenderer).not.toHaveBeenCalled();
            expect(send).not.toHaveBeenCalled();
            expect(deckSet.value).toBe(DeckSet.AlphaBeta);
            players.value = String(count);
            mode.value = botsOnly ? "spectate" : "play";
            mode.dispatchEvent(new Event("change"));
            expect(botChat.disabled).toBe(!botsOnly);
            botChat.checked = chatEnabled;
            deckSet.value = set;
            form.dispatchEvent(new Event("submit", { cancelable: true }));
            await vi.dynamicImportSettled();
            expect(form.parentElement.remove).toHaveBeenCalledOnce();
            const { game } = await import("@engine/Game");
            const { viewingPlayer } = await import("@ui/playerInput");
            expect(game.players).toHaveLength(count);
            const availableDecks = new Map(deckSets[set].decks.map(({ cards, guidance }) => [
                Object.entries(cards).flatMap(([name, copies]) => Array<string>(copies).fill(name)).sort().join("|"),
                guidance,
            ]));
            const dealtDecks = game.players.map(player => [...player.library.objects, ...player.hand.objects]
                .map(object => object.card.def.name).sort().join("|"));
            expect(new Set(dealtDecks).size).toBe(count);
            expect([...availableDecks.keys()]).toEqual(expect.arrayContaining(dealtDecks));
            expect(viewingPlayer()).toBe(botsOnly ? null : game.players[0]);
            const bots = game.players.filter(player => player !== viewingPlayer());
            expect(new Set(bots.map(bot => bot.name)).size).toBe(bots.length);
            expect(bots.every(bot => !bot.name.startsWith("Player "))).toBe(true);
            expect(renderer.uiRoot.addAIStatus.mock.calls).toHaveLength(bots.length);
            expect(renderer.uiRoot.addTableChat).toHaveBeenCalledTimes(botsOnly && chatEnabled ? 1 : 0);
            const personalities = renderer.uiRoot.addTableChat.mock.lastCall?.[0];
            if (botsOnly && chatEnabled) {
                expect([...personalities.keys()]).toEqual(bots.map(bot => bot.id));
                expect([...personalities.values()].map(personality => personality.name)).toEqual(bots.map(bot => bot.name));
            }
            renderer.pixi.ticker.add.mock.lastCall[0]();
            expect(send).toHaveBeenCalledTimes(bots.length);
            for (const [index, [, init]] of send.mock.calls.entries()) {
                const bot = bots[index];
                const request = JSON.parse(init.body as string);
                expect(request).toMatchObject({ api: AIMode.Decisions, model: DecisionModel.Luna });
                expect(JSON.stringify(request.questions)).not.toMatch(/send a message|table chat/i);
                expect(request.input[1].content[1].data.tableChat).toBeUndefined();
                const profile = personalities?.get(bot.id);
                const prompt = request.input[0].content[0].text;
                expect(prompt).toContain(`Your table personality is ${bot.name}, the ${profile ? `${profile.role}.` : ""}`);
                for (const [seat, dealtDeck] of dealtDecks.entries()) {
                    const guidance = availableDecks.get(dealtDeck);
                    if (seat === bot.id) expect(prompt).toContain(guidance);
                    else expect(prompt).not.toContain(guidance);
                }
            }
            await vi.waitFor(() => expect(bots.some(bot => {
                const decision = game.currentDecision(bot);
                return decision && "sourceName" in decision && decision.sourceName === "Opening hand";
            })).toBe(false));
        } finally { vi.unstubAllGlobals(); }
    });

test("Quick Test starts a human and one Decisions bot with the quick-test deck despite saved setup preferences", async () => {
    vi.resetModules();
    vi.clearAllMocks();
    const { form, quickTest } = stubSetupForm();
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("location", new URL("http://playtest.example/"));
    const saved = new Map([
        ["mtg-engine.playerCount", "4"], ["mtg-engine.gameMode", "spectate"],
        ["mtg-engine.aiMode", AIMode.Responses], ["mtg-engine.botChat", "false"],
        ["mtg-engine.deckSet", DeckSet.ArabianNights],
        ["mtg-engine.format", "draft"],
    ]);
    const write = vi.fn();
    vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: write });
    const send = vi.fn(async (_url: string, init: RequestInit) => {
        const question = JSON.parse(init.body as string).questions[0];
        return Response.json({ answers: [{ type: "choice", name: question.name, choice: question.choices[0].value }] });
    });
    vi.stubGlobal("fetch", send);
    try {
        await import("~/main");
        const submit = () => form.dispatchEvent(Object.assign(new Event("submit", { cancelable: true }), { submitter: quickTest }));
        submit();
        submit();
        await vi.dynamicImportSettled();
        expect(renderer.initRenderer).toHaveBeenCalledOnce();
        expect(form.parentElement.remove).toHaveBeenCalledOnce();
        const { game } = await import("@engine/Game");
        const { viewingPlayer } = await import("@ui/playerInput");
        expect(game.players).toHaveLength(2);
        expect(viewingPlayer()).toBe(game.players[0]);
        expect(renderer.uiRoot.addAIStatus).toHaveBeenCalledOnce();
        const expected = Object.entries(quickTestDeck.cards).flatMap(([name, copies]) => Array<string>(copies).fill(name)).sort();
        for (const player of game.players)
            expect([...player.library.objects, ...player.hand.objects].map(card => card.name).sort()).toEqual(expected);
        renderer.pixi.ticker.add.mock.lastCall[0]();
        expect(send).toHaveBeenCalledOnce();
        expect(JSON.parse(send.mock.calls[0][1].body as string)).toMatchObject({ api: AIMode.Decisions });
        expect(write).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
});

test.each([false, true])("Commander starts four distinct decks with bots only set to %s", async botsOnly => {
    vi.resetModules();
    vi.clearAllMocks();
    const { form, players, mode, botChat, deckSet, commander, startGame } = stubSetupForm();
    const saved = new Map([["mtg-engine.format", "commander"], ["mtg-engine.commander", "Vaevictis Asmadi"]]);
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("location", new URL("http://playtest.example/?players=2"));
    vi.stubGlobal("localStorage", { getItem: (key: string) => saved.get(key) ?? null, setItem: vi.fn() });
    try {
        await import("~/main");
        expect(startGame).toHaveProperty("textContent", "Start four-player Commander");
        expect(players.parentElement.hidden).toBe(true);
        expect(deckSet.parentElement.hidden).toBe(true);
        expect(commander.parentElement.hidden).toBe(false);
        mode.value = botsOnly ? "spectate" : "play";
        mode.dispatchEvent(new Event("change"));
        expect(commander.parentElement.hidden).toBe(botsOnly);
        botChat.checked = false;
        form.dispatchEvent(new Event("submit", { cancelable: true }));
        await vi.dynamicImportSettled();

        expect(form.parentElement.remove).toHaveBeenCalledOnce();
        const { game } = await import("@engine/Game");
        const { viewingPlayer } = await import("@ui/playerInput");
        expect(game.players).toHaveLength(4);
        expect(game.players.map(player => player.life)).toEqual([40, 40, 40, 40]);
        expect(game.players.map(player => player.hand.objects.length)).toEqual([7, 7, 7, 7]);
        expect(viewingPlayer()).toBe(botsOnly ? null : game.players[0]);
        expect(new Set(game.commander.zone.objects.map(card => card.name)).size).toBe(4);
        if (!botsOnly) expect(game.commander.commanderFor(viewingPlayer()).def.name).toBe("Vaevictis Asmadi");
        expect(location.search).toBe("?players=2");
    } finally { vi.unstubAllGlobals(); }
});

test("match setup preferences survive refreshes before a match starts", async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", {
        getItem: (key: string) => saved.get(key) ?? null,
        setItem: (key: string, value: string) => saved.set(key, value),
    });
    vi.stubGlobal("location", new URL("http://playtest.example/"));
    const reload = async () => {
        vi.resetModules();
        const fields = stubSetupForm();
        await import("~/main");
        return fields;
    };
    try {
        const first = await reload();
        expect(first.players.value).toBe("2");
        expect(first.botChat.checked).toBe(true);
        expect(first.deckSet.append.mock.calls).toEqual([
            [expect.objectContaining({ value: DeckSet.AlphaBeta, textContent: "Alpha/Beta" })],
            [expect.objectContaining({ value: DeckSet.ArabianNights, textContent: "Arabian Nights" })],
            [expect.objectContaining({ value: DeckSet.Antiquities, textContent: "Antiquities" })],
            [expect.objectContaining({ value: DeckSet.Revised, textContent: "Revised" })],
            [expect.objectContaining({ value: DeckSet.Legends, textContent: "Legends" })],
        ]);
        expect(first.draftFormat.append.mock.calls).toContainEqual([
            expect.objectContaining({ value: DraftFormat.Antiquities, textContent: "6 Antiquities · 48 picks" }),
        ]);
        expect(first.draftFormat.append.mock.calls).toContainEqual([
            expect.objectContaining({ value: DraftFormat.Revised, textContent: "3 Revised · 45 picks" }),
        ]);
        expect(first.draftFormat.append.mock.calls).toContainEqual([
            expect.objectContaining({ value: DraftFormat.Legends, textContent: "3 Legends · 45 picks" }),
        ]);
        expect(first.deckSet.value).toBe(DeckSet.AlphaBeta);
        first.players.value = "4";
        first.players.dispatchEvent(new Event("change"));
        expect(first.mode.value).toBe("play");
        first.mode.value = "spectate";
        first.mode.dispatchEvent(new Event("change"));
        first.botChat.checked = false;
        first.botChat.dispatchEvent(new Event("change"));
        first.deckSet.value = DeckSet.ArabianNights;
        first.deckSet.dispatchEvent(new Event("change"));
        expect(saved.get("mtg-engine.deckSet")).toBe(DeckSet.ArabianNights);
        const second = await reload();
        expect(second.mode.value).toBe("spectate");
        expect(second.botChat.checked).toBe(false);
        expect(second.players.value).toBe("4");
        expect(second.deckSet.value).toBe(DeckSet.ArabianNights);
        second.players.value = "2";
        second.players.dispatchEvent(new Event("change"));
        saved.set("mtg-engine.deckSet", "unavailable");
        const third = await reload();
        expect(third.players.value).toBe("2");
        expect(third.mode.value).toBe("spectate");
        expect(third.deckSet.value).toBe(DeckSet.AlphaBeta);
        third.mode.value = "play";
        third.mode.dispatchEvent(new Event("change"));
        expect((await reload()).mode.value).toBe("play");
    } finally { vi.unstubAllGlobals(); }
});

test.each([
    { draftId: DraftFormat.BetaArabianNights, packSizes: [15, 15, 8, 8] },
    { draftId: DraftFormat.Revised, packSizes: [15, 15, 15] },
    { draftId: DraftFormat.Legends, packSizes: [15, 15, 15] },
])("$draftId loads the game before picking, passes private packs, and starts with the built decks", async ({ draftId, packSizes }) => {
    const pickCount = packSizes.reduce((total, size) => total + size, 0);
    vi.resetModules();
    vi.clearAllMocks();
    const loadGame = vi.fn(async () => vi.importActual<typeof import("@engine/root")>("@engine/root"));
    vi.doMock("@engine/root", loadGame);
    const { form, format, draftFormat, mode, players, botChat, created } = stubSetupForm();
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("localStorage", {
        getItem: (key: string) => key === "mtg-engine.draftSpeed" ? DraftSpeed.Fastest : null, setItem: vi.fn(),
    });
    vi.stubGlobal("location", new URL("http://playtest.example/"));
    vi.stubGlobal("ResizeObserver", class {
        observe() {}
        disconnect() {}
    });
    const decisions: DraftRequest[] = [];
    const usage = { input_tokens: 600, output_tokens: 50, total_tokens: 650 };
    const send = vi.fn(async (url: string, init: RequestInit) => {
        expect(loadGame).toHaveBeenCalledOnce();
        expect(renderer.initRenderer).not.toHaveBeenCalled();
        expect(url).toBe("/api/draft");
        const request: DraftRequest = JSON.parse(init.body as string);
        decisions.push(request);
        if (request.kind === DraftDecisionKind.Pick) {
            const strategy = `Build around ${request.pack[0].name} after pack ${request.round}, pick ${request.pick}.`;
            return Response.json({ answer: { id: request.pack[0].id, colours: ["R"], archetype: "Red tempo", strategy }, usage });
        }
        const cards = request.pool.slice(0, 23).map(card => card.id);
        return Response.json({ answer: { cards, basicLands: [0, 0, 0, 17, 0], guidance: "Red tempo" }, usage });
    });
    vi.stubGlobal("fetch", send);
    try {
        await import("~/main");
        format.value = "draft";
        format.dispatchEvent(new Event("change"));
        expect(players.parentElement.hidden).toBe(true);
        expect(players.value).toBe("2");
        expect(draftFormat.value).toBe(DraftFormat.BetaArabianNights);
        expect(draftFormat.parentElement.hidden).toBe(false);
        draftFormat.value = draftId;
        mode.value = "spectate";
        botChat.checked = false;
        form.dispatchEvent(new Event("submit", { cancelable: true }));
        await vi.waitFor(() => expect(form.parentElement.remove).toHaveBeenCalledOnce(), { timeout: 5000 });
        const board = created.find(element => element.className === "draft-board");
        expect(board.append.mock.calls[0]).toHaveLength(4);
        const packs = created.filter(element => element.className === "draft-pack-fan");
        expect(packs).toHaveLength(4);
        expect(packs.every(pack => pack.replaceChildren.mock.calls[0].length === packSizes[0])).toBe(true);
        const stacks = created.filter(element => element.className === "draft-stack-cards");
        expect(stacks.reduce((total, stack) => total + stack.append.mock.calls.length, 0)).toBe(pickCount * 4);
        const cards = created.filter(element => element.className === "draft-card");
        expect(cards.every(card => card.append.mock.calls[0][1].tagName === "canvas")).toBe(true);
        const summary = created.find(element => element.tagName === "summary");
        expect(summary.textContent).toBe("AI tokens this draft · 111,800 · est. $0.2924");
        const { game } = await import("@engine/Game");
        expect(game.players).toHaveLength(4);
        const builds = decisions.filter(decision => decision.kind === DraftDecisionKind.Build);
        expect(builds).toHaveLength(4);
        expect(new Set(builds.flatMap(build => build.pool.map(card => card.id))).size).toBe(pickCount * 4);
        for (const [seat, build] of builds.entries()) {
            expect(build.plan).toEqual({
                colours: ["R"], archetype: "Red tempo",
                strategy: `Build around ${build.pool.at(-2).name} after pack ${packSizes.length}, pick ${packSizes.at(-1) - 1}.`,
            });
            expect(build.pool).toHaveLength(pickCount);
            const { hand, library } = game.players[seat];
            expect([...hand.objects, ...library.objects].map(card => card.name).sort()).toEqual([
                ...build.pool.slice(0, 23).map(card => card.name), ...Array<string>(17).fill("Mountain"),
            ].sort());
        }
        expect(decisions.filter(decision => decision.kind === DraftDecisionKind.Pick)).toHaveLength((pickCount - packSizes.length) * 4);
        for (const decision of decisions.slice(0, 4)) expect(decision.manaCurve).toEqual(Array<number>(8).fill(0));
        const firstPacks = decisions.slice(0, 4).map(decision => decision.kind === DraftDecisionKind.Pick
            ? decision.pack.map(card => card.id) : []);
        expect(new Set(firstPacks.flat()).size).toBe(60);
        for (const [seat, decision] of decisions.slice(4, 8).entries()) {
            if (decision.kind !== DraftDecisionKind.Pick) throw new Error("Expected a pick.");
            expect(decision.pack.map(card => card.id)).toEqual(firstPacks[(seat + 3) % 4].slice(1));
            expect(decision.pool.map(card => card.id)).toEqual(firstPacks[seat].slice(0, 1));
            expect(decision.manaCurve.reduce((total, count) => total + count, 0)).toBe(decision.pool[0].type.includes("Land") ? 0 : 1);
            expect(decision.plan).toEqual({
                colours: ["R"], archetype: "Red tempo", strategy: `Build around ${decision.pool[0].name} after pack 1, pick 1.`,
            });
        }
        const visiblePlans = created.filter(element => element.className === "draft-plan-body");
        expect(visiblePlans).toHaveLength(4);
        for (const [seat, plan] of visiblePlans.entries()) expect(plan.textContent).toContain(builds[seat].plan.strategy);
        const curves = created.filter(element => element.className === "draft-curve-bars");
        expect(curves).toHaveLength(4);
        for (const [seat, curve] of curves.entries()) {
            const counts = curve.append.mock.calls.map(([column]) => Number(column.append.mock.calls[0][0].textContent));
            expect(counts).toHaveLength(8);
            expect(builds[seat].manaCurve).toEqual(counts);
            expect(counts.reduce((total, count) => total + count, 0)).toBe(builds[seat].pool.filter(card => !card.type.includes("Land")).length);
            expect(counts[0]).toBe(builds[seat].pool.filter(card => !card.type.includes("Land") && card.cost === "{0}").length);
        }
    } finally {
        vi.doUnmock("@engine/root");
        vi.unstubAllGlobals();
    }
});
