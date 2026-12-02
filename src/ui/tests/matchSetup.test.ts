import { AIMode,DecisionModel } from "~/ai/decisionModel.mjs";
import type { BotPersonality } from "~/ai/botPersonalities";
import { quickTestDeck } from "~/decks/quickTest";
import { DeckSet,deckSets,DeckStyle } from "~/decks/deckCollections";

const renderer = vi.hoisted(() => ({
    initRenderer: vi.fn(), default: { init: vi.fn() },
    uiRoot: { onPlayerAdded: vi.fn(), addAIStatus: vi.fn(() => ({ status: vi.fn() })),
        addTableChat: vi.fn<(personalities: ReadonlyMap<number, BotPersonality>) => void>() },
    pixi: { ticker: { add: vi.fn<(callback: () => void) => void>() } },
}));
vi.mock("@ui/UIRoot", () => renderer);

function stubSetupForm() {
    const fields = {
        startGame: Object.assign(new EventTarget(), { disabled: false }),
        quickTest: Object.assign(new EventTarget(), { disabled: false }),
        players: Object.assign(new EventTarget(), { value: "2" }),
        mode: Object.assign(new EventTarget(), { value: "play" }),
        botChat: Object.assign(new EventTarget(), { checked: true }),
        deckSet: Object.assign(new EventTarget(), { value: "", append: vi.fn() }),
        deckStyle: Object.assign(new EventTarget(), { value: "", append: vi.fn() }),
    };
    const form = Object.assign(new EventTarget(), {
        elements: { namedItem: (key: keyof typeof fields) => fields[key] },
        querySelector: () => ({ append: vi.fn() }), parentElement: { remove: vi.fn() },
    });
    vi.stubGlobal("document", {
        querySelector: () => form,
        createElement: () => Object.assign(new EventTarget(), { append: vi.fn() }),
    });
    return { form, ...fields };
}

test.each([
    [2, false, true, DeckStyle.Archetypes],
    [2, true, true, DeckStyle.Meta],
    [4, false, true, DeckStyle.Meta],
    [4, true, true, DeckStyle.Archetypes],
    [4, true, false, DeckStyle.Meta],
] as const)(
    "%i seats, bots only %s, chat %s starts with %s decks and sends the bots' opening hands on the first tick",
    async (count, botsOnly, chatEnabled, style) => {
        vi.resetModules();
        vi.clearAllMocks();
        const { form, players, mode, botChat, deckSet, deckStyle } = stubSetupForm();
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
            botChat.checked = chatEnabled;
            deckStyle.value = style;
            form.dispatchEvent(new Event("submit", { cancelable: true }));
            await vi.dynamicImportSettled();
            expect(form.parentElement.remove).toHaveBeenCalledOnce();
            const { game } = await import("@engine/Game");
            const { viewingPlayer } = await import("@ui/playerInput");
            expect(game.players).toHaveLength(count);
            const availableDecks = new Map(deckSets[DeckSet.AlphaBeta].collections[style].map(({ cards, guidance }) => [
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
            expect(renderer.uiRoot.addTableChat).toHaveBeenCalledTimes(chatEnabled ? 1 : 0);
            const personalities = renderer.uiRoot.addTableChat.mock.lastCall?.[0];
            if (chatEnabled) {
                expect([...personalities.keys()]).toEqual(bots.map(bot => bot.id));
                expect([...personalities.values()].map(personality => personality.name)).toEqual(bots.map(bot => bot.name));
            }
            renderer.pixi.ticker.add.mock.lastCall[0]();
            expect(send).toHaveBeenCalledTimes(bots.length);
            for (const [index, [, init]] of send.mock.calls.entries()) {
                const bot = bots[index];
                const request = JSON.parse(init.body as string);
                expect(request).toMatchObject({ api: AIMode.Decisions, model: DecisionModel.Luna });
                const choices = JSON.stringify(request.questions);
                expect(choices.includes("Send a table chat message")).toBe(chatEnabled);
                expect(choices.includes("Send a message and wait 1 second for a response")).toBe(chatEnabled);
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
        expect(first.deckSet.append.mock.calls).toEqual([[expect.objectContaining({ value: DeckSet.AlphaBeta, textContent: "Alpha/Beta" })]]);
        expect(first.deckStyle.append.mock.calls).toEqual(Object.values(DeckStyle).map(style =>
            [expect.objectContaining({ value: style, textContent: style })]));
        expect(first.deckStyle.value).toBe(DeckStyle.Archetypes);
        first.players.value = "4";
        first.players.dispatchEvent(new Event("change"));
        expect(first.mode.value).toBe("play");
        first.mode.value = "spectate";
        first.mode.dispatchEvent(new Event("change"));
        first.botChat.checked = false;
        first.botChat.dispatchEvent(new Event("change"));
        first.deckSet.dispatchEvent(new Event("change"));
        first.deckStyle.value = DeckStyle.Meta;
        first.deckStyle.dispatchEvent(new Event("change"));
        expect(saved.get("mtg-engine.deckSet")).toBe(DeckSet.AlphaBeta);
        const second = await reload();
        expect(second.mode.value).toBe("spectate");
        expect(second.botChat.checked).toBe(false);
        expect(second.players.value).toBe("4");
        expect(second.deckStyle.value).toBe(DeckStyle.Meta);
        second.players.value = "2";
        second.players.dispatchEvent(new Event("change"));
        saved.set("mtg-engine.deckSet", "unavailable");
        saved.set("mtg-engine.deckStyle", "unavailable");
        const third = await reload();
        expect(third.players.value).toBe("2");
        expect(third.mode.value).toBe("spectate");
        expect(third.deckSet.value).toBe(DeckSet.AlphaBeta);
        expect(third.deckStyle.value).toBe(DeckStyle.Archetypes);
        third.mode.value = "play";
        third.mode.dispatchEvent(new Event("change"));
        expect((await reload()).mode.value).toBe("play");
    } finally { vi.unstubAllGlobals(); }
});
