import { PlayerActions } from "@engine/actions";
import playerActionManager from "@engine/actions/PlayerActionManager";
import { GameEvent_UntapCard } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import Game,{ game } from "@engine/Game";
import { type ManaAmount,ManaColour,type ManaCost,ManaUtility } from "@engine/mana";
import type Player from "@engine/Player";
import { addTestCard,moveTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { BasicLandType,CardType } from "~/defs";
import { cardData } from "~/index";
import alpha from "../../../../cards_lea.json";
import beta from "../../../../cards_leb.json";

const { Plains, Island, Swamp, Mountain, Forest } = BasicLandType;
const { W, U, B, R, G } = ManaColour;
const sets = [
    { set: "LEA", catalogue: alpha, lands: [
        ["Badlands", Swamp, Mountain, B, R], ["Bayou", Swamp, Forest, B, G],
        ["Plateau", Mountain, Plains, R, W], ["Savannah", Forest, Plains, G, W],
        ["Scrubland", Plains, Swamp, W, B], ["Taiga", Mountain, Forest, R, G],
        ["Tropical Island", Forest, Island, G, U], ["Tundra", Plains, Island, W, U],
        ["Underground Sea", Island, Swamp, U, B],
    ] },
    { set: "LEB", catalogue: beta, lands: [["Volcanic Island", Island, Mountain, U, R]] },
] as const;

const def = (name: string) => cardData.find(card => card.name === name);
let player: Player;
let opponent: Player;

beforeEach(() => {
    Game.init();
    player = game.addPlayer([]);
    opponent = game.addPlayer([]);
    startMainPhase();
});

for (const { set, catalogue, lands } of sets) {
    describe(set, () => {
        for (const [name, firstType, secondType, firstColour, secondColour] of lands) {
            test(`${name} enters untapped and offers one mana of either type`, () => {
                expect(catalogue.some(card => card.name === name)).toBe(true);
                const handCard = addTestCard(def(name), player, player.hand);
                new PlayerActions.PlayCard(handCard).perform(player);
                const [land] = player.battlefield.objects;
                expect(land.tapped).toBe(false);
                expect(land.types).toEqual([CardType.Land]);
                expect(land.subtypes).toEqual([firstType, secondType]);
                expect(land.colours.size).toBe(0);
                expect(game.stack.objects).toHaveLength(0);

                const both: ManaCost = [0, 0, 0, 0, 0, 0, 0];
                both[firstColour] = both[secondColour] = 1;
                expect(playerActionManager.canAutoPayManaCost(both, player)).toBe(false);
                const actions = playerActionManager.getCardActions(land, player);
                expect(actions.map(action => action.label())).toEqual([firstColour, secondColour].map(colour =>
                    `{T}: Add {${ManaColour[colour]}}`));
                const expected: ManaAmount = [0, 0, 0, 0, 0, 0];
                for (const [index, colour] of [firstColour, secondColour].entries()) {
                    const action = actions[index];
                    action.perform(player);
                    actions[1 - index].perform(player);
                    expected[colour]++;
                    expect(player.manaPool).toEqual(expected);
                    expect(land.tapped).toBe(true);
                    gameEventManager.addEvent(new GameEvent_UntapCard(land));
                }
            });
        }
    });
}

test("autopay reserves the blue-producing land when paying for both blue and white", () => {
    const tundra = addTestCard(def("Tundra"), player, player.battlefield);
    const plateau = addTestCard(def("Plateau"), player, player.battlefield);
    const cost = ManaUtility.parseManaString<ManaCost>("{W}{U}");
    expect(playerActionManager.payManaCost(cost, player)).toBe(true);
    expect(tundra.tapped && plateau.tapped).toBe(true);
    const taps = gameEventManager.records.thisTurn(GameRecordType.TappedForMana);
    expect(taps.find(event => event.permanent === tundra)?.mana[U]).toBe(1);
    expect(taps.find(event => event.permanent === plateau)?.mana[W]).toBe(1);
    expect(ManaUtility.asGeneric(player.manaPool)).toBe(0);
});

test("Fireball's X picker counts each of the ten dual lands once", () => {
    for (const { lands } of sets)
        for (const [name] of lands)
            addTestCard(def(name), player, player.battlefield);
    new PlayerActions.PlayCard(addTestCard(def("Fireball"), player, player.hand)).perform(player);
    expect(game.pendingSpellXChoice.max).toBe(9);
});

test("Mana Flare repeats only the colour produced by a dual and Manabarbs triggers once", () => {
    addTestCard(def("Mana Flare"), opponent, opponent.battlefield);
    addTestCard(def("Manabarbs"), opponent, opponent.battlefield);
    const land = addTestCard(def("Volcanic Island"), player, player.battlefield);
    expect(playerActionManager.canAutoPayManaCost(ManaUtility.parseManaString<ManaCost>("{U}{R}"), player)).toBe(false);
    playerActionManager.getCardActions(land, player)[1].perform(player);
    expect(player.manaPool).toEqual([0, 0, 0, 2, 0, 0]);
    expect(game.hasPendingPlayerInput).toBe(false);
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    expect(player.life).toBe(19);
});

test("Conversion finds a dual by one subtype, replaces both, and restores both when it leaves", () => {
    const land = addTestCard(def("Volcanic Island"), player, player.battlefield);
    const conversion = addTestCard(def("Conversion"), opponent, opponent.battlefield);
    const labels = () => playerActionManager.getCardActions(land, player).map(action => action.label());
    expect(land.subtypes).toEqual([Plains]);
    expect(labels()).toEqual(["{T}: Add {W}"]);
    moveTestCard(conversion, opponent.graveyard);
    expect(land.subtypes).toEqual([Island, Mountain]);
    expect(labels()).toEqual(["{T}: Add {U}", "{T}: Add {R}"]);
});
