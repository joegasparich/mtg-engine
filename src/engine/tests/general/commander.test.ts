import Game,{ game,GameVariant } from "@engine/Game";
import { ActionKind,DecisionKind } from "@engine/PlayerDecision";
import type Player from "@engine/Player";
import { Spell } from "@engine/GameObject";
import { StepIndex } from "@engine/Step";
import { DamageKind,DiscardCause,GameEvent_ChangeCardZone,GameEvent_DealDamage,GameEvent_DestroyPermanent,GameEvent_DiscardCard,
    ManaPaymentDecision,OptionalDecision } from "@engine/events";
import { GameEvent_CastSpell } from "@engine/events/GameEvent_CastSpell";
import { GameEvent_CheckManaCost } from "@engine/events/GameEvent_CheckManaCost";
import { GameEvent_Counter } from "@engine/events/GameEvent_Counter";
import { GameLossReason } from "@engine/events/GameEvent_LoseGame";
import { GameRecordType } from "@engine/events/GameRecord";
import gameEventManager from "@engine/events/GameEventManager";
import { DamagePreventionKind,DamageRedirectionKind } from "@engine/effects/DamagePrevention";
import { ContinuousEffectKind } from "@engine/effects/EffectSystem";
import { ManaColour } from "@engine/mana";
import { addTestCard,moveTestCard,passPriorityRound } from "@engine/tests/testData";
import { ZoneKind } from "@engine/Zone";
import { type CardDef,CardType } from "~/defs";
import { resolveCommanderDeck } from "~/decks/commanderDeck";
import { elderDragonDecks } from "~/decks/elderDragons";
import { cardData } from "~/index";

const def = (name: string) => cardData.find(card => card.name === name);
const decks = elderDragonDecks.map(resolveCommanderDeck);

function setup(options: { first?: number; mulligans?: boolean; testCommander?: CardDef } = {}) {
    Game.init(GameVariant.Commander);
    const seats = decks.slice(0, 4).map(({ deck, commander }, seat) =>
        game.addPlayer(deck, undefined, seat === 0 ? options.testCommander ?? commander : commander));
    game.startGame({ allowAutoSkip: false, startingSeat: options.first ?? 0, mulligans: options.mulligans });
    return seats;
}

function commanderInZone(player: Player) {
    return game.commander.zone.objects.find(card => card.owner === player);
}

function respond(player: Player, decision: OptionalDecision) {
    const choice = game.pendingOptionalChoice;
    expect(choice?.player).toBe(player);
    choice.submit(player, decision);
}

function playCommander(player: Player) {
    const decision = game.currentDecision(player);
    expect(decision?.kind).toBe(DecisionKind.Actions);
    if (decision?.kind !== DecisionKind.Actions) throw new Error("Expected an action menu");
    const source = commanderInZone(player);
    const cast = decision.options.findIndex(option => option.kind === ActionKind.Play && option.source === source.id);
    expect(cast).toBeGreaterThanOrEqual(0);
    expect(game.submitDecision(player, decision.id, cast)).toBe(true);
}

test("starts with four public commanders, 40 life, a free mulligan, and a first-turn draw", () => {
    const seats = setup({ first: 2, mulligans: true });
    const starter = seats[2];
    expect(game.commander.zone.objects).toHaveLength(4);
    expect(game.observe(starter).commandZone.map(card => card.zone)).toEqual(Array(4).fill(ZoneKind.Command));
    expect(game.observe(starter).players[0].hand).toBeUndefined();
    for (const player of seats) {
        expect(player.life).toBe(40);
        expect(player.hand.objects).toHaveLength(7);
        expect(player.library.objects).toHaveLength(92);
        const want = player === starter ? OptionalDecision.Accept : OptionalDecision.Decline;
        const decision = game.currentDecision(player);
        expect(game.submitDecision(player, decision.id, want === OptionalDecision.Accept ? 1 : 0)).toBe(true);
    }
    expect(game.pendingOptionalChoice.declineLabel).toBe("Keep 7");
    respond(starter, OptionalDecision.Decline);
    expect(game.currentTurnPlayer()).toBe(starter);
    expect(game.goToStep(StepIndex.Draw)).toBe(true);
    expect(starter.hand.objects).toHaveLength(8);
});

