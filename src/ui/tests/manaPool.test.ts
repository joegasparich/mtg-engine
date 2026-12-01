import Game,{ game } from "@engine/Game";
import gameEventManager from "@engine/events/GameEventManager";
import { GameEvent_AddMana } from "@engine/events/GameEvent_AddMana";
import { startMainPhase,passPriorityRound } from "@engine/tests/testData";
import { createManaPoolDisplay } from "@ui/manaPool";
import * as cardSymbols from "@ui/cardSymbols";

test("the board badge renders your floating mana, groups symbols and hides when the pool empties", () => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    startMainPhase();
    const ctx = { setTransform: vi.fn(), clearRect: vi.fn(), beginPath: vi.fn(), roundRect: vi.fn(), fill: vi.fn(),
        fillText: vi.fn(), measureText: (text: string) => ({ width: text.length * 9 }) };
    const status = { textContent: "", setAttribute: vi.fn(), remove: vi.fn() };
    vi.stubGlobal("window", { devicePixelRatio: 2 });
    vi.stubGlobal("document", { body: { append: vi.fn() },
        createElement: (tag: string) => tag === "canvas" ? { getContext: () => ctx } : status });
    const icons = vi.spyOn(cardSymbols, "drawCardSymbol").mockImplementation(() => {});
    try {
        const display = createManaPoolDisplay(player);
        expect(display.visible).toBe(false);
        expect(display.eventMode).toBe("none");
        gameEventManager.addEvent(new GameEvent_AddMana(player, [1, 2, 0, 0, 0, 4]));
        expect(display.visible).toBe(true);
        expect(icons.mock.calls.map(call => call[1])).toEqual(["W", "U", "U", "C"]);
        expect(display.texture.width).toBeGreaterThan(4 * 17);
        expect(ctx.fillText.mock.calls[0][0]).toBe("4×");
        gameEventManager.addEvent(new GameEvent_AddMana(opponent, [0, 0, 8, 0, 0, 0]));
        expect(icons).toHaveBeenCalledTimes(4);
        gameEventManager.addEvent(new GameEvent_AddMana(player, [0, 1, 0, 0, 0, 0]));
        expect(status.textContent).toBe("White mana 3× Blue mana 4× Colorless mana");
        expect(icons.mock.calls.slice(4).map(call => call[1])).toEqual(["W", "U", "C"]);
        passPriorityRound();
        expect(display.visible).toBe(false);
        expect(status.textContent).toBe("");
    } finally {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    }
});
