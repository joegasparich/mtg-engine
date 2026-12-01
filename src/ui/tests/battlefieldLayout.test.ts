import { Container,Point,Rectangle } from "pixi.js";
import Game,{ game } from "@engine/Game";
import { change,Layer } from "@engine/effects/Layers";
import gameEventManager from "@engine/events/GameEventManager";
import { addTestCard,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";
import { CardType } from "~/defs";
import UICard,{ CARD_HEIGHT,CARD_WIDTH } from "@ui/UICard";
import { UIPlayer } from "@ui/UIPlayer";
import { pixi } from "@ui/UIRoot";

vi.mock("@ui/UIRoot", () => ({
    pixi: { stage: new Container(), screen: new Rectangle(0, 0, 1000, 800) },
    uiRoot: { getCardView: (): undefined => undefined, get viewingPlayer() { return game.decisionPlayer; } },
}));
vi.mock("@utility/imageUtility", () => ({ loadImageFromExternalUrl: async (): Promise<undefined> => undefined }));

test.each([0, 180])("the %i-degree battlefield fills five lands on each screen side before alternating", angle => {
    Game.init();
    const player = game.addPlayer([]);
    startMainPhase();
    const side = new UIPlayer(player, new Point(500, angle ? 0 : 800), angle);
    const forest = cardData.find(def => def.name === "Forest");
    const lands: UICard[] = [];
    for (let i = 1; i <= 14; i++) {
        const view = new UICard(addTestCard(forest, player, player.battlefield));
        side.battlefield.addCard(view);
        lands.push(view);
    }
    const isOnLeft = (land: UICard) => {
        land.moveIntoPlace()(1);
        return land.getGlobalPosition().x < side.x;
    };
    expect(lands.map(isOnLeft)).toEqual([
        true, true, true, true, true,
        false, false, false, false, false,
        true, false, true, false,
    ]);
});

test.each([0, 180])("the %i-degree battlefield keeps lands behind spaced permanents and creatures", angle => {
    Game.init();
    const player = game.addPlayer([]);
    startMainPhase();
    const side = new UIPlayer(player, new Point(500, angle ? 0 : 800), angle);
    const board = side.battlefield;
    function add(name: string, drop?: Point) {
        const card = addTestCard(cardData.find(def => def.name === name), player, player.battlefield);
        const view = new UICard(card);
        view.battlefieldDrop = drop;
        board.addCard(view);
        return view;
    }
    const bear = add("Grizzly Bears");
    const land = add("Forest", board.toGlobal({ x: -400, y: -200 }));
    const artifact = add("Sol Ring");
    const otherLand = add("Island", board.toGlobal({ x: 400, y: -200 }));
    const thirdLand = add("Mountain", board.toGlobal({ x: -100, y: -200 }));
    const otherArtifact = add("Black Vise");
    const otherBear = add("Grizzly Bears", board.toGlobal({ x: -500, y: -250 }));
    const settle = () => {
        for (const view of [land, otherLand, thirdLand, artifact, otherArtifact, bear, otherBear])
            if (view.parent) view.moveIntoPlace()(1);
    };
    settle();
    const distanceFromHand = (view: UICard) => Math.abs(view.getGlobalPosition().y - side.y);
    expect(distanceFromHand(land)).toBeLessThan(distanceFromHand(artifact));
    expect(distanceFromHand(artifact)).toBeLessThan(distanceFromHand(bear));
    expect(land.battlefieldGroup.x).toBeLessThan(0);
    expect(otherLand.battlefieldGroup.x).toBeGreaterThan(0);
    expect(land.battlefieldGroup.scale).toMatchObject({ x: 1, y: 1 });
    const gap = thirdLand.battlefieldGroup.x - land.battlefieldGroup.x;
    expect(gap).toBeGreaterThan(0);
    expect(gap).toBeLessThan(CARD_WIDTH * land.battlefieldGroup.scale.x);
    const initialX = otherLand.battlefieldGroup.x;
    for (let i = 0; i < 7; i++) {
        const card = addTestCard(cardData.find(def => def.name === "Forest"), player, player.hand);
        side.hand.addCard(new UICard(card));
    }
    settle();
    const edgeCard = side.hand.children.at(-1);
    edgeCard.moveIntoPlace()(1);
    const handEdge = edgeCard.x + (CARD_WIDTH * Math.cos(edgeCard.rotation) + CARD_HEIGHT * Math.sin(edgeCard.rotation)) / 2;
    expect(otherLand.battlefieldGroup.x - CARD_HEIGHT * otherLand.battlefieldGroup.scale.x / 2).toBeGreaterThan(handEdge);
    expect(otherLand.battlefieldGroup.x).toBeGreaterThan(initialX);
    board.placeInRow(thirdLand.battlefieldGroup, 500);
    settle();
    expect(thirdLand.battlefieldGroup.x).toBeGreaterThan(otherLand.battlefieldGroup.x);
    expect(board.containsDrop(otherLand.getGlobalPosition())).toBe(true);
    expect(board.containsDrop(board.toGlobal({ x: 0, y: otherLand.battlefieldGroup.y }))).toBe(false);
    for (const [left, right] of [[artifact, otherArtifact], [otherBear, bear]]) {
        expect(left.battlefieldGroup.y).toBe(right.battlefieldGroup.y);
        expect(right.battlefieldGroup.x - left.battlefieldGroup.x).toBeGreaterThan(CARD_HEIGHT * left.battlefieldGroup.scale.x);
    }
    board.removeCard(otherBear);
    settle();
    expect(bear.battlefieldGroup.x).toBe(0);
    gameEventManager.effects.layers.registerResolved({ select: () => [land.object], changes: [
        change(Layer.Type, () => [] as const, state => { state.types = [...state.types, CardType.Creature]; }),
    ] });
    land.onRender(undefined);
    settle();
    expect(land.battlefieldGroup.y).toBe(bear.battlefieldGroup.y);
    expect(otherLand.battlefieldGroup.x).toBeGreaterThan(0);
    const width = pixi.screen.width;
    try {
        pixi.screen.width = 800;
        side.hand.updatePositions();
        settle();
        const crowdedGap = thirdLand.battlefieldGroup.x - otherLand.battlefieldGroup.x;
        expect(crowdedGap).toBeGreaterThan(0);
        expect(crowdedGap).toBeLessThan(gap);
        for (const view of [otherLand, thirdLand]) {
            expect(view.battlefieldGroup.scale).toMatchObject({ x: 1, y: 1 });
            expect(view.battlefieldGroup.x + CARD_HEIGHT / 2).toBeLessThanOrEqual(pixi.screen.width / 2);
        }
        pixi.screen.width = 120;
        board.updatePositions();
        settle();
        const a = artifact.battlefieldGroup, b = otherArtifact.battlefieldGroup;
        expect(a.x - CARD_HEIGHT * a.scale.x / 2).toBeGreaterThan(-60);
        expect(b.x + CARD_HEIGHT * b.scale.x / 2).toBeLessThan(60);
        expect(b.x - a.x).toBeGreaterThan(CARD_HEIGHT * a.scale.x);
    } finally { pixi.screen.width = width; }
});