test("counts actual command-zone payments, including countered spells, and excludes casts from hand", () => {
    const [player, opponent] = setup();
    game.goToStep(StepIndex.Main);
    const original = commanderInZone(player);
    // Another seat cannot cast this commander even when it has priority.
    expect(original.canPlayFrom(opponent)).toBe(false);
    const costs: number[] = [];
    gameEventManager.records.on(GameRecordType.SpellCast, record => {
        if (record.spell.card === original.card) costs.push(record.manaPayment.cost[ManaColour.Generic]);
    });
    for (const [tax, generic] of [[0, 2], [2, 4], [4, 6]]) {
        const commander = commanderInZone(player);
        expect(game.commander.tax(commander.card)).toBe(tax);
        const total = GameEvent_CheckManaCost.forSpell(commander);
        expect(total[ManaColour.Generic]).toBe(generic);
        expect(total.spell.manaValue).toBe(8);
        gameEventManager.addEvent(new GameEvent_CastSpell(player, commander, [], 0, undefined, { payMana: true }));
        expect(game.stack.objects).toHaveLength(0);
        expect(game.commander.tax(commander.card)).toBe(tax);

        player.addMana([2, 2, 0, 0, 2, generic]);
        playCommander(player);
        const spell = game.stack.objects.at(-1);
        expect(spell).toBeInstanceOf(Spell);
        expect(costs.at(-1)).toBe(generic);
        gameEventManager.addEvent(new GameEvent_Counter(spell));
        expect(spell.retired).toBe(true);
        respond(player, OptionalDecision.Accept);
    }
    const bounce = new GameEvent_ChangeCardZone(commanderInZone(player), player.hand);
    gameEventManager.addEvent(bounce);
    respond(player, OptionalDecision.Decline);
    const inHand = bounce.newObject;
    expect(GameEvent_CheckManaCost.forSpell(inHand)[ManaColour.Generic]).toBe(2);
    player.addMana([2, 2, 0, 0, 2, 2]);
    gameEventManager.addEvent(new GameEvent_CastSpell(player, inHand, [], 0, undefined, { payMana: true }));
    expect(costs).toEqual([2, 4, 6, 2]);
    expect(game.commander.tax(original.card)).toBe(6);
});

test("cancelling a commander’s mana payment leaves the same card available at the same tax", () => {
    const [player] = setup({ testCommander: def("Palladia-Mors") });
    game.goToStep(StepIndex.Main);
    addTestCard(def("Sunglasses of Urza"), player, player.battlefield);
    player.addMana([4, 0, 0, 2, 2, 2]);
    const commander = commanderInZone(player);
    playCommander(player);
    const choice = game.pendingOptionChoice;
    expect(choice?.sourceName).toBe(commander.name);
    const decision = game.currentDecision(player);
    expect(decision.kind).toBe(DecisionKind.Options);
    if (decision.kind !== DecisionKind.Options) throw new Error("Expected a payment choice");
    const cancel = decision.options.indexOf("Cancel payment");
    expect(cancel).toBeGreaterThanOrEqual(0);
    expect(game.submitDecision(player, decision.id, cancel)).toBe(true);
    expect(game.stack.objects).toHaveLength(0);
    expect(commanderInZone(player)).toBe(commander);
    expect(game.commander.tax(commander.card)).toBe(0);
});

test.each([ZoneKind.Hand, ZoneKind.Library, ZoneKind.Graveyard, ZoneKind.Exile] as const)(
    "offers either destination for a commander moving to %s", kind => {
        const [player, next] = setup();
        game.goToStep(StepIndex.Main);
        for (const [owner, accept] of [[player, true], [next, false]] as const) {
            const source = moveTestCard(commanderInZone(owner), owner.battlefield);
            const destination = kind === ZoneKind.Exile ? game.exile : owner[kind];
            const move = new GameEvent_ChangeCardZone(source, destination);
            gameEventManager.addEvent(move);
            if (kind === ZoneKind.Graveyard || kind === ZoneKind.Exile)
                expect(move.newObject.zone).toBe(destination);
            else
                expect(source.zone).toBe(owner.battlefield);
            respond(owner, accept ? OptionalDecision.Accept : OptionalDecision.Decline);
            game.checkState();
            expect(game.pendingOptionalChoice).toBeNull();
            const final = accept ? game.commander.zone : destination;
            expect(final.objects.some(card => card.card === source.card)).toBe(true);
        }
    });

