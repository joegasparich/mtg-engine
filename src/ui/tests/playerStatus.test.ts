import Game,{ game } from "@engine/Game";
import { DecisionModel } from "~/ai/decisionModel.mjs";
import { estimatedDecisionCostUSD } from "~/ai/decisionUsage";
import { ManaColour } from "@engine/mana";
import { addTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { GameEvent_Advance } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import { cardData } from "~/index";
import { createDecisionUsageCounter,createPlayerStatus } from "@ui/playerStatus";

test.each([[272_000, 0.02385], [272_001, 0.0477002]])("prices %i input tokens at the applicable per-request rate", (input, expected) => {
    // 40k cache reads, 10k writes and the remaining ordinary input. Decisions output is free.
    expect(estimatedDecisionCostUSD({ input_tokens: input, output_tokens: 5, total_tokens: input + 5,
        input_tokens_details: { cached_tokens: 40_000, cache_write_tokens: 10_000 } }, DecisionModel.Luna)).toBeCloseTo(expected, 10);
});

test("the per-game counter totals reported usage and breaks out cache tokens within input", () => {
    const append = vi.fn();
    vi.stubGlobal("document", { createElement: () => ({ textContent: "", append }) });
    try {
        const counter = createDecisionUsageCounter();
        const [summary, breakdown] = append.mock.lastCall;
        expect(summary.textContent).toBe("AI tokens this game · 0 · est. $0.00");
        counter.recordUsage({ input_tokens: 80, output_tokens: 0, total_tokens: 80, input_tokens_details: { cached_tokens: 12, cache_write_tokens: 8 } }, DecisionModel.Luna);
        counter.recordUsage({ input_tokens: 15, output_tokens: 2, total_tokens: 17 }, DecisionModel.Luna);
        expect(summary.textContent).toBe("AI tokens this game · 97 · est. $0.000009");
        expect(breakdown.textContent).toContain("95 input · 2 output");
        expect(breakdown.textContent).toContain("12 cache read · 8 cache write");
        counter.recordUsage(undefined, DecisionModel.Luna);
        expect(summary.textContent).toBe("AI tokens this game · 97+ · est. $0.000009+");
        expect(breakdown.textContent).toContain("Usage unavailable for 1 response");
    } finally { vi.unstubAllGlobals(); }
});

test("Channel immediately updates the displayed life total for each payment while the caster keeps priority", () => {
    Game.init();
    const caster = game.addPlayer([]);
    const opponent = game.addPlayer([], "Maya");
    startMainPhase();
    const channel = addTestCard(cardData.find(card => card.name === "Channel"), caster, caster.hand);
    expect(game.stack.spellCast(caster, channel)).toBe(true);
    passPriorityRound();

    const createElement = () => ({ textContent: "", dataset: {}, setAttribute: vi.fn(), append: vi.fn() });
    vi.stubGlobal("document", { createElement });
    try {
        const { element: casterTile, life: casterLife } = createPlayerStatus(caster);
        const { element: opponentTile, life: opponentLife } = createPlayerStatus(opponent);
        const [casterName] = vi.mocked(casterTile.append).mock.lastCall as unknown as ReturnType<typeof createElement>[];
        const [opponentName] = vi.mocked(opponentTile.append).mock.lastCall as unknown as ReturnType<typeof createElement>[];
        expect(casterName.textContent).toBe("You");
        expect(opponentName.textContent).toBe("Maya");
        expect(casterName.setAttribute).toHaveBeenLastCalledWith("aria-current", "true");
        expect(opponentName.setAttribute).toHaveBeenLastCalledWith("aria-current", "false");
        const [action] = game.getSpecialActions(caster);
        expect(casterLife.textContent).toBe("20");
        for (const payments of [1, 2]) {
            game.takeSpecialAction(caster, action);
            expect(game.priorityPlayer).toBe(caster);
            expect(casterLife.textContent).toBe(String(20 - payments));
            expect(caster.manaPool[ManaColour.Colourless]).toBe(payments);
            expect(opponentLife.textContent).toBe("20");
        }
        gameEventManager.addEvent(new GameEvent_Advance(caster));
        expect(casterName.setAttribute).toHaveBeenLastCalledWith("aria-current", "false");
        expect(opponentName.setAttribute).toHaveBeenLastCalledWith("aria-current", "true");
    } finally {
        vi.unstubAllGlobals();
    }
});

test("includes billed output and cache rates for Responses", () => {
    expect(estimatedDecisionCostUSD({ input_tokens: 100, output_tokens: 20, total_tokens: 120,
        input_tokens_details: { cached_tokens: 5, cache_write_tokens: 15 } }, DecisionModel.Sol)).toBeCloseTo(0.000398, 10);
});
