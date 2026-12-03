import { CanvasTextMetrics,Container,RenderLayer,Sprite,Text,Texture,TextureSource } from "pixi.js";
import { change,faceDownCreature,Layer } from "@engine/effects/Layers";
import gameEventManager from "@engine/events/GameEventManager";
import type { Spell } from "@engine/GameObject";
import { addTestCard,FOREST,moveTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import Game,{ game } from "@engine/Game";
import { UIKeywordReminders } from "@ui/UIKeywordReminders";
import { cardData,keywordData } from "~/index";
import { BasicLandType,Keyword } from "~/defs";
import { replaceRulesWord } from "@engine/effects/TextChanges";
import { WordKind } from "~/rulesWords";
import { keywordRemindersFor } from "~/keywordReminders";
import * as artwork from "@ui/cardFace";
import { pixi,uiRoot } from "@ui/UIRoot";
import { setHumanPlayer } from "@ui/playerInput";
import UICard from "@ui/UICard";
import { cardScoreLabel } from "@ui/CardScoreBadge";
import { CARD_WIDTH,HOVER_SCALE } from "@ui/cardDimensions";
import { BoardCardPreview } from "@ui/dom/boardCardPreview";

vi.mock("@ui/UIRoot", () => ({
    pixi: { screen: { width: 900, height: 700 } }, uiRoot: { cardOverlay: new RenderLayer(), get viewingPlayer() { return game.decisionPlayer; } },
}));
vi.mock("@utility/imageUtility", () => ({ loadImageFromExternalUrl: async (): Promise<undefined> => undefined }));

test("copies of the same printed card share face loads only when their frames match", async () => {
    const air = cardData.find(card => card.name === "Air Elemental");
    const red = artwork.frameLayers(air, { colours: new Set(["R"]) });
    const printed = artwork.loadCardFace(air);
    const recoloured = artwork.loadCardFace(air, red);
    expect(recoloured).not.toBe(printed);
    expect(artwork.loadCardFace(air, red)).toBe(recoloured);
    expect(artwork.loadCardFace(air)).toBe(printed);
    await Promise.all([printed, recoloured]);
});

test.each([0, 0.001, null, undefined])("omits salt %s without hiding a zero threat score", salt => {
    expect(cardScoreLabel(undefined, salt)).toBe("");
    expect(cardScoreLabel(0, salt)).toBe("Threat 0");
});

test("the testing scores stay on the visible card and follow its tapped rotation", () => {
    Game.init();
    const player = game.addPlayer([]);
    const definition = { ...cardData.find(card => card.name === "Grizzly Bears"), saltScore: 0.52 };
    const creature = addTestCard(definition, player, player.battlefield);
    const hidden = addTestCard(definition, player, player.battlefield);
    hidden.faceDown = true;
    const forest = addTestCard(cardData[FOREST], player, player.battlefield);
    const dualLand = addTestCard({ ...cardData.find(card => card.name === "Bayou"), saltScore: 0.96 }, player, player.battlefield);
    vi.spyOn(artwork, "loadCardFace").mockResolvedValue(undefined);
    vi.spyOn(CanvasTextMetrics, "measureText").mockReturnValue({ width: 102, height: 10 } as CanvasTextMetrics);
    const preview = vi.spyOn(BoardCardPreview.prototype, "show").mockImplementation(() => {});
    Object.assign(uiRoot, { showThreatScores: true, visibleThreatAssessment: { permanents: { [creature.id]: 80, [hidden.id]: 0 } } });
    const side = new Container({ angle: 180 });
    try {
        const [view, faceDown, basic, nonbasic] = [creature, hidden, forest, dualLand].map(object => {
            const card = side.addChild(new UICard(object));
            card.art.texture = Texture.WHITE;
            card.onRender(undefined);
            return card;
        });
        const badgeFor = (card: UICard) => card.animationOffset.getChildByLabel("card-scores", true);
        const text = (card: UICard) => (badgeFor(card).children[1] as Text).text;
        expect(text(view)).toBe("Threat 80 · Salt 0.52");
        expect(text(faceDown)).toBe("Threat 0");
        expect(badgeFor(basic)).toBeNull();
        expect(text(nonbasic)).toBe("Salt 0.96");
        basic.emit("pointerover", undefined);
        basic.onRender(undefined);
        expect(preview.mock.lastCall.at(-1)).toBe("");
        creature.tapped = true;
        view.rotateTo(true)(1);
        view.onRender(undefined);
        const badge = badgeFor(view);
        const transform = badge.getGlobalTransform();
        expect(Math.atan2(transform.b, transform.a)).toBeCloseTo(0);
        const { x, y } = badge.getGlobalPosition();
        const bounds = view.art.getBounds();
        expect(x > bounds.left && x < bounds.right && y > bounds.top && y < bounds.bottom).toBe(true);
        uiRoot.showThreatScores = false;
        view.onRender(undefined);
        expect(badge.visible).toBe(false);
    } finally {
        side.destroy({ children: true });
        Object.assign(uiRoot, { showThreatScores: false, visibleThreatAssessment: undefined });
        vi.restoreAllMocks();
    }
});

test("idle card views share one layer evaluation and refresh together after an effect changes", () => {
    Game.init();
    const player = game.addPlayer([]);
    setHumanPlayer(null);
    const forest = cardData[FOREST];
    const first = addTestCard(forest, player, player.battlefield);
    const second = addTestCard(forest, player, player.battlefield);
    const views = [new UICard(first), new UICard(second)];
    const render = () => views.forEach(view => view.onRender(undefined));
    const reads = vi.spyOn(first, "startingCharacteristics");
    const load = vi.spyOn(artwork, "loadCardFace").mockResolvedValue(undefined);
    try {
        render();
        render();
        expect(reads).toHaveBeenCalledTimes(1);
        gameEventManager.effects.layers.register({ select: () => [first, second], changes: [
            change(Layer.Colour, () => [] as const, state => { state.colours = new Set(["R"]); }),
        ] });
        reads.mockClear();
        render();
        render();
        expect(reads).toHaveBeenCalledTimes(1);
        expect(load.mock.calls.map(([, layers]) => layers.frame)).toEqual(["lr", "lr"]);
    } finally {
        views.forEach(view => view.destroy({ children: true }));
        vi.restoreAllMocks();
    }
});

test.each([[0, 1], [180, 1], [0, 0.975], [180, 0.975]])("the %i degree seat at scale %f previews at duel size and restores its angle", (angle, scale) => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    try {
        Game.init();
        const player = game.addPlayer([]);
        startMainPhase();
        const side = new Container();
        side.angle = angle;
        side.scale.set(scale);
        const card = side.addChild(new UICard(addTestCard(cardData[FOREST], player, player.hand)));
        card.layout(14, 0, -12);
        for (let i = 0; i < 100; i++) card.onRender(undefined);
        card.emit("pointerover", undefined);
        for (let i = 0; i < 100; i++) card.onRender(undefined);
        expect(card.art.getBounds().width).toBeCloseTo(CARD_WIDTH * HOVER_SCALE);
        const hovered = card.art.getGlobalTransform();
        expect(Math.atan2(hovered.b, hovered.a)).toBeCloseTo(0);
        Object.assign(uiRoot, { animations: { busy: true } });
        for (let i = 0; i < 30; i++) card.onRender(undefined);
        expect(card.art.getBounds().width).toBeCloseTo(CARD_WIDTH * HOVER_SCALE);
        card.emit("pointerout", undefined);
        card.onRender(undefined);
        const resting = card.art.getGlobalTransform();
        expect(Math.atan2(resting.b, resting.a)).toBeCloseTo((angle - 12) * Math.PI / 180);
    } finally {
        Object.assign(uiRoot, { animations: undefined });
        vi.unstubAllGlobals();
    }
});