test("Library of Leng can replace a commander's discard, then the owner can replace its move to the library", () => {
    const [player] = setup();
    game.goToStep(StepIndex.Main);
    addTestCard(def("Library of Leng"), player, player.battlefield);
    const move = new GameEvent_ChangeCardZone(commanderInZone(player), player.hand);
    gameEventManager.addEvent(move);
    respond(player, OptionalDecision.Decline);
    const discard = new GameEvent_DiscardCard(player, move.newObject, DiscardCause.Effect);
    gameEventManager.addEvent(discard);
    expect(game.pendingOptionalChoice?.sourceName).toBe("Library of Leng");
    respond(player, OptionalDecision.Accept);
    expect(game.pendingOptionalChoice?.sourceName).toBe(move.newObject.name);
    respond(player, OptionalDecision.Accept);
    expect(discard.newObject.zone).toBe(game.commander.zone);
});

test("collects simultaneous death returns in APNAP order and puts death triggers on the stack afterward", () => {
    const [first, , starter] = setup({ first: 2 });
    game.goToStep(StepIndex.Main);
    const a = moveTestCard(commanderInZone(first), first.battlefield);
    const b = moveTestCard(commanderInZone(starter), starter.battlefield);
    a.grantAbility({ parts: { AbilityPart_Trigger_Dies: {}, AbilityPart_Effect_LoseLife: { target: "THIS.owner", amount: 1 } } }, a);
    gameEventManager.performSimultaneous([new GameEvent_DestroyPermanent(a), new GameEvent_DestroyPermanent(b)]);
    game.checkState();
    expect(game.stack.objects).toHaveLength(0);
    expect(first.graveyard.objects[0].card).toBe(a.card);
    respond(starter, OptionalDecision.Accept);
    expect(starter.graveyard.objects[0].card).toBe(b.card);
    respond(first, OptionalDecision.Accept);
    expect(game.commander.zone.objects.map(card => card.card)).toEqual(expect.arrayContaining([a.card, b.card]));
    expect(game.stack.objects).toHaveLength(1);
    passPriorityRound();
    expect(first.life).toBe(39);
});

test("a commander that leaves exile within the same resolution gets no return prompt", () => {
    const [player] = setup();
    game.goToStep(StepIndex.Main);
    const start = moveTestCard(commanderInZone(player), player.battlefield);
    const exile = new GameEvent_ChangeCardZone(start, game.exile);
    exile.then(() => gameEventManager.addEvent(new GameEvent_ChangeCardZone(exile.newObject, player.battlefield)));
    gameEventManager.addEvent(exile);
    expect(exile.newObject.retired).toBe(true);
    expect(player.battlefield.objects.some(card => card.card === start.card)).toBe(true);
    expect(game.pendingOptionalChoice).toBeNull();
});

test("combat damage is tracked per physical commander and recipient through zone and control changes", () => {
    const [one, two, three, four] = setup();
    game.goToStep(StepIndex.Main);
    const first = moveTestCard(commanderInZone(one), one.battlefield);
    const second = moveTestCard(commanderInZone(two), two.battlefield);
    addTestCard(def("Clone"), four, four.battlefield);
    respond(four, OptionalDecision.Accept);
    game.pendingResolutionChoice.submit(four, [first]);
    const copy = four.battlefield.objects.at(-1);
    expect(copy.name).toBe(first.name);
    const hit = (source: typeof first, recipient: Player, damage: number, kind = DamageKind.Combat) =>
        gameEventManager.addEvent(new GameEvent_DealDamage(source, recipient, damage, kind));
    hit(first, one, 1, DamageKind.Noncombat);
    hit(copy, one, 1);
    hit(second, one, 5);
    hit(first, one, 7);
    hit(first, four, 8);
    const exiled = moveTestCard(first, game.exile);
    respond(one, OptionalDecision.Decline);
    const back = moveTestCard(exiled, one.battlefield);
    back.controller = three;
    hit(back, one, 7);
    hit(back, one, 7);
    expect(game.commander.damageTo(one)).toEqual([
        { owner: two.id, name: second.name, amount: 5 },
        { owner: one.id, name: first.name, amount: 21 },
    ]);
    expect(game.commander.damageTo(four)).toEqual([{ owner: one.id, name: first.name, amount: 8 }]);
    expect(one.life).toBeGreaterThan(0);
    expect(one.lossReason).toBe(GameLossReason.CommanderDamage);
    expect(game.remainingPlayers).toEqual([two, three, four]);
    expect(game.isOver).toBe(false);
    expect(back.retired).toBe(true);
});

