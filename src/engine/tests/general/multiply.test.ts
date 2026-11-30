import { makeAbility } from "@engine/abilities";
import { Rounding } from "@engine/abilities/parts/AbilityPart_Arithmetic";
import Game,{ game } from "@engine/Game";
import { addTestCard,GRIZZLY_BEARS } from "@engine/tests/testData";
import { cardData } from "~/index";

test.each([
    { value: 19, factor: 0.5, rounding: Rounding.Up, expected: [10] },
    { value: 19, factor: 0.5, rounding: Rounding.Down, expected: [9] },
    { value: -3, factor: 0.5, rounding: Rounding.Up, expected: [-1] },
    { value: -3, factor: 0.5, rounding: Rounding.Down, expected: [-2] },
    { value: 4, factor: 3, rounding: undefined, expected: [12] },
    { value: 0, factor: 0.5, rounding: undefined, expected: [0] },
    { value: 1, factor: 0.5, rounding: undefined, expected: [] },
    { value: "invalid", factor: 2, rounding: Rounding.Up, expected: [] },
])("multiplies $value by $factor with rounding $rounding", ({ value, factor, rounding, expected }) => {
    Game.init();
    const owner = game.addPlayer([]);
    const source = addTestCard(cardData[GRIZZLY_BEARS], owner, owner.hand);
    const ability = makeAbility({ parts: {
        AbilityPart_Multiply: { value: "INPUT", factor, rounding, saveAs: "RESULT", outSignal: "DONE" },
        AbilityPart_ReadValue: { inSignal: "DONE", value: "RESULT", saveAs: "SNAPSHOT" },
    } }, source);
    ability.slate.INPUT = [value];
    ability.slate.RESULT = [42];
    ability.fireSignal("default");
    expect(ability.slate.RESULT).toEqual(expected);
    expect(ability.slate.SNAPSHOT).toEqual(expected);
});
