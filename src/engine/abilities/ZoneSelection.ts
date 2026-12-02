import { resolveAbilityGrammar,type GrammarKey } from "@engine/abilities";
import type { Ability } from "@engine/abilities/Ability";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { game } from "@engine/Game";
import { CardObject,GameObject,Permanent } from "@engine/GameObject";
import Player from "@engine/Player";
import { type Zone,ZoneKind } from "@engine/Zone";
import type { CardPredicate } from "~/defs";

export type ZoneSelection = {
    zone: ZoneKind;
    // Scope the zone lookup to a player. Omit this to scan every player's zone of this kind.
    zoneOf?: GrammarKey;
    // Filter each object's controller independently of where the engine stores it.
    controlledBy?: GrammarKey | { firstOf: readonly GrammarKey[] };
    ownedBy?: GrammarKey;
    opponentsOf?: GrammarKey;
    predicate?: CardPredicate;
    excludeSource?: boolean;
};

// Card definitions select a grammar reference (e.g. THIS.attachedTo) or objects in one or more zones.
export type ObjectSelection = Omit<ZoneSelection, "zone"> & { zone?: ZoneKind | readonly ZoneKind[]; target?: GrammarKey };

function selectedController(ability: Ability, reference: ZoneSelection["controlledBy"]): Player | undefined {
    if (!reference) return;
    const keys = typeof reference === "string" ? [reference] : reference.firstOf;
    for (const key of keys) {
        const player = resolveAbilityGrammar(key, ability);
        if (player instanceof Player) return player;
    }
}

export function selectObjects(ability: Ability, selection: ObjectSelection) {
    const { target, zone, zoneOf, controlledBy, ownedBy, opponentsOf, predicate, excludeSource } = selection;
    if ((target === undefined) === (zone === undefined))
        throw new Error("An object selector requires exactly one of 'target' and 'zone'");
    if (zone !== undefined) {
        const fromZone = (kind: ZoneKind) => selectObjectsFromZone(ability,
            { zone: kind, zoneOf, controlledBy, ownedBy, opponentsOf, predicate, excludeSource });
        return typeof zone === "string" ? fromZone(zone) : [...new Set(zone)].flatMap(fromZone);
    }

    const object = resolveAbilityGrammar(target, ability);
    if (controlledBy) {
        const controller = selectedController(ability, controlledBy);
        if (!controller || !(object instanceof GameObject) || !("controller" in object) || object.controller !== controller)
            return [];
    }
    if (!object || (excludeSource && object === ability.source)
        || (predicate && !(object instanceof CardObject && matchesCardPredicate(object, predicate))))
        return [];
    return [object];
}

export function selectObjectsFromZone(ability: Ability, selection: ZoneSelection): GameObject[] {
    const { controlledBy, ownedBy, opponentsOf, predicate } = selection;
    const controller = selectedController(ability, controlledBy);
    if (controlledBy && !controller)
        return [];
    const owner = ownedBy && resolveAbilityGrammar(ownedBy, ability);
    const opposing = opponentsOf && resolveAbilityGrammar(opponentsOf, ability);
    const opponents = opposing instanceof Player ? game.opponentsOf(opposing) : [];

    // During layer 2 the controller can already have changed while the physical partition
    // still belongs to the previous controller. Both partitions are the same battlefield.
    const battlefieldScope = selection.zone === ZoneKind.Battlefield && selection.zoneOf;
    const scope = battlefieldScope ? resolveAbilityGrammar(battlefieldScope, ability) : undefined;
    const zones = battlefieldScope ? game.remainingPlayers.map(player => player.battlefield) : getSelectionZones(ability, selection);
    return zones.flatMap(zone => zone.objects.filter(object =>
        (!selection.excludeSource || object !== ability.source)
        && (!battlefieldScope || (object instanceof Permanent && object.controller === scope))
        && (!controller || ("controller" in object && object.controller === controller))
        && (!ownedBy || (object instanceof CardObject && object.owner === owner))
        && (!opponentsOf || (object instanceof CardObject && opponents.includes(object.controller)))
        && (!predicate || (object instanceof CardObject && matchesCardPredicate(object, predicate)))));
}

type ZoneClass = abstract new () => Zone;
type ObjectInZone<T extends ZoneClass> = InstanceType<T>["objects"][number];

export function getObjectsFromSlateInZones<T extends readonly ZoneClass[]>(ability: Ability, key: GrammarKey,
    ...zoneTypes: T): readonly ObjectInZone<T[number]>[] {
    const objects: readonly unknown[] = key.includes(".") ? [resolveAbilityGrammar(key, ability)]
        : ability.readSlateValues(key);
    return objects.filter((object): object is ObjectInZone<T[number]> =>
        object instanceof GameObject && zoneTypes.some(zoneType => object.zone instanceof zoneType));
}

export function getSelectionZones(ability: Ability, { zone, zoneOf }: ZoneSelection): readonly Zone[] {
    // 400.1: Exile, stack, and command are shared. The battlefield is stored in player partitions.
    if (zone === ZoneKind.Stack || zone === ZoneKind.Exile)
        return [game[zone]];
    if (zone === ZoneKind.Command)
        return game.commander ? [game.commander.zone] : [];

    if (!zoneOf)
        return game.remainingPlayers.map(player => player[zone]);

    const player = resolveAbilityGrammar(zoneOf, ability);
    return player instanceof Player && game.remainingPlayers.includes(player) ? [player[zone]] : [];
}
