import { Container,RenderLayer } from "pixi.js";
import { addTestCard,FOREST } from "@engine/tests/testData";
import Game,{ game } from "@engine/Game";
import { cardData } from "~/index";
import UICard from "./UICard";

vi.mock("@ui/UIRoot", () => ({
    pixi: {}, uiRoot: { registerCard: vi.fn(), cardOverlay: new RenderLayer() },
}));
vi.mock("@utility/imageUtility", () => ({ loadImageFromExternalUrl: async (): Promise<undefined> => undefined }));

test.each([0, 180])("the %i degree side previews upright and restores the card angle immediately", angle => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    try {
        Game.init();
        const player = game.addPlayer([]);
        const side = new Container();
        side.angle = angle;
        const card = side.addChild(new UICard(addTestCard(cardData[FOREST], player, player.hand)));
        card.layout(14, 0, -12);
        for (let i = 0; i < 100; i++) card.onRender(undefined);
        card.emit("pointerover", undefined);
        card.onRender(undefined);
        const hovered = card.art.getGlobalTransform();
        expect(Math.atan2(hovered.b, hovered.a)).toBeCloseTo(0);
        card.emit("pointerout", undefined);
        card.onRender(undefined);
        const resting = card.art.getGlobalTransform();
        expect(Math.atan2(resting.b, resting.a)).toBeCloseTo((angle - 12) * Math.PI / 180);
    } finally {
        vi.unstubAllGlobals();
    }
});
