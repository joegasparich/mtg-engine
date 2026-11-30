import { loadTextures } from "pixi.js";
import Game,{ game } from "@engine/Game";
import { addTestCard,moveTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { faceValues,frameKey,frameLayers,sameFace } from "./cardFace";
import { CardType,Keyword } from "~/defs";
import { cardData } from "~/index";

test("Pixi recognizes the artwork URL for every card", () => {
    const unsupported = cardData.filter(card => !loadTextures.test(card.image_url));
    expect(unsupported.map(card => card.name)).toEqual([]);
});

test.each([
    ["Circle of Protection: Black", "fa47b4cd-8da4-4544-b011-ba92b7009203"],
    ["Circle of Protection: Red", "b3dd94c5-42f6-4148-be6e-2a3a4226cc0e"],
    ["Crusade", "057986c7-20c0-4157-b4df-beae4ef5c66d"],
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
    expect(cardData.find(card => card.name === "Air Elemental")?.oracle_text).toBe("Flying");
});

test("a copied or modified face uses live text, types and remaining toughness", () => {
    const bears = cardData.find(card => card.name === "Grizzly Bears");
    const printed = faceValues(bears);
    const state = { definition: bears, abilities: [] as const, name: bears.name,
        types: [CardType.Artifact, CardType.Creature], subtypes: ["Bear"], rulesText: "{T}: Add {G}.",
        power: 3, basePower: 2, toughness: 4, baseToughness: 4 };
    const live = faceValues(bears, state, 2);
    expect(printed.rulesText).toBe("");
    expect(live).toMatchObject({ rulesText: state.rulesText, types: state.types, power: "3", toughness: "2" });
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
    expect(grounded.rulesText).toBe(whelp.def.oracle_text);

    moveTestCard(player.battlefield.objects.find(object => object.card === earthbind.card), player.graveyard);
    const flying = face();
    expect(flying.inactiveKeywords).toEqual([]);
    expect(sameFace(grounded, flying)).toBe(false);
});

test("the original face of a variable creature retains its stars and a live face shows its evaluated stats", () => {
    const horse = cardData.find(card => card.name === "Nightmare");
    expect(faceValues(horse)).toMatchObject({ power: "*", toughness: "*" });
    expect(faceValues(horse, { ...horse, definition: horse, abilities: [], subtypes: horse.subtypes, rulesText: horse.oracle_text,
        power: 3, toughness: 3, basePower: 3, baseToughness: 3 })).toMatchObject({ power: "3", toughness: "3" });
});

test("every card has an original art crop and illustrator credit", () => {
    for (const card of cardData) {
        expect(card.image_url).toMatch(/^https:\/\/cards\.scryfall\.io\/art_crop\/front\/[a-f0-9]\/[a-f0-9]\/[a-f0-9-]+\.jpg$/);
        expect(card.artist?.trim(), card.name).toBeTruthy();
    }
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
    expect(frameLayers(island, new Set(["R"]))).toEqual({ frame: "lr", stats: "m15PTR" });
    expect(frameLayers(island, new Set())).toEqual({ frame: "lu", stats: "m15PTU" });
    const bears = cardData.find(card => card.name === "Grizzly Bears");
    expect(frameLayers(bears, new Set(["U", "R"]))).toEqual({ frame: "m15FrameM", stats: "m15PTM" });
    expect(frameLayers(bears, new Set())).toEqual({ frame: "m15FrameA", stats: "m15PTA" });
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
    const forest = faceValues(island, { ...island, definition: island, abilities: [], subtypes: ["Forest"], rulesText: island.oracle_text,
        basePower: 0, baseToughness: 0 });
    expect(forest).toMatchObject({ manaSymbol: "G", rulesText: "{T}: Add {G}." });
});

test("a dual land shows its two frame colours and updates both the frame and mana text when its types change", () => {
    const bayou = cardData.find(card => card.name === "Bayou");
    expect(faceValues(bayou)).toMatchObject({ basic: false, rulesText: "{T}: Add {B} or {G}." });
    expect(frameLayers(bayou)).toEqual({ frame: "lb", rightFrame: "lg", stats: "m15PTC" });

    const subtypes = ["Swamp"];
    const changed = frameLayers(bayou, new Set(), subtypes);
    expect(changed).toEqual({ frame: "lb", stats: "m15PTB" });
    expect(frameKey(changed)).not.toBe(frameKey(frameLayers(bayou)));
    const state = { ...bayou, definition: bayou, abilities: [] as const, subtypes, rulesText: bayou.oracle_text, basePower: 0, baseToughness: 0 };
    expect(faceValues(bayou, state)).toMatchObject({ basic: false, manaSymbol: undefined, rulesText: "{T}: Add {B}." });
});
