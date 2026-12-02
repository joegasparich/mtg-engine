import { GrammarProperty,makeAbility } from "@engine/abilities";
import { ExtremumOperator } from "@engine/abilities/Extremum";
import { GameLossReason } from "@engine/events/GameEvent_LoseGame";
import Game,{ game } from "@engine/Game";
import { addTestCard,GRIZZLY_BEARS } from "@engine/tests/testData";
import { cardData } from "~/index";

test("chooses among the tied players with the least life in the supplied list", () => {
    Game.init();
    const controller = game.addPlayer([], "Controller");
    const first = game.addPlayer([], "First");
    const second = game.addPlayer([], "Second");
    const eliminated = game.addPlayer([], "Eliminated");
    const source = addTestCard(cardData[GRIZZLY_BEARS], controller, controller.battlefield);
    first.life = second.life = 10;
    eliminated.life = 0;
    eliminated.lossReason = GameLossReason.LifeTotal;

    const ability = makeAbility({ parts: {
        AbilityPart_ChoosePlayerByValue: {
            playersFrom: "PLAYERS", operator: ExtremumOperator.Least, value: GrammarProperty.Life,
            saveAs: "CHOSEN", outSignal: "NEXT",
        },
        AbilityPart_ReadValue: { inSignal: "NEXT", value: "CHOSEN", saveAs: "RESULT" },
    } }, source);
    ability.slate.PLAYERS = [controller, first, eliminated, second, first];
    ability.fireSignal("default");
    const choice = game.pendingOptionChoice;
    expect(choice).toMatchObject({ player: controller, options: ["First", "Second"] });
    expect(ability.slate.RESULT).toBeUndefined();
    choice.submit(controller, 1);
    expect(ability.slate.RESULT).toEqual([second]);

    ability.slate.PLAYERS = [controller, eliminated];
    ability.fireSignal("default");
    expect(ability.slate.RESULT).toEqual([controller]);
    expect(game.pendingOptionChoice).toBeNull();
});