test("hovering a card near the left edge stacks its current keywords and keeps the hit area still", () => {
    const body = { append: vi.fn() };
    const element = () => ({ style: { transform: "" }, offsetWidth: 220, offsetHeight: 140,
        append: vi.fn(), replaceChildren: vi.fn(), showPopover: vi.fn(), remove: vi.fn(), setAttribute: vi.fn() });
    vi.stubGlobal("document", { body, createElement: element });
    vi.stubGlobal("window", { innerWidth: 900, innerHeight: 700, matchMedia: () => ({ matches: false }) });
    try {
        Game.init();
        const player = game.addPlayer([]);
        const angel = addTestCard(cardData.find(card => card.name === "Serra Angel"), player, player.battlefield);
        const side = new Container();
        side.position.set(60, 180);
        side.angle = 180;
        const view = side.addChild(new UICard(angel));
        view.emit("pointerover", undefined);
        view.onRender(undefined);
        const panel: ReturnType<typeof element> = body.append.mock.calls[0][0];
        const boxes = () => panel.replaceChildren.mock.lastCall.map(box => box.append.mock.calls[0].map((el: HTMLElement) => el.textContent));
        expect(boxes()).toEqual([
            ["Flying", expect.stringContaining("reach")], ["Vigilance", expect.stringContaining("tap")],
            ["Summoning sickness", expect.stringContaining("attack or activate")],
        ]);
        expect(panel.style.transform).toMatch(/^translate\(8px,/);
        expect(view.art.getBounds().left).toBeCloseTo(236);
        expect(view.getGlobalPosition().x).toBe(60);
        const { revoke } = angel.grantAbility(keywordData[Keyword.Haste], angel);
        view.onRender(undefined);
        expect(boxes().map(([title]) => title)).toEqual(["Flying", "Vigilance", "Haste"]);
        revoke();
        view.onRender(undefined);
        expect(boxes().at(-1)[0]).toBe("Summoning sickness");
        view.emit("pointerout", undefined);
        expect(panel.remove).toHaveBeenCalledOnce();
    } finally { vi.unstubAllGlobals(); }
});

test("a tapped land preview fits immediately when the board shrinks next to it", () => {
    Game.init();
    const player = game.addPlayer([]);
    startMainPhase();
    const side = new Container();
    side.position.set(26, 75);
    side.angle = 180;
    const land = addTestCard(cardData[FOREST], player, player.battlefield);
    land.tapped = true;
    const view = side.addChild(new UICard(land));
    view.rotateTo(true)(1);
    view.emit("pointerover", undefined);
    for (let i = 0; i < 100; i++) view.onRender(undefined);

    const { width, height } = pixi.screen;
    try {
        Object.assign(pixi.screen, { width: 182, height: 220 });
        view.onRender(undefined);
        const bounds = view.art.getBounds();
        expect(bounds.left).toBeGreaterThanOrEqual(8 - 0.001);
        expect(bounds.top).toBeGreaterThanOrEqual(8 - 0.001);
        expect(bounds.right).toBeLessThanOrEqual(174 + 0.001);
        expect(bounds.bottom).toBeLessThanOrEqual(212 + 0.001);
        expect(view.getGlobalPosition()).toMatchObject({ x: 26, y: 75 });
    } finally {
        Object.assign(pixi.screen, { width, height });
        view.destroy({ children: true });
    }
});

test("the board popover fits both card faces within the browser viewport", () => {
    const context = { setTransform: vi.fn(), translate: vi.fn(), drawImage: vi.fn(), clearRect: vi.fn() };
    class TestCanvas {
        width = 125;
        height = 175;
        style = { left: "", top: "", width: "", height: "" };
        setAttribute = vi.fn();
        showPopover = vi.fn();
        remove = vi.fn();
        getContext = () => context;
    }
    const popover = new TestCanvas();
    vi.stubGlobal("HTMLCanvasElement", TestCanvas);
    vi.stubGlobal("window", { innerWidth: 240, innerHeight: 200, devicePixelRatio: 2 });
    vi.stubGlobal("document", { body: { append: vi.fn() }, createElement: () => popover });
    try {
        const texture = new Texture({ source: new TextureSource({ resource: new TestCanvas() }) });
        const face = new Sprite(texture);
        const original = new Sprite(texture);
        face.position.set(160, 100);
        original.position.set(297, 100);
        const preview = new BoardCardPreview();
        preview.show(face, original);
        expect(popover.showPopover).toHaveBeenCalledOnce();
        expect(popover.style).toEqual({ left: "8px", top: expect.any(String), width: "224px", height: expect.any(String) });
        expect(parseFloat(popover.style.top) + parseFloat(popover.style.height)).toBeCloseTo(192);
        expect(context.drawImage).toHaveBeenCalledTimes(2);
        preview.hide();
        expect(popover.remove).toHaveBeenCalledOnce();
        texture.destroy(true);
    } finally { vi.unstubAllGlobals(); }
});

test("qualified keyword reminders follow word changes and repeated grants appear once", () => {
    Game.init();
    const player = game.addPlayer([]);
    const card = (name: string) => addTestCard(cardData.find(def => def.name === name), player, player.hand);
    const wraith = card("Bog Wraith");
    gameEventManager.effects.layers.registerResolved({ select: () => [wraith], changes: [
        replaceRulesWord({ kind: WordKind.BasicLandType, from: BasicLandType.Swamp, to: BasicLandType.Island }),
    ] });
    expect([...keywordRemindersFor(wraith.characteristics)]).toEqual([["Islandwalk", expect.stringContaining("an Island")]]);
    const knight = card("White Knight");
    knight.grantAbility({ keyword: Keyword.FirstStrike, parts: {} }, knight);
    expect([...keywordRemindersFor(knight.characteristics).keys()]).toEqual(["First strike", "Protection from black"]);
    expect([...keywordRemindersFor(card("Flight").characteristics).keys()]).toEqual(["Enchant creature"]);
    expect([...keywordRemindersFor(card("Drudge Skeletons").characteristics).keys()]).toEqual(["Regenerate"]);
    expect(keywordRemindersFor(card("Grizzly Bears").characteristics).size).toBe(0);
});

test("a printed card outside the game shows the same keyword reminders as its hand card", () => {
    Game.init();
    const player = game.addPlayer([]);
    const angel = cardData.find(def => def.name === "Serra Angel");
    expect(keywordRemindersFor(angel)).toEqual(keywordRemindersFor(addTestCard(angel, player, player.hand).characteristics));
    const bears = cardData.find(def => def.name === "Grizzly Bears");
    expect(keywordRemindersFor(bears).size).toBe(0);
});

test("Chaoslace recolours a spell and its permanent, and an expired frame load cannot overwrite the current colour", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    try {
        Game.init();
        const player = game.addPlayer([]);
        game.addPlayer([]);
        startMainPhase();
        const air = cardData.find(card => card.name === "Air Elemental");
        const image = () => ({ texture: new Texture(), values: artwork.faceValues(air) }) as artwork.CardFace;
        const blue = image(), red = image();
        const black = Promise.withResolvers<artwork.CardFace>();
        const load = vi.spyOn(artwork, "loadCardFace").mockImplementation((_def, layers) => {
            if (layers.frame === "m15FrameB") return black.promise;
            return Promise.resolve(layers.frame === "m15FrameU" ? blue : red);
        });
        expect(game.stack.spellCast(player, addTestCard(air, player, player.hand))).toBe(true);
        const spell = game.stack.objects[0] as Spell;
        const view = new UICard(spell);
        await Promise.resolve();
        expect(view.art.texture).toBe(blue.texture);

        const lace = addTestCard(cardData.find(card => card.name === "Chaoslace"), player, player.hand);
        expect(game.stack.spellCast(player, lace, [spell])).toBe(true);
        passPriorityRound();
        view.onRender(undefined);
        expect(load).toHaveBeenLastCalledWith(air, { frame: "m15FrameR", stats: "m15PTR" });
        await Promise.resolve();
        expect(view.art.texture).toBe(red.texture);

        passPriorityRound();
        const permanent = player.battlefield.objects[0];
        view.setObject(permanent);
        const end = gameEventManager.effects.layers.register({ select: () => [permanent], changes: [
            change(Layer.Colour, () => [] as const, state => { state.colours = new Set(["B"]); }),
        ] });
        view.onRender(undefined);
        expect(load).toHaveBeenLastCalledWith(air, { frame: "m15FrameB", stats: "m15PTB" });
        end();
        view.onRender(undefined);
        black.resolve(image());
        await Promise.resolve();
        expect(view.art.texture).toBe(red.texture);

        view.setObject(moveTestCard(permanent, player.graveyard));
        await Promise.resolve();
        expect(view.art.texture).toBe(blue.texture);
    } finally {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    }
});

