import Game,{ game } from "@engine/Game";
import { addTestCard,GRIZZLY_BEARS } from "@engine/tests/testData";
import { cardData } from "~/index";

test.each([
    { literal: "THIS.power" },
    { literal: 0 },
    { literal: { colour: "R" } },
    { literal: ["G", "U"] },
])("SaveValue stores the literal before signalling the next part", ({ literal }) => {
    Game.init();
    const player = game.addPlayer([]);
    const source = addTestCard({ ...cardData[GRIZZLY_BEARS], abilities: [{ parts: {
        AbilityPart_SaveValue: { inSignal: "SAVE", literal, saveAs: "SAVED", outSignal: "READ" },
        AbilityPart_ReadValue: { inSignal: "READ", value: "SAVED", saveAs: "RESULT" },
    } }] }, player, player.battlefield);
    const [ability] = source.abilities;
    expect(ability.slate.SAVED).toBeUndefined();
    ability.fireSignal("SAVE");
    expect(ability.slate.RESULT[0]).toBe(literal);
});
