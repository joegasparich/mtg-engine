import { Container,EventEmitter,Graphics,Point,Rectangle,RenderLayer,type FederatedPointerEvent } from "pixi.js";
import Game,{ game } from "@engine/Game";
import { addTestCard,FOREST,GRIZZLY_BEARS,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";
import { pixi,uiRoot } from "@ui/UIRoot";
import { UIPlayer } from "@ui/UIPlayer";
import UICard from "@ui/UICard";

vi.mock("@ui/UIRoot", () => ({
    pixi: { stage: new Container(), screen: new Rectangle(0, 0, 900, 700), canvas: new EventTarget(), renderer: new EventEmitter() },
    uiRoot: { cardOverlay: new RenderLayer(), playerToUIPlayer: new Map(), get viewingPlayer() { return game.decisionPlayer; } },
}));
vi.mock("@utility/imageUtility", () => ({ loadImageFromExternalUrl: async (): Promise<undefined> => undefined }));

test.each([0, 180])("a drag on the %i-degree side highlights only legal placements and clears on cancel or drop", angle => {
    Game.init();
    const player = game.addPlayer([]);
    startMainPhase();
    const land = addTestCard(cardData[FOREST], player, player.hand);
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
    const side = new UIPlayer(player, new Point(450, angle ? 0 : 700), angle);
    pixi.stage.addChild(side, uiRoot.cardOverlay);
    uiRoot.playerToUIPlayer.set(player, side);
    const view = side.hand.addChild(new UICard(land));
    const unplayable = side.hand.addChild(new UICard(bears));
    const pointer = (y: number) => ({ pointerId: 1, button: 0, global: new Point(450, y) }) as FederatedPointerEvent;
    const hand = pointer(angle ? 80 : 620);
    const board = pointer(angle ? 245 : 455);
    const drag = (card: UICard) => {
        card.emit("pointerdown", hand);
        pixi.stage.emit("globalpointermove", board);
    };
    vi.stubGlobal("window", new EventTarget());
    try {
        drag(unplayable);
        expect(pixi.stage.children[0]).toBe(side);
        window.dispatchEvent(new Event("blur"));
        drag(view);
        const highlight = pixi.stage.children[0];
        expect(highlight).toBeInstanceOf(Graphics);
        expect(highlight.eventMode).toBe("none");
        const flank = side.battlefield.toGlobal({ x: 300, y: -140 });
        expect(highlight.getBounds().containsPoint(flank.x, flank.y)).toBe(true);
        expect(side.battlefield.containsDrop(flank)).toBe(true);
        expect(side.battlefield.containsDrop(board.global)).toBe(true);
        expect(side.battlefield.containsDrop(hand.global)).toBe(false);
        window.dispatchEvent(new Event("blur"));
        expect(highlight.destroyed).toBe(true);
        expect(land.zone).toBe(player.hand);
        drag(view);
        view.emit("pointerupoutside", board);
        expect(pixi.stage.children[0]).toBe(side);
        expect(player.battlefield.objects.map(object => object.card)).toContain(land.card);
    } finally {
        pixi.stage.removeChildren();
        uiRoot.playerToUIPlayer.clear();
        vi.unstubAllGlobals();
    }
});