test("only the viewing controller can inspect a hidden face and late artwork cannot expose it", async () => {
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    Game.init();
    const player = game.addPlayer([]);
    const opponent = game.addPlayer([]);
    let viewer = opponent;
    const perspective = vi.spyOn(uiRoot, "viewingPlayer", "get").mockImplementation(() => viewer);
    vi.spyOn(UIKeywordReminders.prototype, "update").mockImplementation(() => {});
    const art = Promise.withResolvers<artwork.CardFace>();
    const back = { texture: new Texture(), values: artwork.faceValues(faceDownCreature) } as artwork.CardFace;
    const load = vi.spyOn(artwork, "loadCardFace").mockImplementation(def =>
        def === faceDownCreature ? Promise.resolve(back) : art.promise);
    try {
        const creature = addTestCard(cardData.find(def => def.name === "Air Elemental"), player, player.battlefield);
        creature.faceDown = true;
        const view = new Container().addChild(new UICard(creature));
        view.emit("pointerover", undefined);
        view.onRender(undefined);
        await Promise.resolve();
        expect(load.mock.calls.map(([def]) => def)).toEqual([faceDownCreature]);
        expect(view.art.texture).toBe(back.texture);
        viewer = player;
        view.onRender(undefined);
        expect(load.mock.lastCall[0]).toBe(creature.card.def);
        viewer = opponent;
        view.onRender(undefined);
        art.resolve(Object.assign(Object.create(artwork.CardFace.prototype), { texture: Texture.WHITE }));
        await art.promise;
        expect(view.art.texture).toBe(back.texture);
    } finally {
        perspective.mockRestore();
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
    }
});

