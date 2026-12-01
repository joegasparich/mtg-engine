import { change,Layer } from "@engine/effects/Layers";
import { GameEvent_CopySpell } from "@engine/events/GameEvent_CopySpell";
import gameEventManager from "@engine/events/GameEventManager";
import { GameRecordType } from "@engine/events/GameRecord";
import Game,{ game } from "@engine/Game";
import type { Spell } from "@engine/GameObject";
import { ManaColour } from "@engine/mana";
import { addTestCard,moveTestCard,passPriorityRound,startMainPhase } from "@engine/tests/testData";
import { cardData } from "~/index";

const def = (name: string) => cardData.find(card => card.name === name);

beforeEach(() => {
    Game.init();
    game.addPlayer([]);
    game.addPlayer([]);
    startMainPhase();
});

test("a copy uses the original additional-cost payment, and its controller never pays that cost again", () => {
    const [caster, copier] = game.players;
    const ogre = addTestCard(def("Gray Ogre"), caster, caster.battlefield);
    const sacrifice = addTestCard(def("Sacrifice"), caster, caster.hand);
    expect(game.stack.spellCast(caster, sacrifice, [], 0, undefined, { card: ogre })).toBe(true);
    const [original] = game.stack.objects as Spell[];
    const event = new GameEvent_CopySpell(original, copier);
    gameEventManager.addEvent(event);

    expect(gameEventManager.records.thisTurn(GameRecordType.SpellCast)).toEqual([
        { type: GameRecordType.SpellCast, player: caster, spell: original },
    ]);
    expect(gameEventManager.records.thisTurn(GameRecordType.SpellCopied)).toEqual([
        { type: GameRecordType.SpellCopied, original, copy: event.copy },
    ]);
    expect(event.copy.additionalCostCard).toBe(ogre);
    expect(event.copy.card).not.toBe(original.card);
    expect(event.copy.abilities[0].slate.THIS[0]).toBe(event.copy);
    passPriorityRound();
    expect(copier.manaPool[ManaColour.B]).toBe(3);
    expect(copier.graveyard.objects).toHaveLength(0);
    expect(game.stack.objects).toEqual([original]);
    passPriorityRound();
    expect(caster.manaPool[ManaColour.B]).toBe(3);
    expect(caster.graveyard.objects.map(object => object.card)).toEqual([ogre.card, sacrifice.card]);
});

test("copy exceptions are copiable, later colour effects are not, and a chosen mode resolves only once", () => {
    const [caster, copier] = game.players;
    const salve = addTestCard(def("Healing Salve"), caster, caster.hand);
    expect(game.stack.spellCast(caster, salve, [caster], 0, 0)).toBe(true);
    const [original] = game.stack.objects as Spell[];
    expect(game.stack.spellCast(copier, addTestCard(def("Fork"), copier, copier.hand), [original])).toBe(true);
    passPriorityRound();
    const picker = game.pendingTargeter;
    expect(picker.source.colours).toEqual(new Set(["R"]));
    expect(original.colours).toEqual(new Set(["W"]));
    picker.onTargeted([caster], copier);
    const first = game.stack.objects.at(-1) as Spell;
    gameEventManager.effects.layers.register({ select: () => [first], changes: [
        change(Layer.Copy, () => [] as const, state => { state.name = "Copied Salve"; }),
    ] });
    first.colours = new Set(["B"]);
    const second = new GameEvent_CopySpell(first, caster);
    gameEventManager.addEvent(second);
    expect(second.copy.colours).toEqual(new Set(["R"]));
    expect(second.copy.name).toBe("Copied Salve");
    expect(second.copy.chosenMode).toBe(0);
    expect(second.copy.targets).toEqual([caster]);
    passPriorityRound();
    expect(caster.life).toBe(23);
    expect(game.stack.objects).toEqual([original, first]);
});

test("a spell copy reaches exile and ceases to exist at the state-based check", () => {
    const [caster, copier] = game.players;
    expect(game.stack.spellCast(caster, addTestCard(def("Dark Ritual"), caster, caster.hand))).toBe(true);
    const [original] = game.stack.objects as Spell[];
    const event = new GameEvent_CopySpell(original, copier);
    gameEventManager.addEvent(event);
    const exiled = moveTestCard(event.copy, game.exile);
    expect(gameEventManager.records.thisTurn(GameRecordType.ZoneChanged).at(-1)).toMatchObject({
        oldObject: event.copy, newObject: exiled, newZone: game.exile,
    });
    expect(exiled.retired).toBe(true);
    expect(game.exile.objects).toHaveLength(0);
    expect(game.stack.objects).toEqual([original]);
});
