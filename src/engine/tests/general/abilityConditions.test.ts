import playerActionManager from "@engine/actions/PlayerActionManager";
import { GameEvent_ActivateAbility,GameEvent_TapCard,GameEvent_UntapCard } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import type Player from "@engine/Player";
import { addTestCard,FOREST,GRIZZLY_BEARS,moveTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { ZoneKind } from "@engine/Zone";
import { CardType } from "~/defs";
import { cardData } from "~/index";

let player: Player;
const creature = cardData[GRIZZLY_BEARS];

beforeEach(() => {
    Game.init();
    player = game.addPlayer([]);
    game.addPlayer([]);
});

test("a trigger checks the object supplied by its event, then checks the same object on resolution", () => {
    startMainPhase();
    const land = addTestCard(cardData[FOREST], player, player.battlefield);
    const bear = addTestCard(creature, player, player.battlefield);
    const opponent = game.players[1];
    const otherBear = addTestCard(creature, opponent, opponent.battlefield);
    addTestCard({ ...creature, abilities: [{ parts: {
        AbilityPart_Trigger_BecomesTapped: { storeAs: "TAPPED" },
        AbilityPart_Condition: { target: "TAPPED", controlledBy: "CONTROLLER", predicate: { cardType: CardType.Creature, tapped: true } },
        AbilityPart_Effect_GainLife: { target: "CONTROLLER", amount: 1 },
    } }] }, player, player.battlefield);

    gameEventManager.addEvent(new GameEvent_TapCard(land));
    gameEventManager.addEvent(new GameEvent_TapCard(otherBear));
    expect(game.stack.objects).toHaveLength(0);
    gameEventManager.addEvent(new GameEvent_TapCard(bear));
    expect(game.stack.objects).toHaveLength(1);
    gameEventManager.addEvent(new GameEvent_UntapCard(bear));
    passPriorityRound();
    expect(player.life).toBe(20);

    gameEventManager.addEvent(new GameEvent_TapCard(bear));
    passPriorityRound();
    expect(player.life).toBe(21);
});

test("activation requires all conditions before costs and resolves even if paying the cost changes one", () => {
    const source = addTestCard({ ...creature, abilities: [{ parts: {
        AbilityPart_Activate_Tap: {},
        AbilityPart_Condition: [
            { target: "THIS", predicate: { tapped: false } },
            { zone: ZoneKind.Battlefield, controlledBy: "THIS.controller", predicate: { cardType: CardType.Land } },
        ],
        AbilityPart_Effect_GainLife: { target: "CONTROLLER", amount: 1 },
    } }] }, player, player.battlefield);
    startMainPhase();
    expect(playerActionManager.getCardActions(source, player)).toHaveLength(0);
    gameEventManager.addEvent(new GameEvent_ActivateAbility(player, source, source.abilities[0]));
    expect(source.tapped).toBe(false);
    expect(game.stack.objects).toHaveLength(0);

    addTestCard(cardData[FOREST], player, player.battlefield);
    playerActionManager.getCardActions(source, player)[0].perform(player);
    expect(source.tapped).toBe(true);
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    expect(player.life).toBe(21);
});

test("a no-matches condition checks only the objects in its selection", () => {
    const source = addTestCard({ ...creature, abilities: [{ parts: {
        AbilityPart_Condition: { zone: ZoneKind.Battlefield, controlledBy: "THIS.controller",
            predicate: { cardType: CardType.Land }, none: true },
    } }] }, player, player.battlefield);
    const [ability] = source.abilities;
    const land = addTestCard(cardData[FOREST], game.players[1], game.players[1].battlefield);
    expect(ability.meetsConditions()).toBe(true);
    land.controller = player;
    expect(ability.meetsConditions()).toBe(false);
});

test("an intervening condition uses the departed source's last tapped state even if the card returns", () => {
    startMainPhase();
    const source = addTestCard({ ...creature, abilities: [{ parts: {
        AbilityPart_Trigger_BecomesTapped: { subject: "THIS" },
        AbilityPart_Condition: { target: "THIS", predicate: { tapped: true } },
        AbilityPart_Effect_GainLife: { target: "CONTROLLER", amount: 1 },
    } }] }, player, player.battlefield);
    gameEventManager.addEvent(new GameEvent_TapCard(source));
    expect(game.stack.objects).toHaveLength(1);
    // CR 603.4, 608.2h. The returned permanent is a new object with its own status.
    const returned = moveTestCard(moveTestCard(source, player.hand), player.battlefield);
    expect(returned.tapped).toBe(false);
    passPriorityRound();
    expect(player.life).toBe(21);
});
