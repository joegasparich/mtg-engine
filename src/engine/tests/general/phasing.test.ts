import Card from "@engine/Card";
import { CombatManager } from "@engine/CombatManager";
import { statModifier } from "@engine/effects/PowerToughness";
import { GameEvent_ChangeCardZone,GameEvent_Cleanup,GameEvent_LoseGame,GameEvent_PhaseIn,GameEvent_PhaseOut,GameEvent_TapCard,GameLossReason,GameRecordType } from "@engine/events";
import { GameEvent_CreateToken } from "@engine/events/GameEvent_CreateToken";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { CardObject } from "@engine/GameObject";
import type Player from "@engine/Player";
import { addTestCard,moveTestCard } from "@engine/tests/testData";
import { CardType } from "~/defs";
import { cardData } from "~/index";

let player: Player;
let opponent: Player;
const definition = (name: string) => cardData.find(card => card.name === name);
const add = (name: string, owner = player) => addTestCard(definition(name), owner, owner.battlefield);
const perform = gameEventManager.performImmediate.bind(gameEventManager);

beforeEach(() => {
    Game.init();
    player = game.addPlayer([]);
    opponent = game.addPlayer([]);
});

test("phasing removes a token from combat and ordinary effects while retaining it on the battlefield", () => {
    const creation = new GameEvent_CreateToken(player, definition("Grizzly Bears"));
    expect(perform(creation)).toBe(true);
    const token = player.battlefield.objects[0];
    const equipment = addTestCard({ ...definition("Sol Ring"), name: "Equipment", types: [CardType.Artifact],
        subtypes: ["Equipment"], abilities: [] },
        opponent, opponent.battlefield);
    equipment.attachedTo = token;
    CombatManager.attackingCreatures.set(token, opponent);
    token.damageTaken = 1;

    expect(perform(new GameEvent_PhaseOut(token))).toBe(true);
    expect(token.physicalZone).toBe(player.battlefield);
    expect(token.zone).toBeUndefined();
    expect(player.battlefield.phasedOutPermanents.has(token)).toBe(true);
    expect(equipment.phasedOut).toBe(true);
    expect(perform(new GameEvent_PhaseIn(equipment))).toBe(false);
    expect(CombatManager.isAttacking(token)).toBe(false);
    expect(perform(new GameEvent_TapCard(token))).toBe(false);
    expect(perform(new GameEvent_ChangeCardZone(token, game.exile))).toBe(false);
    perform(new GameEvent_Cleanup(player));
    expect(token.damageTaken).toBe(0);

    expect(perform(new GameEvent_PhaseIn(token))).toBe(true);
    expect(token.zone).toBe(player.battlefield);
    expect(equipment.attachedTo).toBe(token);
    expect(equipment.phasedOut).toBe(false);
    expect(player.battlefield.objects).toEqual([token]);
    expect(gameEventManager.records.thisTurn(GameRecordType.ZoneChanged).map(record => record.newObject)).toEqual([token, equipment]);
});

test("phasing suspends static abilities and excludes absent objects from new resolved effects", () => {
    const lord = add("Lord of Atlantis");
    const merfolk = add("Merfolk of the Pearl Trident");
    expect(merfolk.power).toBe(2);
    perform(new GameEvent_PhaseOut(lord));
    expect(merfolk.power).toBe(1);

    gameEventManager.effects.layers.registerResolved({ select: () => [lord, merfolk], changes: [statModifier(() => [3, 3])] });
    perform(new GameEvent_PhaseIn(lord));
    expect(lord.power).toBe(2);
    expect(merfolk.power).toBe(5);
});

test("an Aura that phases out directly loses its attachment if the host changes zones", () => {
    const bears = add("Grizzly Bears", opponent);
    const move = new GameEvent_ChangeCardZone(new CardObject(new Card(definition("Unholy Strength"), player)),
        player.battlefield, { attachedTo: bears });
    expect(perform(move)).toBe(true);
    const [aura] = player.battlefield.objects;
    expect(perform(new GameEvent_PhaseOut(aura))).toBe(true);
    expect(bears.phasedOut).toBe(false);
    moveTestCard(bears, opponent.hand);
    expect(perform(new GameEvent_PhaseIn(aura))).toBe(true);
    expect(aura.attachedTo).toBeUndefined();
    game.checkState();
    expect(player.graveyard.objects.map(card => card.card)).toEqual([aura.card]);
});

test("a phased-out permanent leaves the game when its owner leaves", () => {
    game.addPlayer([]);
    const bears = add("Grizzly Bears", opponent);
    perform(new GameEvent_PhaseOut(bears));
    perform(new GameEvent_LoseGame(opponent, GameLossReason.LifeTotal));
    expect(bears.retired).toBe(true);
    expect(opponent.battlefield.includePhasedOut()).toEqual([]);
    expect(gameEventManager.records.thisTurn(GameRecordType.ObjectLeftGame)).toContainEqual(expect.objectContaining({ object: bears, wasPhasedOut: true }));
});
