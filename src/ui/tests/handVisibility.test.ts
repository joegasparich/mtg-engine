import { Container,RenderLayer,Texture } from "pixi.js";
import Game,{ game } from "@engine/Game";
import { GameEvent_Advance } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import { CardChoicePresentation,CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { addTestCard,moveTestCard,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";
import { uiRoot } from "@ui/UIRoot";
import UICard from "@ui/UICard";
import * as artwork from "@ui/cardFace";

vi.mock("@ui/UIRoot", () => ({
    pixi: { screen: { width: 900, height: 700 } },
    uiRoot: { showOpponentHand: false, cardOverlay: new RenderLayer(), get viewingPlayer() { return game.decisionPlayer; } },
}));

function table() {
    Game.init();
    const a = game.addPlayer([]);
    const b = game.addPlayer([]);
    startMainPhase();
    const back = new Texture();
    const faceTexture = new Texture();
    vi.spyOn(artwork, "loadCardBack").mockResolvedValue(back);
    const front = vi.spyOn(artwork, "loadCardFace").mockImplementation(async def => ({
        texture: faceTexture, values: artwork.faceValues(def),
    } as artwork.CardFace));
    const stage = new Container();
    const hand = (owner: typeof a, name: string) =>
        stage.addChild(new UICard(addTestCard(cardData.find(card => card.name === name), owner, owner.hand)));
    const render = async () => {
        for (const card of stage.children as UICard[]) card.onRender(undefined);
        await Promise.resolve();
    };
    return { a, b, back, front, faceTexture, hand, render };
}

afterEach(() => vi.restoreAllMocks());

test("passing priority swaps visible hands and a late private face cannot overwrite its back", async () => {
    const { a, b, back, front, faceTexture, hand, render } = table();
    const pending = Promise.withResolvers<artwork.CardFace>();
    front.mockImplementationOnce(() => pending.promise);
    const first = hand(a, "Forest");
    const second = hand(b, "Serra Angel");
    second.emit("pointerover", undefined);
    await render();
    expect(second.art.texture).toBe(back);
    expect(front.mock.calls.map(([face]) => face.name)).toEqual(["Forest"]);

    gameEventManager.addEvent(new GameEvent_Advance(a));
    expect(game.decisionPlayer).toBe(b);
    await render();
    expect(first.art.texture).toBe(back);
    expect(second.art.texture).toBe(faceTexture);
    pending.resolve({ texture: faceTexture, values: artwork.faceValues(first.card.def) } as artwork.CardFace);
    await pending.promise;
    expect(first.art.texture).toBe(back);
});

test("a private look shows only the permitted card and conceals it again when the choice closes", async () => {
    const { a, b, back, front, faceTexture, hand, render } = table();
    const lookingAt = hand(b, "Island");
    const other = hand(b, "Forest");
    game.requestResolutionChoice({ player: a, options: [lookingAt.object], count: 0, sourceName: "Look", prompt: "Look",
        presentation: CardChoicePresentation.Look, visibility: CardChoiceVisibility.Private, lookAtOptions: true }, () => {});
    await render();
    expect(lookingAt.art.texture).toBe(faceTexture);
    expect(other.art.texture).toBe(back);
    game.pendingResolutionChoice.submit(a, []);
    await render();
    expect(lookingAt.art.texture).toBe(back);

    // A departing hand object has already lost its zone when its queued animation plays.
    const graveyardCard = moveTestCard(other.object, b.graveyard);
    await render();
    expect(other.art.texture).toBe(back);
    expect(front.mock.calls.map(([face]) => face.name)).toEqual(["Island"]);
    other.setObject(graveyardCard);
    await render();
    expect(other.art.texture).toBe(faceTexture);
});

test("the testing toggle reveals the opponent’s hand only on screen and conceals it when switched off", async () => {
    const { a, b, back, faceTexture, hand, render } = table();
    const other = hand(b, "Forest");
    await render();
    expect(other.art.texture).toBe(back);
    try {
        uiRoot.showOpponentHand = true;
        await render();
        expect(other.art.texture).toBe(faceTexture);
        expect(game.observe(a).players[b.id].hand).toBeUndefined();
    } finally {
        uiRoot.showOpponentHand = false;
    }
    await render();
    expect(other.art.texture).toBe(back);
});