test("a batched card texture remains bindable when damage clears and is released with its view", async () => {
    const printed = new Texture({ source: new TextureSource() });
    const live = new Texture({ source: new TextureSource() });
    const source = live.source;
    vi.stubGlobal("document", { createElement: () => ({}) });
    vi.spyOn(Texture, "from").mockReturnValue(live);
    try {
        Game.init();
        const player = game.addPlayer([]);
        const bears = addTestCard(cardData.find(def => def.name === "Grizzly Bears"), player, player.battlefield);
        const face = Object.assign(Object.create(artwork.CardFace.prototype), {
            texture: printed, values: artwork.faceValues(bears.def), draw: vi.fn(),
        });
        vi.spyOn(artwork, "loadCardFace").mockResolvedValue(face);
        const view = new Container().addChild(new UICard(bears));
        await Promise.resolve();
        bears.damageTaken = 1;
        view.onRender(undefined);
        expect(view.art.texture).toBe(live);

        bears.damageTaken = 0;
        view.onRender(undefined);
        expect(view.art.texture).toBe(printed);
        // Pixi can reuse a batch containing both the printed and the previously drawn live source.
        expect(source.style.addressModeU).toBe(printed.source.style.addressModeU);
        bears.damageTaken = 1;
        view.onRender(undefined);
        expect(view.art.texture).toBe(live);
        expect(Texture.from).toHaveBeenCalledOnce();
        view.destroy({ children: true });
        expect(source.destroyed).toBe(true);
        expect(printed.source.destroyed).toBe(false);
    } finally {
        vi.restoreAllMocks();
        vi.unstubAllGlobals();
        printed.destroy(true);
        if (!live.destroyed) live.destroy(true);
    }
});
