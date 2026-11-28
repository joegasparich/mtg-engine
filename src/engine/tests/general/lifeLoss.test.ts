import { makeAbility } from "@engine/abilities";
import Game,{ game } from "@engine/Game";
import { addTestCard,GRIZZLY_BEARS } from "@engine/tests/testData";
import { cardData } from "~/index";

test.each([
    [3, 17],
    [0, 20],
    [-2, 20],
    [0.5, 20],
    ["MISSING", 20],
])("life loss applies only a positive whole amount (%s)", (amount, expected) => {
    Game.init();
    const owner = game.addPlayer([]);
    const source = addTestCard(cardData[GRIZZLY_BEARS], owner, owner.hand);
    const ability = makeAbility({ parts: { AbilityPart_Effect_LoseLife: { target: "THIS.owner", amount } } }, source);
    ability.fireSignal("default");
    expect(owner.life).toBe(expected);
});

test.each([20, 19, 1, 0, -3])("life loss can use a player's saved life total of %i", life => {
    Game.init();
    const owner = game.addPlayer([]);
    const source = addTestCard(cardData[GRIZZLY_BEARS], owner, owner.hand);
    const ability = makeAbility({ parts: {
        AbilityPart_ReadValue: { inSignal: "READ", value: "THIS.owner.life", saveAs: "SAVED" },
        AbilityPart_Effect_LoseLife: { inSignal: "LOSE", target: "THIS.owner", amount: "SAVED" },
    } }, source);
    owner.life = life;
    ability.fireSignal("READ");
    expect(ability.slate.SAVED).toEqual([life]);
    owner.life = 25;
    ability.fireSignal("LOSE");
    expect(owner.life).toBe(25 - Math.max(0, life));
});
