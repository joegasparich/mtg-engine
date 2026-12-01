import { Container,EventEmitter,Graphics,Point,Rectangle,RenderLayer,type FederatedPointerEvent } from "pixi.js";
import Game,{ game } from "@engine/Game";
import { addTestCard,FOREST,GRIZZLY_BEARS,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";
import { pixi,uiRoot } from "@ui/UIRoot";
import * as payment from "@engine/spellPaymentPreview";
import { UIPlayer } from "@ui/UIPlayer";
import UICard from "@ui/UICard";

vi.mock("@ui/UIRoot", () => ({
    pixi: { stage: new Container(), screen: new Rectangle(0, 0, 900, 700), canvas: new EventTarget(), renderer: new EventEmitter() },
    uiRoot: { cardOverlay: new RenderLayer(), getCardView: vi.fn(), playerToUIPlayer: new Map(), get viewingPlayer() { return game.decisionPlayer; } },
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

test("a hand drag previews autopay once and releases the untapped sources on cancel or cast", () => {
    Game.init();
    const player = game.addPlayer([]);
    startMainPhase();
    const lands = Array.from({ length: 3 }, () => addTestCard(cardData[FOREST], player, player.battlefield));
    const bears = addTestCard(cardData[GRIZZLY_BEARS], player, player.hand);
    const side = new UIPlayer(player, new Point(450, 700), 0);
    pixi.stage.addChild(side, uiRoot.cardOverlay);
    uiRoot.playerToUIPlayer.set(player, side);
    const sources = lands.map(land => new UICard(land));
    for (const source of sources) side.battlefield.addCard(source);
    vi.mocked(uiRoot.getCardView).mockImplementation(object => sources.find(view => view.object === object));
    const view = side.hand.addChild(new UICard(bears));
    const forecast = vi.spyOn(payment, "previewSpellPayment");
    const pointer = (y: number) => ({ button: 0, pointerId: 1, global: new Point(450, y) }) as FederatedPointerEvent;
    const render = () => { for (let i = 0; i < 100; i++) for (const source of sources) source.onRender(undefined); };
    vi.stubGlobal("window", new EventTarget());
    try {
        for (const cast of [false, true]) {
            view.emit("pointerdown", pointer(620));
            for (const y of [618, 560, 490, 455]) pixi.stage.emit("globalpointermove", pointer(y));
            render();
            expect(forecast).toHaveBeenCalledTimes(cast ? 2 : 1);
            expect(lands.every(land => !land.tapped)).toBe(true);
            expect(sources.map(view => Math.round(view.angle))).toEqual([10, 10, 0]);
            if (cast) {
                view.emit("pointerupoutside", pointer(455));
                expect(lands.map(land => land.tapped)).toEqual([true, true, false]);
                render();
                expect(sources.map(view => Math.round(view.angle))).toEqual([90, 90, 0]);
            } else {
                window.dispatchEvent(new Event("blur"));
                render();
                expect(sources.map(view => Math.round(view.angle))).toEqual([0, 0, 0]);
            }
        }
    } finally {
        pixi.stage.removeChildren();
        uiRoot.playerToUIPlayer.clear();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    }
});
