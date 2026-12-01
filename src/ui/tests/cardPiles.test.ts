import { Container,Point } from "pixi.js";
import Game,{ game } from "@engine/Game";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { addTestCard,FOREST,GRIZZLY_BEARS,moveTestCard,startMainPhase } from "@engine/tests/testData";
import { GameEvent_DrawCard } from "@engine/events/GameEvent_DrawCard";
import { cardData } from "~/index";
import { AnimationQueue } from "@ui/animationQueue";
import UIRoot,{ pixi } from "@ui/UIRoot";
import { UICardPiles } from "@ui/UICardPiles";
import * as artwork from "@ui/cardFace";

class PileElement extends EventTarget {
    textContent = "";
    children: PileElement[] = [];
    classList = { toggle: vi.fn() };
    setAttribute = vi.fn();
    append(...items: PileElement[]) { this.children.push(...items); }
    replaceChildren(...items: PileElement[]) { this.children = items; }
    getBoundingClientRect = () => ({ x: 10, y: 10, right: 60, width: 50, height: 70 });
}

test("a library card travels back-up to the graveyard, reveals on arrival, then flies to exile", () => {
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", { createElement: () => new PileElement(), body: new PileElement() });
    const face = vi.spyOn(artwork, "loadCardFace").mockResolvedValue(undefined);
    const back = vi.spyOn(artwork, "loadCardBack").mockResolvedValue(undefined);
    const renderer = { events: { mapPositionToPoint: (point: Point, x: number, y: number) => point.set(x, y) } };
    const originalRenderer = pixi.renderer;
    Object.assign(pixi, { renderer });
    try {
        Game.init();
        const player = game.addPlayer([FOREST, GRIZZLY_BEARS]);
        game.addPlayer([]);
        const piles = new UICardPiles();
        const library = piles.addPile(player.library, "Library");
        const graveyard = piles.addPile(player.graveyard, "Graveyard");
        const exile = piles.addPile(game.exile, "Exile");
        const surface = (control: HTMLElement) => control.children[0] as unknown as PileElement;
        surface(graveyard).getBoundingClientRect = () => ({ x: 110, y: 10, right: 160, width: 50, height: 70 });
        surface(exile).getBoundingClientRect = () => ({ x: 190, y: 80, right: 220, width: 30, height: 30 });
        const queue = new AnimationQueue(() => false);
        const layer = new Container();
        const root: UIRoot = Object.assign(Object.create(UIRoot.prototype), {
            animations: queue, cardPiles: piles, zones: new Map(), cardToUICard: new Map(),
            boardAnimations: { layer, remember: vi.fn() },
        });
        gameEventManager.records.on(GameRecordType.ZoneChanged, event => queue.enqueue(root.zoneAnimation(event)));

        const top = player.library.getTopCard();
        const buried = moveTestCard(top, player.graveyard);
        const exiled = moveTestCard(buried, game.exile);
        const travel = root.getCardView(top);
        expect(layer.children).toEqual([travel]);
        expect(travel.position).toMatchObject({ x: 35, y: 45 });
        expect(travel.scale.x).toBeCloseTo(0.4);
        expect(back).toHaveBeenCalled();
        expect(face).not.toHaveBeenCalled();
        expect(library.children[1].textContent).toBe("Library · 1");
        expect(surface(graveyard).children).toHaveLength(0);

        queue.advance(125);
        expect(travel.x).toBe(85);
        queue.advance(125);
        expect(face.mock.calls[0][0].name).toBe(top.name);
        expect(travel.position).toMatchObject({ x: 135, y: 45 });
        expect(surface(exile).textContent).toBe("0");
        queue.finish();
        expect(travel.position).toMatchObject({ x: 205, y: 95 });
        expect(surface(exile).textContent).toBe("1");
        expect(layer.children).toHaveLength(0);
        expect(root.getCardView(exiled)).toBe(travel);

        moveTestCard(exiled, player.graveyard);
        queue.finish();
        expect(surface(graveyard).children[0].setAttribute).toHaveBeenCalledWith("aria-label", expect.stringContaining(top.name));
        expect(surface(exile).textContent).toBe("0");
    } finally {
        Object.assign(pixi, { renderer: originalRenderer });
        vi.unstubAllGlobals();
        vi.restoreAllMocks();
    }
});

test("draws travel quickly and nonpermanent spells take longer to enter the stack", () => {
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    startMainPhase();
    addTestCard(cardData[GRIZZLY_BEARS], player, player.library);
    const bolt = addTestCard(cardData.find(card => card.name === "Lightning Bolt"), player, player.hand);
    const wheel = addTestCard(cardData.find(card => card.name === "Wheel of Fortune"), player, player.hand);
    const root: UIRoot = Object.assign(Object.create(UIRoot.prototype), { cardPiles: { capturePile: vi.fn() } });
    const durations: number[] = [];
    gameEventManager.records.on(GameRecordType.ZoneChanged, event => durations.push(root.zoneAnimation(event).duration));
    gameEventManager.addEvent(new GameEvent_DrawCard(player));
    const bears = player.hand.objects.at(-1);
    for (const card of [bolt, wheel, bears])
        expect(game.stack.spellCast(player, card, card === bolt ? [opponent] : [])).toBe(true);
    expect(durations).toEqual([110, 550, 550, 250]);
});
