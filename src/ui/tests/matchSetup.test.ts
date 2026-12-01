import { AIMode,DecisionModel } from "~/ai/decisionModel.mjs";

const renderer = vi.hoisted(() => ({
    initRenderer: vi.fn(), default: { init: vi.fn() },
    uiRoot: { onPlayerAdded: vi.fn(), addAIStatus: vi.fn(() => ({ status: vi.fn() })) },
    pixi: { ticker: { add: vi.fn<(callback: () => void) => void>() } },
}));
vi.mock("@ui/UIRoot", () => renderer);

test.each([[2, false], [2, true], [4, false], [4, true]] as const)(
    "%i seats, bots only %s starts on submit and sends every bot's opening hand on the first tick",
    async (count, botsOnly) => {
        vi.resetModules();
        vi.clearAllMocks();
        const players = Object.assign(new EventTarget(), { value: "2" });
        const mode = Object.assign(new EventTarget(), { value: "play" });
        const form = Object.assign(new EventTarget(), {
            elements: { namedItem: (key: string) => key === "players" ? players : mode },
            querySelector: () => ({ append: vi.fn() }), parentElement: { remove: vi.fn() },
        });
        vi.stubGlobal("document", {
            querySelector: () => form,
            createElement: () => Object.assign(new EventTarget(), { append: vi.fn() }),
        });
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
            players.value = String(count);
            mode.value = botsOnly ? "spectate" : "play";
            form.dispatchEvent(new Event("submit", { cancelable: true }));
            await vi.dynamicImportSettled();
            expect(form.parentElement.remove).toHaveBeenCalledOnce();
            const { game } = await import("@engine/Game");
            const { viewingPlayer } = await import("@ui/playerInput");
            expect(game.players).toHaveLength(count);
            expect(viewingPlayer()).toBe(botsOnly ? null : game.players[0]);
            const bots = game.players.filter(player => player !== viewingPlayer());
            expect(new Set(bots.map(bot => bot.name)).size).toBe(bots.length);
            expect(bots.every(bot => !bot.name.startsWith("Player "))).toBe(true);
            expect(renderer.uiRoot.addAIStatus.mock.calls).toHaveLength(bots.length);
            renderer.pixi.ticker.add.mock.lastCall[0]();
            expect(send).toHaveBeenCalledTimes(bots.length);
            expect(send.mock.calls.map(([, init]) => JSON.parse(init.body as string))).toEqual(bots.map(() =>
                expect.objectContaining({ api: AIMode.Decisions, model: DecisionModel.Luna })));
            await vi.waitFor(() => expect(bots.some(bot => {
                const decision = game.currentDecision(bot);
                return decision && "sourceName" in decision && decision.sourceName === "Opening hand";
            })).toBe(false));
        } finally { vi.unstubAllGlobals(); }
    });

test("player count and game mode survive refreshes before a match starts", async () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", {
        getItem: (key: string) => saved.get(key) ?? null,
        setItem: (key: string, value: string) => saved.set(key, value),
    });
    vi.stubGlobal("location", new URL("http://playtest.example/"));
    const reload = async () => {
        vi.resetModules();
        const players = Object.assign(new EventTarget(), { value: "2" });
        const mode = Object.assign(new EventTarget(), { value: "play" });
        const form = Object.assign(new EventTarget(), {
            elements: { namedItem: (key: string) => key === "players" ? players : mode }, querySelector: () => ({ append: vi.fn() }),
        });
        vi.stubGlobal("document", {
            querySelector: () => form,
            createElement: () => Object.assign(new EventTarget(), { append: vi.fn() }),
        });
        await import("~/main");
        return { players, mode };
    };
    try {
        const first = await reload();
        expect(first.players.value).toBe("2");
        first.players.value = "4";
        first.players.dispatchEvent(new Event("change"));
        expect(first.mode.value).toBe("play");
        first.mode.value = "spectate";
        first.mode.dispatchEvent(new Event("change"));
        const second = await reload();
        expect(second.mode.value).toBe("spectate");
        expect(second.players.value).toBe("4");
        second.players.value = "2";
        second.players.dispatchEvent(new Event("change"));
        const third = await reload();
        expect(third.players.value).toBe("2");
        expect(third.mode.value).toBe("spectate");
        third.mode.value = "play";
        third.mode.dispatchEvent(new Event("change"));
        expect((await reload()).mode.value).toBe("play");
    } finally { vi.unstubAllGlobals(); }
});
