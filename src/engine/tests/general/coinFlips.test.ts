import gameEventManager,{ GameEventType } from "@engine/events/GameEventManager";
import { CoinSide } from "@engine/events/GameEvent_CoinFlipped";
import { GameRecordType } from "@engine/events/GameRecord";
import Game,{ game } from "@engine/Game";
import { addTestCard,GRIZZLY_BEARS,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";
import { vi } from "vitest";

test.each([
    [0, 0.49, CoinSide.Heads, CoinSide.Heads, true],
    [1, 0.49, CoinSide.Tails, CoinSide.Heads, false],
    [0, 0.5, CoinSide.Heads, CoinSide.Tails, false],
    [1, 0.5, CoinSide.Tails, CoinSide.Tails, true],
] as const)("a coin call of %s with random value %s reports the side and invokes the right signal", (index, sample, called, result, won) => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    const source = addTestCard({
        ...cardData[GRIZZLY_BEARS],
        abilities: [{ parts: {
            AbilityPart_Effect_FlipCoin: { inSignal: "FLIP", winSignal: "WON", loseSignal: "LOST" },
            AbilityPart_SaveValue: [
                { inSignal: "WON", saveAs: "WON", literal: true },
                { inSignal: "LOST", saveAs: "WON", literal: false },
            ],
        } }],
    }, player, player.battlefield);
    startMainPhase();
    const log = vi.fn();
    gameEventManager.onGamePerformed(GameEventType.Log, log);
    const random = vi.spyOn(Math, "random").mockReturnValue(sample);
    try {
        const [ability] = source.abilities;
        ability.fireSignal("FLIP");
        const choice = game.pendingOptionChoice;
        expect(choice?.options).toEqual(["Heads", "Tails"]);
        expect(choice.player).toBe(player);
        choice.submit(opponent, index);
        choice.submit(player, 2);
        expect(game.pendingOptionChoice).toBe(choice);
        expect(random).not.toHaveBeenCalled();
        expect(log).not.toHaveBeenCalled();
        expect(gameEventManager.records.thisTurn(GameRecordType.CoinFlipped)).toEqual([]);

        choice.submit(player, index);
        expect(random).toHaveBeenCalledTimes(1);
        expect(ability.slate.WON).toEqual([won]);
        expect(log).toHaveBeenCalledWith(expect.objectContaining({
            label: expect.stringContaining(`called ${called} for ${source.name}. The coin landed ${result}.`),
        }));
        expect(gameEventManager.records.thisTurn(GameRecordType.CoinFlipped)).toEqual([
            { type: GameRecordType.CoinFlipped, player, sourceName: source.name, called, result },
        ]);
        expect(game.pendingOptionChoice).toBeNull();
    } finally {
        random.mockRestore();
    }
});
