import { GrammarProperty,makeAbility } from "@engine/abilities";
import { ExtremumOperator } from "@engine/abilities/parts/AbilityPart_ChooseObjectByValue";
import { CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import Game,{ game } from "@engine/Game";
import { addTestCard,GRIZZLY_BEARS } from "@engine/tests/testData";
import { cardData } from "~/index";

test.each([
    { operator: ExtremumOperator.Least, value: GrammarProperty.Power, index: 0 },
    { operator: ExtremumOperator.Greatest, value: GrammarProperty.Toughness, index: 1 },
    { operator: ExtremumOperator.Least, value: GrammarProperty.ManaValue, index: 1 },
])("selects the $operator $value from the supplied list and clears an empty result", ({ operator, value, index }) => {
    Game.init();
    const player = game.addPlayer([]);
    const bears = cardData[GRIZZLY_BEARS];
    const source = addTestCard(bears, player, player.battlefield);
    const cards = [
        addTestCard({ ...bears, power: -1, toughness: 1, cost: "{4}" }, player, player.battlefield),
        addTestCard({ ...bears, power: 3, toughness: 5, cost: "{1}" }, player, player.battlefield),
    ];
    const ability = makeAbility({ parts: {
        AbilityPart_ChooseObjectByValue: { objectsFrom: "OPTIONS", operator, value, saveAs: "CHOSEN" },
    } }, source);
    ability.slate.OPTIONS = [...cards, cards[index]];
    ability.fireSignal("default");
    expect(ability.slate.CHOSEN).toEqual([cards[index]]);
    expect(game.pendingResolutionChoice).toBeNull();
    ability.slate.OPTIONS = [];
    ability.fireSignal("default");
    expect(ability.slate.CHOSEN).toEqual([]);
});

test("a tie in hand offers only the ranked cards to the controller and signals after their choice", () => {
    Game.init();
    const player = game.addPlayer([]);
    const bears = cardData[GRIZZLY_BEARS];
    const source = addTestCard(bears, player, player.battlefield);
    const tied = [1, 2].map(() => addTestCard(bears, player, player.hand));
    const smaller = addTestCard({ ...bears, power: 0 }, player, player.hand);
    const ability = makeAbility({ parts: {
        AbilityPart_ChooseObjectByValue: { objectsFrom: "OPTIONS", operator: ExtremumOperator.Greatest,
            value: GrammarProperty.Power, prompt: "Choose a card.", saveAs: "CHOSEN", outSignal: "NEXT" },
        AbilityPart_ReadValue: { inSignal: "NEXT", value: "CHOSEN", saveAs: "RESULT" },
    } }, source);
    ability.slate.OPTIONS = [smaller, ...tied];
    ability.fireSignal("default");
    const choice = game.pendingResolutionChoice;
    expect(choice.visibility).toBe(CardChoiceVisibility.Private);
    expect(choice.options).toEqual(tied);
    expect(choice.canChoose([smaller])).toBe(false);
    expect(ability.slate.RESULT).toBeUndefined();
    choice.submit(player, [tied[1]]);
    expect(ability.slate.RESULT).toEqual([tied[1]]);
});
