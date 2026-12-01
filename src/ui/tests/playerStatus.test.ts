import Game,{ game } from "@engine/Game";
import { ManaColour } from "@engine/mana";
import { addTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";
import { createPlayerStatusLabel } from "@ui/playerStatus";

test("Channel immediately updates the displayed life total for each payment while the caster keeps priority", () => {
    Game.init();
    const caster = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    startMainPhase();
    const channel = addTestCard(cardData.find(card => card.name === "Channel"), caster, caster.hand);
    expect(game.stack.spellCast(caster, channel)).toBe(true);
    passPriorityRound();

    vi.stubGlobal("document", { createElement: () => ({ textContent: "", setAttribute: vi.fn() }) });
    try {
        const casterLabel = createPlayerStatusLabel(caster);
        const opponentLabel = createPlayerStatusLabel(opponent);
        const [action] = game.getSpecialActions(caster);
        expect(casterLabel.textContent).toBe("Player 0 · 20 life");
        for (const payments of [1, 2]) {
            game.takeSpecialAction(caster, action);
            expect(game.priorityPlayer).toBe(caster);
            expect(casterLabel.textContent).toBe(`Player 0 · ${20 - payments} life`);
            expect(caster.manaPool[ManaColour.Colourless]).toBe(payments);
            expect(opponentLabel.textContent).toBe("Player 1 · 20 life");
        }
    } finally {
        vi.unstubAllGlobals();
    }
});
