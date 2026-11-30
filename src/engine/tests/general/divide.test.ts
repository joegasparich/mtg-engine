import { makeAbility } from "@engine/abilities";
import { Rounding } from "@engine/abilities/parts/AbilityPart_Arithmetic";
import Game,{ game } from "@engine/Game";
import { addTestCard,GRIZZLY_BEARS } from "@engine/tests/testData";
import { cardData } from "~/index";

test("divides by the current selection count before signalling the next part", () => {
    Game.init();
    const owner = game.addPlayer([]);
    const source = addTestCard(cardData[GRIZZLY_BEARS], owner, owner.hand);
    const ability = makeAbility({ parts: {
        AbilityPart_Divide: { value: 49, divisor: { countFrom: "SELECTED" }, rounding: Rounding.Down, saveAs: "RESULT", outSignal: "DONE" },
        AbilityPart_ReadValue: { inSignal: "DONE", value: "RESULT", saveAs: "SNAPSHOT" },
    } }, source);
    for (const [count, expected] of [[49, [1]], [3, [16]], [0, []]] as const) {
        ability.slate.SELECTED = Array.from({ length: count }, (_, i) => i);
        ability.fireSignal("default");
        expect(ability.slate.RESULT).toEqual(expected);
        expect(ability.slate.SNAPSHOT).toEqual(expected);
    }
});
