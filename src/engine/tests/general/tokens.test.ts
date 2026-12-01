import { CardKind } from "@engine/Card";
import { GameEvent_ChangeCardZone,GameEvent_SacrificePermanent,OptionalDecision } from "@engine/events";
import { GameEvent_CreateToken } from "@engine/events/GameEvent_CreateToken";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import Game,{ game } from "@engine/Game";
import type { Permanent } from "@engine/GameObject";
import { addTestCard,moveTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { ZoneKind } from "@engine/Zone";
import { CardType,Keyword } from "~/defs";
import { cardData,tokenDefinitions } from "~/index";

const wasp = tokenDefinitions.Wasp;

beforeEach(() => {
    Game.init();
    game.addPlayer([]);
    game.addPlayer([]);
    startMainPhase();
});

function createToken(definition = wasp) {
    const event = new GameEvent_CreateToken(game.players[0], definition);
    gameEventManager.addEvent(event);
    return event.newObject as Permanent;
}

test("token creation applies entry replacements and produces one entry and one death trigger", () => {
    const [player] = game.players;
    const token = createToken({ ...wasp, abilities: [
        { parts: { AbilityPart_EntersTapped: {} } },
        { parts: { AbilityPart_Trigger_Enters: { subject: "THIS" }, AbilityPart_Effect_GainLife: { target: "CONTROLLER", amount: 1 } } },
        { parts: { AbilityPart_Trigger_Dies: {}, AbilityPart_Effect_GainLife: { target: "CONTROLLER", amount: 2 } } },
    ] });
    expect(token.tapped).toBe(true);
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    expect(player.life).toBe(21);

    gameEventManager.addEvent(new GameEvent_SacrificePermanent(player, token));
    expect(player.graveyard.objects).toHaveLength(0);
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    expect(player.life).toBe(23);
    expect(gameEventManager.records.thisTurn(GameRecordType.ZoneChanged).filter(e => e.newObject.card === token.card)
        .map(e => [e.oldZone?.kind, e.newZone.kind])).toEqual([
        [undefined, ZoneKind.Battlefield], [ZoneKind.Battlefield, ZoneKind.Graveyard],
    ]);
});

test.each([ZoneKind.Hand, ZoneKind.Exile, ZoneKind.Library, ZoneKind.Graveyard] as const)(
    "a token reaches %s, cannot move again during resolution, then ceases to exist", destination => {
        const [player] = game.players;
        const token = createToken();
        const zone = destination === ZoneKind.Exile ? game.exile : player[destination];
        const move = new GameEvent_ChangeCardZone(token, zone);
        // Perform both instructions before the event loop checks state-based actions.
        expect(gameEventManager.performImmediate(move)).toBe(true);
        const departed = move.newObject;
        expect(zone.objects).toContain(departed);
        for (const next of [player.battlefield, game.exile, player.hand]) {
            expect(gameEventManager.performImmediate(new GameEvent_ChangeCardZone(departed, next))).toBe(false);
        }
        expect(zone.objects).toContain(departed);
        game.checkState();
        expect(zone.objects).not.toContain(departed);
        expect(departed.retired).toBe(true);
        expect(gameEventManager.records.thisTurn(GameRecordType.ZoneChanged).filter(e => e.newObject.card === token.card)).toHaveLength(2);
    });

test("a Clone copying a token keeps its physical card and survives leaving the battlefield", () => {
    const [player] = game.players;
    const token = createToken();
    const clone = cardData.find(card => card.name === "Clone");
    addTestCard(clone, player, player.battlefield);
    game.pendingOptionalChoice.submit(player, OptionalDecision.Accept);
    game.pendingResolutionChoice.submit(player, [token]);
    const copy = player.battlefield.objects.at(-1);
    expect(copy.def).toBe(wasp);
    expect(copy.hasKeyword(Keyword.Flying)).toBe(true);
    expect(copy.card.kind).toBe(CardKind.Card);
    moveTestCard(copy, player.hand);
    expect(player.hand.objects.map(object => object.name)).toEqual(["Clone"]);
});

test("a prohibited token entry produces no permanent or zone change", () => {
    gameEventManager.onCheck(check => { check.removeWhere(event => event instanceof GameEvent_CreateToken); });
    expect(createToken()).toBeUndefined();
    expect(game.players[0].battlefield.objects).toHaveLength(0);
    expect(gameEventManager.records.thisTurn(GameRecordType.ZoneChanged)).toHaveLength(0);
});

test("a token with instant or sorcery characteristics cannot be created", () => {
    for (const type of [CardType.Instant, CardType.Sorcery])
        expect(createToken({ ...wasp, types: [type] })).toBeUndefined();
});
