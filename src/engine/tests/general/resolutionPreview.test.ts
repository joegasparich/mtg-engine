import { previewSpellDestruction } from "@engine/abilities/ResolutionPreview";
import { GameEventType } from "@engine/events";
import gameEventManager from "@engine/events/GameEventManager";
import Game,{ game } from "@engine/Game";
import { Spell } from "@engine/GameObject";
import type Player from "@engine/Player";
import { addTestCard,passPriorityRound,startMainPhase,stockLibrary } from "@engine/tests/testData";
import { cardData } from "~/index";

const definition = (name: string) => cardData.find(card => card.name === name);
let caster: Player;
let opponent: Player;

beforeEach(() => {
    Game.init();
    caster = game.addPlayer([]);
    opponent = game.addPlayer([]);
    stockLibrary(caster, 4);
    stockLibrary(opponent, 4);
    startMainPhase({ openingHandSize: 0 });
});

test("a destruction preview follows the chosen spell mode without moving its target", () => {
    const island = addTestCard(definition("Island"), opponent, opponent.battlefield);
    const land = addTestCard(definition("Mountain"), opponent, opponent.battlefield);
    const flashFlood = addTestCard(definition("Flash Flood"), caster, caster.hand);
    expect(game.stack.spellCast(caster, flashFlood, [land], 0, 1)).toBe(true);
    const spell = game.stack.objects.at(-1) as Spell;

    expect(previewSpellDestruction(spell)).toEqual(new Set());
    expect(land.zone).toBe(opponent.battlefield);
    expect(island.zone).toBe(opponent.battlefield);
    passPriorityRound();
    expect(land.zone).toBeUndefined();
    expect(opponent.hand.objects[0].name).toBe("Mountain");
});

test("a destruction preview rechecks legal targets and fires no events", () => {
    const land = addTestCard(definition("Forest"), opponent, opponent.battlefield);
    const sinkhole = addTestCard(definition("Sinkhole"), caster, caster.hand);
    expect(game.stack.spellCast(caster, sinkhole, [land])).toBe(true);
    const spell = game.stack.objects.at(-1) as Spell;
    const onDestruction = vi.fn();
    gameEventManager.onGamePerformed(GameEventType.DestroyPermanent, onDestruction);
    const revision = gameEventManager.revision;

    expect(previewSpellDestruction(spell)).toEqual(new Set([land]));
    expect(previewSpellDestruction(spell)).toEqual(new Set([land]));
    expect(gameEventManager.revision).toBe(revision);
    expect(onDestruction).not.toHaveBeenCalled();
    expect(land.zone).toBe(opponent.battlefield);
    expect(spell.zone).toBe(game.stack);

    const boomerang = addTestCard(definition("Boomerang"), opponent, opponent.hand);
    expect(game.stack.spellCast(opponent, boomerang, [land])).toBe(true);
    passPriorityRound();
    expect(previewSpellDestruction(spell)).toEqual(new Set());
    expect(onDestruction).not.toHaveBeenCalled();
});
