import { DamageKind,GameEvent_CastSpell,GameEvent_DealDamage,GameEvent_DestroyPermanent,GameEvent_GainLife,GameRecordType } from "@engine/events";
import gameEventManager,{ type GameEvent } from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import type Player from "@engine/Player";
import { addTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";

let player: Player;
let opponent: Player;
const definition = (name: string) => cardData.find(card => card.name === name);
const permanent = (name: string, owner = player) => addTestCard(definition(name), owner, owner.battlefield);
const inHand = (name: string, owner = player) => addTestCard(definition(name), owner, owner.hand);

beforeEach(() => {
    Game.init();
    player = game.addPlayer([]);
    opponent = game.addPlayer([]);
    game.infiniteMana = true;
    startMainPhase();
});

test.each([DamageKind.Combat, DamageKind.Noncombat])("Ali from Cairo limits life loss from %s damage", kind => {
    permanent("Ali from Cairo");
    const attacker = permanent("Grizzly Bears", opponent);
    player.life = 4;

    gameEventManager.addEvent(new GameEvent_DealDamage(attacker, player, 2, kind));
    expect(player.life).toBe(2);
    gameEventManager.addEvent(new GameEvent_DealDamage(attacker, player, 4, kind));
    expect(player.life).toBe(1);
    gameEventManager.addEvent(new GameEvent_DealDamage(attacker, player, 5, kind));
    expect(player.life).toBe(1);
    expect(gameEventManager.records.thisTurn(GameRecordType.DamageDealt).map(record => record.amount)).toEqual([2, 4, 5]);
});

test("Ali from Cairo still applies when it is destroyed in the same event", () => {
    const ali = permanent("Ali from Cairo");
    const first = permanent("Grizzly Bears", opponent);
    const second = permanent("Air Elemental", opponent);
    player.life = 5;

    gameEventManager.performSimultaneous([
        new GameEvent_DestroyPermanent(ali),
        new GameEvent_DealDamage(first, player, 3),
        new GameEvent_DealDamage(second, player, 4),
    ]);

    expect(player.graveyard.objects.some(card => card.card === ali.card)).toBe(true);
    expect(player.life).toBe(1);
    expect(gameEventManager.records.thisTurn(GameRecordType.DamageDealt)).toEqual([
        expect.objectContaining({ source: first, amount: 3 }),
        expect.objectContaining({ source: second, amount: 4 }),
    ]);
    gameEventManager.addEvent(new GameEvent_DealDamage(first, player, 2));
    expect(player.life).toBe(-1);
});

test("Ali from Cairo follows its controller and leaves unpreventable damage intact", () => {
    const ali = permanent("Ali from Cairo");
    const specter = permanent("Hypnotic Specter", player);
    const card = inHand("Mountain", opponent);
    const shield = inHand("Healing Salve", opponent);
    ali.controller = opponent;
    opponent.life = 3;

    // Apply the prevention mode now, then prohibit preventing the incoming hit.
    expect(game.stack.spellCast(opponent, shield, [opponent], 0, 1)).toBe(true);
    passPriorityRound();
    const unpreventable = (event: GameEvent) => event instanceof GameEvent_DealDamage;
    gameEventManager.onCheckRemovalOverride(unpreventable);
    try {
        const hit = new GameEvent_DealDamage(specter, opponent, 5, DamageKind.Combat);
        expect(gameEventManager.checkEvent(hit)).toBe(true);
        gameEventManager.addEvent(hit);
    } finally {
        gameEventManager.offCheckRemovalOverride(unpreventable);
    }
    expect(opponent.life).toBe(1);
    expect(gameEventManager.records.thisTurn(GameRecordType.DamageDealt)).toEqual([
        expect.objectContaining({ source: specter, recipient: opponent, amount: 5 }),
    ]);

    passPriorityRound();
    expect(opponent.hand.objects).not.toContain(card);
    gameEventManager.addEvent(new GameEvent_DealDamage(specter, player, 4));
    expect(player.life).toBe(16);
});

test("Ali from Cairo accounts for life gained from Reverse Damage in the same event", () => {
    permanent("Ali from Cairo");
    const prevented = permanent("Grizzly Bears", opponent);
    const dealt = permanent("Air Elemental", opponent);
    player.life = 2;

    gameEventManager.addEvent(new GameEvent_CastSpell(player, inHand("Reverse Damage")));
    passPriorityRound();
    expect(game.pendingResolutionChoice.options).toContain(prevented);
    game.pendingResolutionChoice.submit(player, [prevented]);

    gameEventManager.performSimultaneous([
        new GameEvent_DealDamage(prevented, player, 5, DamageKind.Combat),
        new GameEvent_DealDamage(dealt, player, 5, DamageKind.Combat),
    ]);
    expect(player.life).toBe(2);
    expect(gameEventManager.records.thisTurn(GameRecordType.LifeGained)).toEqual([
        expect.objectContaining({ player, amount: 5 }),
    ]);
    expect(gameEventManager.records.thisTurn(GameRecordType.DamageDealt)).toEqual([
        expect.objectContaining({ source: dealt, amount: 5 }),
    ]);

    gameEventManager.performSimultaneous([
        new GameEvent_GainLife(player, 2),
        new GameEvent_DealDamage(dealt, player, 7),
    ]);
    expect(player.life).toBe(1);
});

test("Ali from Cairo does not affect life loss from Lich", () => {
    permanent("Ali from Cairo");
    permanent("Lich");
    expect(player.life).toBe(0);
    expect(game.isOver).toBe(false);
    gameEventManager.addEvent(new GameEvent_DealDamage(permanent("Grizzly Bears", opponent), player, 2));
    expect(player.life).toBe(-2);
});
