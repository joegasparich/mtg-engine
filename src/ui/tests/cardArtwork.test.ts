import { existsSync } from "node:fs";
import { CardKind } from "@engine/Card";
import { loadTextures,Texture } from "pixi.js";
import gameEventManager from "@engine/events/GameEventManager";
import { faceDownCreature } from "@engine/effects/Layers";
import { replaceRulesWord } from "@engine/effects/TextChanges";
import type { Spell } from "@engine/GameObject";
import Game,{ game } from "@engine/Game";
import { addTestCard,moveTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { CardFace,faceValues,frameKey,frameLayers,sameFace } from "@ui/cardFace";
import { BasicLandType,type CardDef,CardRarity,CardSet,CardSupertype,CardType,Keyword } from "~/defs";
import { cardData,tokenDefinitions } from "~/index";
import { WordKind } from "~/rulesWords";

test("Pixi recognizes the artwork URL for every card", () => {
    const unsupported = cardData.filter(card => !loadTextures.test(card.image_url));
    expect(unsupported.map(card => card.name)).toEqual([]);
});

test.each([
    ["The Hive", "544a7138-eae8-4ff9-9e17-680bfa717183"],
    ["Circle of Protection: Black", "fa47b4cd-8da4-4544-b011-ba92b7009203"],
    ["Circle of Protection: Red", "b3dd94c5-42f6-4148-be6e-2a3a4226cc0e"],
    ["Crusade", "057986c7-20c0-4157-b4df-beae4ef5c66d"],
    ["Cuombajj Witches", "7995c3f9-a147-43c9-9f82-470924818a4c"],
    ["Erg Raiders", "35c73a97-531d-4dd5-8236-39b89c183c38"],
    ["Guardian Beast", "9941f83b-2903-4eab-ac6d-5313e3978fa3"],
    ["Oubliette", "30d1450f-2909-410e-9920-731278fa74de"],
    ["Mountain", "eace2c85-976c-425e-9800-5a6ccbd91b56"],
    ["Plateau", "6eafa00b-c628-40f6-86eb-88e1361fc7a0"],
    ["Volcanic Island", "0324641d-af55-4c53-b4dc-c8262e967da5"],
])("%s uses the art crop from its selected printing", (name, id) => {
    expect(cardData.find(card => card.name === name)?.image_url)
        .toBe(`https://cards.scryfall.io/art_crop/front/${id[0]}/${id[1]}/${id}.jpg`);
});

test("card definitions use Oracle costs and rules even when the printing differs", () => {
    const orcs = cardData.find(card => card.name === "Orcish Artillery");
    expect(orcs.cost).toBe("{1}{R}{R}");
    expect(cardData.find(card => card.name === "Warp Artifact")?.cost).toBe("{B}{B}");
    expect(faceValues(cardData.find(card => card.name === "Air Elemental")).rulesText).toBe("Flying");
});

test("a copied or modified face uses live text, types and remaining toughness", () => {
    const bears = cardData.find(card => card.name === "Grizzly Bears");
    const printed = faceValues(bears);
    Game.init();
    const player = game.addPlayer([]);
    const creature = addTestCard(bears, player, player.battlefield);
    creature.grantAbility({ rulesText: "{T}: Add {G}.", parts: {} }, creature);
    const state = { ...creature.characteristics, types: [CardType.Artifact, CardType.Creature],
        power: 3, toughness: 4, baseToughness: 4 };
    const live = faceValues(bears, state, 2);
    expect(printed.rulesText).toBe("");
    expect(live).toMatchObject({ rulesText: "{T}: Add {G}.", types: state.types, power: "3", toughness: "2" });
    expect(live.powerInk).not.toBe(printed.powerInk);
    expect(live.toughnessInk).not.toBe(printed.toughnessInk);
    expect(sameFace(printed, live)).toBe(false);
    expect(sameFace(live, faceValues(bears, { ...state, types: [...state.types] }, 2))).toBe(true);
    expect(faceValues(bears, { ...state, types: [CardType.Artifact] }).power).toBe("");
});

test("Earthbind crosses out Flying on Dragon Whelp after its trigger resolves and clears it when the Aura leaves", () => {
    Game.init();
    const player = game.addPlayer([]);
    game.addPlayer([]);
    startMainPhase();
    const whelp = addTestCard(cardData.find(card => card.name === "Dragon Whelp"), player, player.battlefield);
    const earthbind = addTestCard(cardData.find(card => card.name === "Earthbind"), player, player.hand);
    const face = () => faceValues(whelp.printedFace, whelp.characteristics, whelp.damageTaken);
    expect(game.stack.spellCast(player, earthbind, [whelp])).toBe(true);
    passPriorityRound();
    expect(face().inactiveKeywords).toEqual([]);
    passPriorityRound();
    const grounded = face();
    expect(grounded.inactiveKeywords).toEqual([Keyword.Flying]);
    expect(grounded.rulesText).toBe(faceValues(whelp.def).rulesText);

    moveTestCard(player.battlefield.objects.find(object => object.card === earthbind.card), player.graveyard);
    const flying = face();
    expect(flying.inactiveKeywords).toEqual([]);
    expect(sameFace(grounded, flying)).toBe(false);
});

test("the original face of a variable creature retains its stars and a live face shows its evaluated stats", () => {
    const horse = cardData.find(card => card.name === "Nightmare");
    expect(faceValues(horse)).toMatchObject({ power: "*", toughness: "*" });
    expect(faceValues(horse, { ...horse, definition: horse, abilities: [], wordReplacements: [], supertypes: [], subtypes: horse.subtypes,
        power: 3, toughness: 3, basePower: 3, baseToughness: 3 })).toMatchObject({ power: "3", toughness: "3" });
});

test("every card has an original art crop and illustrator credit", () => {
    for (const card of cardData) {
        expect(card.image_url).toMatch(/^https:\/\/cards\.scryfall\.io\/art_crop\/front\/[a-f0-9]\/[a-f0-9]\/[a-f0-9-]+\.jpg$/);
        expect(card.artist?.trim(), card.name).toBeTruthy();
    }
});

test("every catalogue printing has a bundled set symbol in its rarity", () => {
    for (const card of [...cardData, ...Object.values(tokenDefinitions)]) {
        expect(card.printing, card.name).toBeDefined();
        const { set, rarity } = card.printing;
        expect(Object.values(CardSet)).toContain(set);
        expect(Object.values(CardRarity)).toContain(rarity);
        expect(existsSync(`public/set-symbols/${set}-${rarity}.svg`), card.name).toBe(true);
    }
    const printing = (name: string) => cardData.find(card => card.name === name).printing;
    expect(printing("Forest")).toEqual({ set: CardSet.Alpha, rarity: CardRarity.Common });
    expect(printing("Volcanic Island")).toEqual({ set: CardSet.Beta, rarity: CardRarity.Rare });
    expect(printing("Abu Ja'far")).toEqual({ set: CardSet.ArabianNights, rarity: CardRarity.Uncommon });
});

test.each([["Nicol Bolas", "m15CrownM"], ["Karakas", "m15CrownL"]])("%s renders its legendary supertype and crown", (name, crown) => {
    const definition = cardData.find(card => card.name === name);
    expect(faceValues(definition).supertypes).toEqual([CardSupertype.Legendary]);
    expect(frameLayers(definition).crown).toBe(crown);
    expect(existsSync(`public/frames/m15/${crown}.webp`)).toBe(true);
});

test("frames follow the card's colour, including the white frame for both Circles", () => {
    const byName = (name: string) => frameLayers(cardData.find(card => card.name === name));
    expect(byName("Circle of Protection: Black").frame).toBe("m15FrameW");
    expect(byName("Circle of Protection: Red").frame).toBe("m15FrameW");
    expect(byName("Air Elemental")).toEqual({ frame: "m15FrameU", stats: "m15PTU" });
    expect(byName("Forest").frame).toBe("lg");
    expect(byName("Black Lotus").frame).toBe("m15FrameA");
});

test("live colours select the matching frame and stat plate for lands, multicolour and colourless cards", () => {
    const island = cardData.find(card => card.name === "Island");
    expect(frameLayers(island, { colours: new Set(["R"]) })).toEqual({ frame: "lr", stats: "m15PTR" });
    expect(frameLayers(island, { colours: new Set() })).toEqual({ frame: "lu", stats: "m15PTU" });
    const bears = cardData.find(card => card.name === "Grizzly Bears");
    expect(frameLayers(bears, { colours: new Set(["U", "R"]) })).toEqual({ frame: "m15FrameM", stats: "m15PTM" });
    expect(frameLayers(bears, { colours: new Set() })).toEqual({ frame: "m15FrameA", stats: "m15PTA" });
});

test("card faces show keyword names, abilities and mana symbols without reminder or flavour text", () => {
    const face = (name: string) => faceValues(cardData.find(card => card.name === name));
    expect(face("White Knight").rulesText).toBe("First strike\nProtection from black");
    expect(face("Wall of Fire").rulesText).toBe("Defender\n{R}: This creature gets +1/+0 until end of turn.");
    expect(face("Grizzly Bears").rulesText).toBe("");
    expect(face("Island").rulesText).toBe("{T}: Add {U}.");
});

test("a basic land's symbol and accessible rules follow its current land type", () => {
    const island = cardData.find(card => card.name === "Island");
    Game.init();
    const player = game.addPlayer([]);
    const land = addTestCard(island, player, player.battlefield);
    land.subtypes = [BasicLandType.Forest];
    const forest = faceValues(island, land.characteristics);
    expect(forest).toMatchObject({ manaSymbol: "G", rulesText: "{T}: Add {G}." });
});

test("a dual land shows its two frame colours and updates both the frame and mana text when its types change", () => {
    const bayou = cardData.find(card => card.name === "Bayou");
    expect(faceValues(bayou)).toMatchObject({ supertypes: [], rulesText: "{T}: Add {B} or {G}." });
    expect(frameLayers(bayou)).toEqual({ frame: "lb", rightFrame: "lg", stats: "m15PTC" });

    const subtypes = ["Swamp"];
    const changed = frameLayers(bayou, { colours: new Set(), subtypes });
    expect(changed).toEqual({ frame: "lb", stats: "m15PTB" });
    expect(frameKey(changed)).not.toBe(frameKey(frameLayers(bayou)));
    Game.init();
    const player = game.addPlayer([]);
    const land = addTestCard(bayou, player, player.battlefield);
    land.subtypes = subtypes;
    expect(faceValues(bayou, land.characteristics)).toMatchObject({ supertypes: [], manaSymbol: undefined, rulesText: "{T}: Add {B}." });
});

test("a changed land word updates both the lord's face and the ability it grants", () => {
    Game.init();
    const player = game.addPlayer([]);
    const lord = addTestCard(cardData.find(card => card.name === "Lord of Atlantis"), player, player.battlefield);
    const merfolk = addTestCard(cardData.find(card => card.name === "Merfolk of the Pearl Trident"), player, player.battlefield);
    const layers = gameEventManager.effects.layers;
    const face = () => faceValues(merfolk.def, merfolk.characteristics);
    const before = face();
    expect(before.rulesText).toBe("Islandwalk");
    const restore = layers.registerResolved({ select: () => [lord], changes: [
        replaceRulesWord({ kind: WordKind.BasicLandType, from: BasicLandType.Island, to: BasicLandType.Forest }),
    ] });
    layers.registerResolved({ select: () => [merfolk], changes: [
        replaceRulesWord({ kind: WordKind.BasicLandType, from: BasicLandType.Forest, to: BasicLandType.Swamp }),
    ] });
    expect(faceValues(lord.def, lord.characteristics).rulesText).toBe("Other Merfolk get +1/+1 and have forestwalk.");
    expect(face().rulesText).toBe("Forestwalk");
    expect(sameFace(before, face())).toBe(false);
    restore();
    expect(sameFace(before, face())).toBe(true);
    moveTestCard(lord, player.graveyard);
    expect(face().rulesText).toBe("");
});

test("Sleight of Mind updates both printed modes once on the stack", () => {
    Game.init();
    const player = game.addPlayer([]);
    game.addPlayer([]);
    startMainPhase();
    const target = addTestCard(cardData.find(card => card.name === "Dragon Whelp"), player, player.battlefield);
    const blast = addTestCard(cardData.find(card => card.name === "Blue Elemental Blast"), player, player.hand);
    expect(game.stack.spellCast(player, blast, [target], 0, 1)).toBe(true);
    const spell = game.stack.objects[0] as Spell;
    const sleight = addTestCard(cardData.find(card => card.name === "Sleight of Mind"), player, player.hand);
    expect(game.stack.spellCast(player, sleight, [spell])).toBe(true);
    passPriorityRound();
    game.pendingColourChoice.submit(player, "R");
    game.pendingColourChoice.submit(player, "G");
    expect(faceValues(blast.def, spell.characteristics).rulesText).toBe("Choose one —\n• Counter target green spell.\n• Destroy target green permanent.");
});

test("the live face follows ability order and drops a removed nonkeyword ability", () => {
    Game.init();
    const player = game.addPlayer([]);
    const gloom = addTestCard(cardData.find(card => card.name === "Gloom"), player, player.battlefield);
    const [spells, activations] = gloom.abilities;
    gloom.abilities = [activations, spells];
    expect(faceValues(gloom.def, gloom.characteristics).rulesText.split("\n")).toEqual([
        "Activated abilities of white enchantments cost {3} more to activate.", "White spells cost {3} more to cast.",
    ]);
    gloom.abilities = [activations];
    expect(faceValues(gloom.def, gloom.characteristics).rulesText).toBe("Activated abilities of white enchantments cost {3} more to activate.");
});

function mockFaceCanvas() {
    const ctx = {
        drawImage: vi.fn(), fillText: vi.fn(), fillRect: vi.fn(), measureText: () => ({ width: 10 }),
        clearRect: vi.fn(), save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), roundRect: vi.fn(),
        clip: vi.fn(), translate: vi.fn(), scale: vi.fn(),
    };
    const canvas = { getContext: () => ctx } as unknown as HTMLCanvasElement;
    vi.stubGlobal("document", { createElement: () => canvas });
    const textureFrom = vi.spyOn(Texture, "from").mockReturnValue(new Texture());
    return { ctx, canvas, restore: () => { textureFrom.mockRestore(); vi.unstubAllGlobals(); } };
}

