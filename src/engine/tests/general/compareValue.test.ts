import { makeAbility } from "@engine/abilities";
import { ComparisonOperator } from "@engine/abilities/NumericComparison";
import Game,{ game } from "@engine/Game";
import { addTestCard,GRIZZLY_BEARS } from "@engine/tests/testData";
import { cardData } from "~/index";

test.each([
    { operator: ComparisonOperator.LessThan, matches: [-1] },
    { operator: ComparisonOperator.LessThanOrEqual, matches: [-1, 0] },
    { operator: ComparisonOperator.GreaterThan, matches: [1] },
    { operator: ComparisonOperator.EqualTo, matches: [0] },
])("fires only when the numeric input matches $operator zero", ({ operator, matches }) => {
    Game.init();
    const owner = game.addPlayer([]);
    const source = addTestCard(cardData[GRIZZLY_BEARS], owner, owner.hand);
    const ability = makeAbility({ parts: {
        AbilityPart_CompareValue: { inSignal: "CHECK", value: "INPUT", operator, compareTo: "LIMIT", outSignal: "MATCH" },
        AbilityPart_ReadValue: { inSignal: "MATCH", value: "INPUT", saveAs: "MATCHED" },
    } }, source);
    ability.slate.LIMIT = [0];
    const matched = [];
    for (const value of [-1, 0, 1, "0", undefined]) {
        ability.slate.INPUT = [value];
        delete ability.slate.MATCHED;
        ability.fireSignal("CHECK");
        if (ability.slate.MATCHED)
            matched.push(...ability.slate.MATCHED);
    }
    expect(matched).toEqual(matches);
});
