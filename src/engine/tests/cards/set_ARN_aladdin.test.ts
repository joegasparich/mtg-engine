import { makeAbility } from "@engine/abilities";
import { GameEvent_ActivateAbility,GameEvent_DestroyPermanent,GameEvent_PhaseIn,GameEvent_PhaseOut,GameEvent_UntapCard } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import type { Permanent } from "@engine/GameObject";
import { ManaColour } from "@engine/mana";
import type Player from "@engine/Player";
import { addTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { CardType,Keyword } from "~/defs";
import { cardData } from "~/index";

let player: Player;
let opponent: Player;
const event = gameEventManager.addEvent.bind(gameEventManager);

function permanent(name: string, owner = player) {
    return addTestCard(cardData.find(card => card.name === name), owner, owner.battlefield);
}

function activate(aladdin: Permanent, target: Permanent) {
    event(new GameEvent_ActivateAbility(player, aladdin, aladdin.abilities[0], [target]));
}

beforeEach(() => {
    Game.init();
    player = game.addPlayer([]);
    opponent = game.addPlayer([]);
    game.infiniteMana = true;
});

test("Aladdin spends mana and taps to steal an artifact, then can steal another after untapping", () => {
    const aladdin = permanent("Aladdin");
    const first = permanent("Sol Ring", opponent);
    const second = permanent("Basalt Monolith", opponent);
    const creature = permanent("Grizzly Bears", opponent);
    startMainPhase();
    game.infiniteMana = false;
    const [ability] = aladdin.abilities;
    expect(ability.targeter.canTarget(creature)).toBe(false);
    player.manaPool[ManaColour.R] = 1;
    player.manaPool[ManaColour.Colourless] = 2;
    activate(aladdin, first);
    expect(aladdin.tapped).toBe(false);
    expect(game.stack.objects).toHaveLength(0);

    player.manaPool[ManaColour.R] = 2;
    player.manaPool[ManaColour.Colourless] = 1;
    activate(aladdin, first);
    expect(aladdin.tapped).toBe(true);
    expect(game.stack.objects).toHaveLength(1);
    expect(player.manaPool).toEqual([0, 0, 0, 0, 0, 0]);
    passPriorityRound();
    expect(first.controller).toBe(player);

    game.infiniteMana = true;
    event(new GameEvent_UntapCard(aladdin));
    expect(first.controller).toBe(player);
    activate(aladdin, second);
    passPriorityRound();
    expect(first.controller).toBe(player);
    expect(second.controller).toBe(player);

    aladdin.controller = opponent;
    expect(first.controller).toBe(opponent);
    expect(second.controller).toBe(opponent);
    aladdin.controller = player;
    expect(first.controller).toBe(opponent);
    expect(second.controller).toBe(opponent);
});

test("Aladdin rechecks the target on resolution and keeps it if it stops being an artifact later", () => {
    const aladdin = permanent("Aladdin");
    const juggernaut = permanent("Juggernaut", opponent);
    startMainPhase();

    activate(aladdin, juggernaut);
    juggernaut.types = [CardType.Creature];
    passPriorityRound();
    expect(juggernaut.controller).toBe(opponent);

    juggernaut.types = [CardType.Artifact, CardType.Creature];
    event(new GameEvent_UntapCard(aladdin));
    activate(aladdin, juggernaut);
    passPriorityRound();
    juggernaut.types = [CardType.Creature];
    expect(juggernaut.controller).toBe(player);

    event(new GameEvent_DestroyPermanent(aladdin));
    expect(juggernaut.controller).toBe(opponent);
});

test("Aladdin tracks loss of control before resolution separately for each activation", () => {
    const aladdin = permanent("Aladdin");
    const first = permanent("Sol Ring", opponent);
    const second = permanent("Basalt Monolith", opponent);
    startMainPhase();

    activate(aladdin, first);
    aladdin.controller = opponent;
    aladdin.controller = player;
    event(new GameEvent_UntapCard(aladdin));
    aladdin.abilities = [...aladdin.abilities, makeAbility({ keyword: Keyword.Haste, parts: {} }, aladdin)];
    activate(aladdin, second);
    expect(game.stack.objects).toHaveLength(2);
    passPriorityRound();
    expect(second.controller).toBe(player);
    passPriorityRound();
    expect(first.controller).toBe(opponent);
});

test("Phasing Aladdin out ends its control effects, including unresolved activations", () => {
    const aladdin = permanent("Aladdin");
    const first = permanent("Sol Ring", opponent);
    const second = permanent("Basalt Monolith", opponent);
    startMainPhase();

    activate(aladdin, first);
    passPriorityRound();
    expect(first.controller).toBe(player);
    event(new GameEvent_UntapCard(aladdin));
    activate(aladdin, second);

    event(new GameEvent_PhaseOut(aladdin));
    expect(first.controller).toBe(opponent);
    event(new GameEvent_PhaseIn(aladdin));
    passPriorityRound();
    expect(first.controller).toBe(opponent);
    expect(second.controller).toBe(opponent);
});
