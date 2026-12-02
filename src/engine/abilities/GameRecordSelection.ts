import { type Ability,type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { matchesCardPredicate } from "@engine/abilities/CardPredicate";
import { selectPlayers } from "@engine/abilities/PlayerSelection";
import type { CardState } from "@engine/CardState";
import gameEventManager from "@engine/events/GameEventManager";
import { type GameRecord,GameRecordType } from "@engine/events/GameRecord";
import type { CardObject } from "@engine/GameObject";
import type { Zone,ZoneKind } from "@engine/Zone";
import type { CardPredicate } from "~/defs";

type ZoneChangeFilter = {
    zone?: ZoneKind;
    object?: GrammarKey;
    controlledBy?: GrammarKey;
    predicate?: CardPredicate;
};

export type GameRecordFilter =
    | { type: GameRecordType.AbilityActivated; ability?: GrammarKey }
    | { type: GameRecordType.ZoneChanged; before?: ZoneChangeFilter; after?: ZoneChangeFilter }
    | { type: GameRecordType.DamageDealt; source?: GrammarKey; recipient?: GrammarKey; opponentsOf?: GrammarKey }
    | { type: Exclude<GameRecordType, GameRecordType.AbilityActivated | GameRecordType.ZoneChanged | GameRecordType.DamageDealt> };

function matchesZone(ability: Ability, filter: ZoneChangeFilter | undefined, object: CardObject, zone: Zone | undefined, state: CardState) {
    if (!filter) return true;
    return (filter.zone === undefined || zone?.kind === filter.zone)
        && (!filter.predicate || matchesCardPredicate(state, filter.predicate))
        && (filter.object === undefined || object === resolveAbilityGrammar(filter.object, ability))
        && (filter.controlledBy === undefined || (state.controller !== undefined
            && state.controller === resolveAbilityGrammar(filter.controlledBy, ability)));
}

export function selectRecordsThisTurn<T extends GameRecordType>(ability: Ability, filter: GameRecordFilter & { type: T }): Extract<GameRecord, { type: T }>[];
export function selectRecordsThisTurn(ability: Ability, filter: GameRecordFilter): GameRecord[] {
    const { records } = gameEventManager;
    switch (filter.type) {
        case GameRecordType.AbilityActivated: {
            const activated = filter.ability === undefined ? undefined : resolveAbilityGrammar(filter.ability, ability);
            return records.thisTurn(filter.type).filter(record => filter.ability === undefined || record.ability === activated);
        }
        case GameRecordType.ZoneChanged:
            return records.thisTurn(filter.type).filter(record =>
                matchesZone(ability, filter.before, record.oldObject, record.oldZone, record.before)
                && matchesZone(ability, filter.after, record.newObject, record.newZone, record.after));
        case GameRecordType.DamageDealt: {
            const source = filter.source === undefined ? undefined : resolveAbilityGrammar(filter.source, ability);
            const recipient = filter.recipient === undefined ? undefined : resolveAbilityGrammar(filter.recipient, ability);
            return records.thisTurn(filter.type).filter(record =>
                (filter.source === undefined || record.source === source)
                && (filter.recipient === undefined || record.recipient === recipient)
                && (!filter.opponentsOf || selectPlayers(ability, { opponentsOf: filter.opponentsOf }).some(player => player === record.recipient)));
        }
        default:
            return records.thisTurn(filter.type);
    }
}
