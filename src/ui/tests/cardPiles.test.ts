import { Container,Point,Sprite,Texture } from "pixi.js";
import Game,{ game,GameVariant } from "@engine/Game";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import { addTestCard,FOREST,GRIZZLY_BEARS,moveTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { GameEvent_DrawCard } from "@engine/events/GameEvent_DrawCard";
import { GameEvent_RevealCard } from "@engine/events/GameEvent_RevealCard";
import { GameEvent_Counter } from "@engine/events/GameEvent_Counter";
import { OptionalDecision } from "@engine/events/GameEvent_ResolutionChoice";
import { Spell } from "@engine/GameObject";
import { StepIndex } from "@engine/Step";
import { cardData } from "~/index";
import { AnimationQueue } from "@ui/animationQueue";
import { BoardAnimations } from "@ui/boardAnimations";
import UIRoot,{ pixi } from "@ui/UIRoot";
import UICard from "@ui/UICard";
import { UIStack } from "@ui/UIStack";
import { UIZone } from "@ui/UIZone";
import { UICardPiles } from "@ui/UICardPiles";
import * as artwork from "@ui/cardFace";

class PileElement extends EventTarget {
    getContext = (): null => null;
    className = "";
    style = { setProperty: vi.fn(), width: "", height: "" };
    showPopover = vi.fn();
    remove = vi.fn();
    textContent = "";
    children: PileElement[] = [];
    classList = { toggle: vi.fn() };
    setAttribute = vi.fn();
    append(...items: PileElement[]) { this.children.push(...items); }
    replaceChildren(...items: PileElement[]) { this.children = items; }
    getBoundingClientRect = () => ({ left: 10, top: 10, x: 10, y: 10, right: 60, width: 50, height: 70 });
}

test.each([false, true])("a library reveal holds for one second before moving directly into hand (reduced motion: %s)", async reduced => {
    Game.init();
    game.addPlayer([]);
    const owner = game.addPlayer([]);
    startMainPhase();
    const forest = addTestCard(cardData[FOREST], owner, owner.library);
    const renderer = { screen: { width: 900, height: 700 },
        events: { mapPositionToPoint: (point: Point, x: number, y: number) => point.set(x, y) } };
    const originalRenderer = pixi.renderer;
    Object.assign(pixi, { renderer });
    vi.stubGlobal("document", { createElement: () => new PileElement(), body: new PileElement() });
    const front = new Texture();
    const loading = Promise.withResolvers<artwork.CardFace>();
    vi.spyOn(artwork, "loadCardFace").mockReturnValue(loading.promise);
    vi.spyOn(artwork, "loadCardBack").mockResolvedValue(Texture.WHITE);
    try {
        const queue = new AnimationQueue(() => reduced);
        const piles = new UICardPiles();
        const library = piles.addPile(owner.library, "Library");
        const hand = new UIZone(owner.hand);
        const root: UIRoot = Object.assign(Object.create(UIRoot.prototype), {
            animations: queue, cardPiles: piles, zones: new Map([[owner.hand, hand]]), cardToUICard: new Map(),
        });
        const board = new BoardAnimations(root);
        Object.assign(root, { boardAnimations: board });
        gameEventManager.records.onBatch(records => board.batch(records));
        gameEventManager.addEvent(new GameEvent_RevealCard(forest));
        const received = moveTestCard(forest, owner.hand);
        queue.advance(400);
        expect(board.layer.children).toHaveLength(0);
        expect(hand.children).toHaveLength(0);
        loading.resolve({ texture: front, values: artwork.faceValues(forest.def) } as artwork.CardFace);
        await vi.waitFor(() => {
            queue.advance(0);
            expect(board.layer.children).toHaveLength(1);
        });
        const display = board.layer.children[0] as Container<Sprite>;
        const sprite = display.children[0];
        if (!reduced) {
            expect(display.position).toMatchObject({ x: 35, y: 45 });
            expect(sprite.texture).toBe(Texture.WHITE);
            queue.advance(280);
        }
        expect(display.position).toMatchObject({ x: 450, y: 350 });
        expect(sprite.texture).toBe(front);
        expect(library.children[1].textContent).toBe("Library · 1");
        queue.advance(999);
        expect(hand.children).toHaveLength(0);
        expect(display.position).toMatchObject({ x: 450, y: 350 });
        queue.advance(1);
        const view = root.getCardView(received);
        expect(view.parent).toBe(hand);
        if (!reduced) {
            view.layout(450, 620);
            expect(view.renderable).toBe(false);
            queue.advance(140);
            expect(display.x).toBeCloseTo(450);
            expect(display.y).toBeGreaterThan(350);
            expect(display.y).toBeLessThan(620);
            expect(sprite.texture).toBe(front);
        }
        queue.finish();
        await Promise.resolve();
        expect(board.layer.children).toHaveLength(0);
        expect(view.renderable).toBe(true);
        expect(view.art.texture).toBe(Texture.WHITE);
        expect(library.children[1].textContent).toBe("Library · 0");
    } finally {
        front.destroy();
        Object.assign(pixi, { renderer: originalRenderer });
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    }
});

test("a library card travels back-up to the graveyard, reveals on arrival, then flies to exile", () => {
    vi.stubGlobal("window", Object.assign(new EventTarget(), { innerWidth: 900, innerHeight: 700 }));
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
        surface(graveyard).getBoundingClientRect = () => ({ left: 110, top: 10, x: 110, y: 10, right: 160, width: 50, height: 70 });
        surface(exile).getBoundingClientRect = () => ({ left: 190, top: 80, x: 190, y: 80, right: 220, width: 30, height: 30 });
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
        graveyard.dispatchEvent(new Event("pointerenter"));
        const body = document.body as unknown as PileElement;
        const preview = body.children.find(child => child.className === "card-hover-preview");
        expect(preview.showPopover).toHaveBeenCalledOnce();
        expect(preview.setAttribute).toHaveBeenCalledWith("aria-label", expect.stringContaining(top.name));
        expect(preview.style.width).toBe("281.25px");
        graveyard.dispatchEvent(new Event("pointerleave"));
        expect(preview.remove).toHaveBeenCalledOnce();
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
    const face = vi.spyOn(artwork, "loadCardFace").mockResolvedValue(undefined);
    const durations: number[] = [];
    gameEventManager.records.on(GameRecordType.ZoneChanged, event => durations.push(root.zoneAnimation(event).duration));
    gameEventManager.addEvent(new GameEvent_DrawCard(player));
    const bears = player.hand.objects.at(-1);
    for (const card of [bolt, wheel, bears])
        expect(game.stack.spellCast(player, card, card === bolt ? [opponent] : [])).toBe(true);
    expect(durations).toEqual([110, 2150, 2150, 250]);
    face.mockRestore();
});

test("each seat's command card casts from its own slot and its tax badge stays with that slot", () => {
    vi.stubGlobal("document", { createElement: () => new PileElement(), body: new PileElement() });
    const face = vi.spyOn(artwork, "loadCardFace").mockResolvedValue(undefined);
    try {
        Game.init(GameVariant.Commander);
        const players = ["Arcades Sabboth", "Chromium", "Nicol Bolas", "Palladia-Mors"].map(name =>
            game.addPlayer(Array<number>(12).fill(FOREST), undefined, cardData.find(card => card.name === name)));
        const [active, next] = players;
        const zone = game.commander.zone;
        const piles = new UICardPiles();
        const slots = players.map(player => piles.addPile(zone, `${player.name}’s command zone`, player) as unknown as PileElement);
        gameEventManager.records.on(GameRecordType.ZoneChanged, ({ oldZone, newZone, oldObject, newObject }) => {
            piles.capturePile(oldZone, oldObject.owner)();
            piles.capturePile(newZone, newObject.owner)();
        });
        game.startGame({ allowAutoSkip: false });
        game.goToStep(StepIndex.Main);
        game.infiniteMana = true;
        piles.refreshCommanders();

        for (const [i, slot] of slots.entries()) {
            expect(slot.children[0].children[0].setAttribute).toHaveBeenCalledWith(
                "aria-label", expect.stringContaining(game.commander.commanderFor(players[i]).def.name));
            expect(slot.children[2]).toMatchObject({ className: "commander-tax", textContent: "0" });
            expect(slot.setAttribute).toHaveBeenCalledWith("aria-disabled", String(i !== 0));
            expect(slot.setAttribute).not.toHaveBeenCalledWith("aria-haspopup", "dialog");
        }
        slots[1].dispatchEvent(new Event("click"));
        expect(zone.objects.some(card => card.owner === next)).toBe(true);
        expect(game.stack.objects).toHaveLength(0);

        slots[0].dispatchEvent(new Event("click"));
        const spell = game.stack.objects.at(-1);
        if (!(spell instanceof Spell)) throw new Error("Expected a commander spell");
        expect(spell.owner).toBe(active);
        piles.refreshCommanders();
        expect(slots[0].children[0].children).toHaveLength(0);
        expect(slots[0].children[2].textContent).toBe("2");

        gameEventManager.addEvent(new GameEvent_Counter(spell));
        game.pendingOptionalChoice.submit(active, OptionalDecision.Accept);
        expect(slots[0].children[0].children).toHaveLength(1);
        expect(slots[0].children[2].textContent).toBe("2");
        expect(slots[1].children[2].textContent).toBe("0");
    } finally {
        face.mockRestore();
        vi.unstubAllGlobals();
    }
});

test("an immediately resolved opposing Wrath waits for its face, holds on the stack, then flies to the graveyard", async () => {
    Game.init();
    game.addPlayer([]);
    const caster = game.addPlayer([]);
    startMainPhase();
    vi.stubGlobal("window", new EventTarget());
    vi.stubGlobal("document", { createElement: () => new PileElement(), body: new PileElement() });
    const renderer = { screen: { width: 900, height: 700 },
        events: { mapPositionToPoint: (point: Point, x: number, y: number) => point.set(x, y) } };
    const originalRenderer = pixi.renderer;
    Object.assign(pixi, { renderer });
    const loading = Promise.withResolvers<artwork.CardFace>();
    vi.spyOn(artwork, "loadCardFace").mockReturnValue(loading.promise);
    vi.spyOn(artwork, "loadCardBack").mockResolvedValue(Texture.WHITE);
    try {
        const wrath = addTestCard(cardData.find(def => def.name === "Wrath of God"), caster, caster.hand);
        const queue = new AnimationQueue(() => false);
        const piles = new UICardPiles();
        const graveyard = piles.addPile(caster.graveyard, "Graveyard");
        const layer = new Container();
        const zones = new Map();
        const root: UIRoot = Object.assign(Object.create(UIRoot.prototype), {
            animations: queue, cardPiles: piles, zones, cardToUICard: new Map(),
            boardAnimations: { layer, remember: vi.fn() },
        });
        const stack = new UIStack(game.stack, root);
        const hand = new UIZone(caster.hand);
        zones.set(caster.hand, hand).set(game.stack, stack);
        const view = new UICard(wrath);
        root.cardToUICard.set(wrath.card.id, view);
        hand.addCard(view, new Point(450, 45));
        gameEventManager.records.on(GameRecordType.ZoneChanged, event => queue.enqueue(root.zoneAnimation(event)));
        expect(game.stack.spellCast(caster, wrath)).toBe(true);
        passPriorityRound();
        expect(caster.graveyard.objects.at(-1).card).toBe(wrath.card);
        queue.advance(3000);
        expect(view.parent).toBe(hand);
        const faceTexture = new Texture();
        loading.resolve({ texture: faceTexture, values: artwork.faceValues(wrath.def) } as artwork.CardFace);
        await loading.promise;
        queue.advance(550);
        await Promise.resolve();
        expect(view.art.texture).toBe(faceTexture);
        const stackPosition = view.getGlobalPosition();
        expect(stackPosition.x).toBe(450);
        expect(stackPosition.y).toBe(350);
        queue.advance(1599);
        expect(stack.visible && view.parent === stack).toBe(true);
        queue.advance(1);
        expect(view.parent).toBe(layer);
        expect(view.getGlobalPosition()).toMatchObject(stackPosition);
        queue.advance(125);
        expect(view.x).toBeCloseTo((stackPosition.x + 35) / 2);
        expect(graveyard.children[0].children).toHaveLength(0);
        queue.advance(125);
        expect(view.parent).toBeNull();
        expect(graveyard.children[0].children).toHaveLength(1);
    } finally {
        Object.assign(pixi, { renderer: originalRenderer });
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    }
});
