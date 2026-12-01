import { copyAbilityForResolution,makeAbility } from "@engine/abilities";
import { resolveAbilityAmount,Rounding } from "@engine/abilities/AbilityAmount";
import Game,{ game } from "@engine/Game";
import { addTestCard,GRIZZLY_BEARS } from "@engine/tests/testData";
import { ZoneKind } from "@engine/Zone";
import { CardType } from "~/defs";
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

test("a calculated amount reads live selections during layer setup and saved selections on a stack occurrence", () => {
    Game.init();
    const owner = game.addPlayer([]);
    const bear = cardData[GRIZZLY_BEARS];
    const source = addTestCard(bear, owner, owner.battlefield);
    const ability = makeAbility({ parts: {
        AbilityPart_SelectObjects: {
            continuous: true,
            zone: ZoneKind.Battlefield, predicate: { cardType: CardType.Creature }, saveAs: "CREATURES",
        },
        AbilityPart_Divide: {
            continuous: true, value: { countFrom: "CREATURES" }, divisor: 2, rounding: Rounding.Up, saveAs: "BONUS",
        },
    } }, source);
    expect(resolveAbilityAmount("BONUS", ability)).toBe(1);
    ability.setup();
    const occurrence = copyAbilityForResolution(ability, owner, {});
    addTestCard(bear, owner, owner.battlefield);
    addTestCard(bear, owner, owner.battlefield);
    ability.fireSignal("default");
    expect(ability.slate.BONUS).toEqual([2]);
    expect(resolveAbilityAmount("BONUS", occurrence)).toBe(1);
});