test("counts redirected combat damage at its actual recipient after prevention", () => {
    const [one, two, three] = setup();
    game.goToStep(StepIndex.Main);
    const dragon = moveTestCard(commanderInZone(one), one.battlefield);
    const ability = dragon.abilities[0];
    gameEventManager.startContinuousUntilEndOfTurn(ability, {
        kind: ContinuousEffectKind.DamageEffect,
        rule: { kind: DamageRedirectionKind.NextHit, recipient: two, destination: three, source: dragon },
    });
    gameEventManager.startContinuousUntilEndOfTurn(ability, {
        kind: ContinuousEffectKind.DamageEffect,
        rule: { kind: DamagePreventionKind.Points, target: three, amount: 2 },
    });
    gameEventManager.addEvent(new GameEvent_DealDamage(dragon, two, 7, DamageKind.Combat));
    expect(game.commander.damageTo(two)).toEqual([]);
    expect(game.commander.damageTo(three)).toEqual([{ owner: one.id, name: dragon.name, amount: 5 }]);
    expect([two.life, three.life]).toEqual([40, 35]);
});

test.each(decks)("$commander.name can cast and pay upkeep using its deck's lands", ({ commander, deck }) => {
    Game.init(GameVariant.Commander);
    const player = game.addPlayer(deck, undefined, commander);
    for (const other of decks.filter(entry => entry.commander !== commander).slice(0, 3))
        game.addPlayer(other.deck, undefined, other.commander);
    // Reproducible goldfish with the full lists. The other seats pass and keep their hand sizes legal.
    let seed = commander.name.length;
    const random = vi.spyOn(Math, "random").mockImplementation(() => {
        seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
        return seed / 2 ** 32;
    });
    try {
        game.startGame({ allowAutoSkip: false });
    } finally {
        random.mockRestore();
    }

    const commanderCard = commanderInZone(player);
    for (let turns = 0; turns < 80 && !game.stack.objects.length; turns++) {
        expect(game.goToStep(StepIndex.Main)).toBe(true);
        while (game.pendingResolutionChoice) {
            const choice = game.pendingResolutionChoice;
            expect(choice.sourceName).toBe("Cleanup");
            const discard = choice.options.toSorted((a, b) => Number(a.hasType(CardType.Land)) - Number(b.hasType(CardType.Land)));
            choice.submit(choice.player, discard.slice(0, choice.count));
        }
        if (game.currentTurnPlayer() !== player) continue;
        const land = player.hand.objects.find(card => card.hasType(CardType.Land));
        if (land) {
            const decision = game.currentDecision(player);
            if (decision.kind !== DecisionKind.Actions) throw new Error("Expected a land play");
            const play = decision.options.findIndex(option => option.kind === ActionKind.Play && option.source === land.id);
            expect(game.submitDecision(player, decision.id, play)).toBe(true);
        }

        const decision = game.currentDecision(player);
        if (decision.kind !== DecisionKind.Actions) throw new Error("Expected a main phase");
        const cast = decision.options.findIndex(option => option.kind === ActionKind.Play && option.source === commanderCard.id);
        if (cast >= 0) expect(game.submitDecision(player, decision.id, cast)).toBe(true);
    }
    const [cast, ...triggers] = game.stack.objects;
    expect(cast instanceof Spell ? cast.card.id : undefined).toBe(commanderCard.card.id);
    // CR 603.3: A trigger from tapping City of Brass for mana resolves above the spell.
    for (let count = 0; count <= triggers.length; count++)
        passPriorityRound();
    const dragon = player.battlefield.objects.find(card => game.commander.isCommander(card.card));
    expect(dragon?.name).toBe(commander.name);
    game.addExtraTurn(player);
    game.goToStep(StepIndex.Upkeep);
    passPriorityRound();
    expect(game.pendingManaPaymentChoice?.player).toBe(player);
    game.pendingManaPaymentChoice.submit(player, ManaPaymentDecision.Pay);
    expect(dragon.zone).toBe(player.battlefield);
}, 15000);