test("the illustration is smoothed without filtering the frame or stats", () => {
    const { ctx, restore } = mockFaceCanvas();
    try {
        const context = Object.assign(ctx, { filter: "none", imageSmoothingQuality: "low" });
        const states: { filter: string; imageSmoothingQuality: string }[] = [];
        const draws: typeof states = [];
        const state = () => ({ filter: context.filter, imageSmoothingQuality: context.imageSmoothingQuality });
        context.save.mockImplementation(() => { states.push(state()); });
        context.restore.mockImplementation(() => { Object.assign(context, states.pop()); });
        context.drawImage.mockImplementation(() => { draws.push(state()); });
        const def: CardDef = { ...cardData.find(card => card.name === "Grizzly Bears"), cost: undefined };
        new CardFace(def, new Texture(), {} as CanvasImageSource, new Texture());
        expect(draws[0]).toEqual({ filter: expect.stringMatching(/^blur\(/), imageSmoothingQuality: "high" });
        expect(draws.slice(1)).toEqual([
            { filter: "none", imageSmoothingQuality: "low" },
            { filter: "none", imageSmoothingQuality: "low" },
        ]);
    } finally { restore(); }
});

test("a stack face highlights the selected ability and adds its recorded text if the source has changed", () => {
    const { ctx, canvas, restore } = mockFaceCanvas();
    try {
        const def: CardDef = {
            ...cardData.find(card => card.name === "Dragon Whelp"), cost: undefined,
            abilities: [{ rulesText: "Flying", parts: {} }, { rulesText: "This creature gets +1/+0 until end of turn.", parts: {} }],
        };
        const face = new CardFace(def, new Texture(), {} as CanvasImageSource, new Texture());
        expect(ctx.fillRect).not.toHaveBeenCalled();
        ctx.fillText.mockClear();
        face.draw(canvas, face.values, face.values.rulesText.split("\n")[1]);
        expect(ctx.fillRect).toHaveBeenCalledTimes(1);
        expect(ctx.fillText.mock.calls.filter(([text]) => text === "+1/+0")).toHaveLength(1);
        ctx.fillRect.mockClear();
        ctx.fillText.mockClear();
        face.draw(canvas, face.values, "Changed ability.");
        expect(ctx.fillRect).toHaveBeenCalledTimes(1);
        expect(ctx.fillText.mock.calls.map(([text]) => text)).toEqual(expect.arrayContaining(["Flying", "Changed", "ability."]));
    } finally {
        restore();
    }
});

test.each([
    [false, 0.5910],
    [true, 0.6743],
] as const)("the type line leaves room for its set symbol on the token layout %s", (token, centerY) => {
    const { ctx, restore } = mockFaceCanvas();
    try {
        const symbol = new Texture();
        const { width, height } = symbol;
        const frame = {} as CanvasImageSource;
        ctx.measureText = () => ({ width: 1000 });
        new CardFace(tokenDefinitions.Wasp, new Texture(), frame, new Texture(), undefined, token, symbol);
        const drawnHeight = 936 * 0.041;
        const drawnWidth = drawnHeight * width / height;
        const left = 672 * 0.9213 - drawnWidth;
        expect(ctx.drawImage).toHaveBeenCalledWith(symbol.source.resource, left, 936 * centerY - drawnHeight / 2,
            drawnWidth, drawnHeight);
        const parts = token ? 4 : 3;
        expect(ctx.scale).toHaveBeenCalledWith((left - 57 - 8) / (1000 * parts), 1);
    } finally {
        restore();
    }
});

test("the public card back draws only the creature stat plate and its current power and toughness", () => {
    const { ctx, canvas, restore } = mockFaceCanvas();
    try {
        const back = new Texture(), plate = new Texture();
        const face = new CardFace(faceDownCreature, back, undefined, plate);
        expect(ctx.fillText.mock.calls.map(([text]) => text)).toEqual(["2", "/", "2"]);
        ctx.fillText.mockClear();
        ctx.drawImage.mockClear();
        face.draw(canvas, { ...face.values, power: "4", toughness: "3" });
        expect(ctx.drawImage.mock.calls).toEqual([
            [back.source.resource, 0, 0, 672, 936], [plate.source.resource, 507, 831, 126, 69],
        ]);
        expect(ctx.fillText.mock.calls.map(([text]) => text)).toEqual(["4", "/", "3"]);
    } finally {
        restore();
    }
});

test("compact card faces paint the whole frame at their requested resolution", () => {
    const { ctx, canvas, restore } = mockFaceCanvas();
    try {
        const back = new Texture();
        new CardFace(faceDownCreature, back, undefined, new Texture(), undefined, false, undefined, 336);
        expect(canvas.width).toBe(336);
        expect(canvas.height).toBe(468);
        expect(ctx.scale).toHaveBeenCalledWith(0.5, 0.5);
        expect(ctx.drawImage).toHaveBeenCalledWith(back.source.resource, 0, 0, 672, 936);
    } finally {
        restore();
    }
});

test("Wasp uses its T30A art and token frame while copies on physical cards use the regular frame", () => {
    const wasp = tokenDefinitions.Wasp;
    expect(cardData).not.toContain(wasp);
    expect(wasp.image_url).toBe("https://cards.scryfall.io/art_crop/front/0/9/09921372-126f-4c81-b6d8-ea50b1d0eb44.jpg");
    const token = frameLayers(wasp, undefined, CardKind.Token);
    expect(token).toEqual({ token: true, frame: "a", stats: "m15PTA" });
    expect(frameKey(token)).not.toBe(frameKey(frameLayers(wasp)));
    expect(frameLayers(wasp, { colours: new Set(["U"]) }, CardKind.Token)).toEqual({ token: true, frame: "u", stats: "m15PTU" });
    const { ctx, canvas, restore } = mockFaceCanvas();
    try {
        const frame = {} as CanvasImageSource;
        const face = new CardFace(wasp, new Texture(), frame, new Texture(), undefined, token.token);
        const text = () => ctx.fillText.mock.calls.map(([word]) => word);
        expect(text()).toEqual(["Wasp", "Token ", "Artifact", " Creature", " — Insect", "Flying", "Sandra Everingham", "1", "/", "1"]);
        expect(ctx.drawImage.mock.calls[0].slice(-4)).toEqual([51, 116, 571, 483]);
        ctx.fillText.mockClear();
        face.draw(canvas, { ...face.values, toughness: "2" });
        expect(text().slice(-3)).toEqual(["1", "/", "2"]);
    } finally {
        restore();
    }
});
