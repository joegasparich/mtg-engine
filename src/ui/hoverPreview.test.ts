import { Container,RenderLayer,Texture } from "pixi.js";
import { change,Layer } from "@engine/effects/Layers";
import gameEventManager from "@engine/events/GameEventManager";
import type { Spell } from "@engine/GameObject";
import { addTestCard,FOREST,moveTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import Game,{ game } from "@engine/Game";
import { cardData } from "~/index";
import * as artwork from "./cardFace";
import UICard from "./UICard";

vi.mock("@ui/UIRoot", () => ({
    pixi: {}, uiRoot: { cardOverlay: new RenderLayer() },
}));
vi.mock("@utility/imageUtility", () => ({ loadImageFromExternalUrl: async (): Promise<undefined> => undefined }));

test("copies of the same printed card share face loads only when their frames match", async () => {
    const air = cardData.find(card => card.name === "Air Elemental");
    const red = artwork.frameLayers(air, new Set(["R"]));
    const printed = artwork.loadCardFace(air);
    const recoloured = artwork.loadCardFace(air, red);
    expect(recoloured).not.toBe(printed);
    expect(artwork.loadCardFace(air, red)).toBe(recoloured);
    expect(artwork.loadCardFace(air)).toBe(printed);
    await Promise.all([printed, recoloured]);
});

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
