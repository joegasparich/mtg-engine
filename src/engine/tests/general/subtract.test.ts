import { makeAbility } from "@engine/abilities";
import { resolveAbilityAmount } from "@engine/abilities/AbilityAmount";
import Game,{ game } from "@engine/Game";
import { addTestCard,FOREST } from "@engine/tests/testData";
import { cardData } from "~/index";

test.each([false, true])("subtraction reads both operands from the slate (continuous = %s)", continuous => {
    Game.init();
    const player = game.addPlayer([]);
    const source = addTestCard(cardData[FOREST], player, player.battlefield);
    const ability = makeAbility({ parts: {
        AbilityPart_Subtract: { continuous, value: { countFrom: "CARDS" }, subtract: "OFFSET", saveAs: "RESULT" },
    } }, source);
    ability.setup();
    ability.slate.CARDS = [source];
    for (const [offset, expected] of [[3, -2], [0, 1], [undefined, undefined]] as const) {
        ability.slate.OFFSET = offset === undefined ? [] : [offset];
        if (!continuous) ability.fireSignal("default");
        expect(resolveAbilityAmount("RESULT", ability)).toBe(expected);
    }
});
