import { type GameRecord,GameRecordType } from "@engine/events/GameRecord";
import type { ActionTarget } from "@engine/actions/PlayerActionManager";
import { Permanent,Spell,StackAbility } from "@engine/GameObject";
import { ManaUtility } from "@engine/mana";
import { publicAction } from "@engine/PlayerObservation";
import Player from "@engine/Player";

type DeclaredAttack = {
    attacker: { id: number; name: string; power: number };
    defender: { seat: number; name: string; life: number };
};

export type TableChatPlay = { actor: number; affectedSeats: readonly number[]; tableWide?: boolean } & (
    | { action: NonNullable<ReturnType<typeof publicAction>>; rules: readonly string[]; chosenX?: number }
    | { attacks: readonly DeclaredAttack[] }
);

const massRemoval = /\b(?:destroy|exile|return) (?:all|each)\b|\beach player\b[^.]*\bsacrifices?\b/i;
const massDamage = /\bdamage to (?:all|each)\b/i;
const singleController = /\b(?:you|that player|target player) controls?\b/i;

function targetSeat(target: ActionTarget) {
    if (target instanceof Player) return target.id;
    if (target instanceof Permanent || target instanceof Spell || target instanceof StackAbility) return target.controller?.id;
}

export function* tableChatPlays(records: readonly GameRecord[]): Generator<TableChatPlay> {
    const attacks = new Map<number, DeclaredAttack[]>();
    for (const record of records) {
        if (record.type === GameRecordType.Attacks) {
            const { attacker, defender } = record;
            const seat = attacker.controller?.id;
            if (seat === undefined) continue;
            const group = attacks.get(seat) ?? [];
            group.push({ attacker: { id: attacker.id, name: attacker.displayName, power: Math.max(attacker.power ?? 0, 0) },
                defender: { seat: defender.id, name: defender.name, life: defender.life } });
            attacks.set(seat, group);
            continue;
        }
        if (record.type !== GameRecordType.SpellCast && record.type !== GameRecordType.AbilityActivated) continue;
        if (record.type === GameRecordType.AbilityActivated && record.ability.def.isManaAbility) continue;
        const spell = record.type === GameRecordType.SpellCast ? record.spell : undefined;
        const characteristics = spell?.characteristics;
        const action = publicAction(record);
        const rules = record.type === GameRecordType.SpellCast
            ? characteristics.abilities.map(ability => ability.getRulesText(characteristics.wordReplacements)).filter(Boolean)
            : [record.ability.getRulesText()];
        const targets = record.type === GameRecordType.SpellCast ? spell.targets : record.targets;
        const actor = record.player.id;
        const affectedSeats = [...new Set(targets.map(targetSeat).filter(seat => seat !== undefined && seat !== actor))];
        const instructions = rules.flatMap(rule => rule.split(/[.\n]+/));
        const tableWide = instructions.some(rule => !singleController.test(rule) && (massRemoval.test(rule)
            || (massDamage.test(rule) && !/\b1 damage to\b/i.test(rule) && !(spell?.chosenX < 2 && /\bX damage to\b/i.test(rule)))));
        // Leave the final call to the bot. These checks avoid requests for routine plays.
        const interaction = targets.some(target => target instanceof Spell || target instanceof StackAbility
            || (target instanceof Permanent && target.controller !== record.player));
        if (interaction || instructions.some(rule => massRemoval.test(rule) || massDamage.test(rule))
            || ManaUtility.getManaValue(characteristics?.cost) >= 5)
            yield { actor, affectedSeats, tableWide: tableWide || undefined, action, rules, chosenX: spell?.chosenX || undefined };
    }
    for (const [seat, group] of attacks) {
        const powerByDefender = new Map<number, number>();
        for (const { attacker, defender } of group)
            powerByDefender.set(defender.seat, (powerByDefender.get(defender.seat) ?? 0) + attacker.power);
        if (group.length >= 3 || group.reduce((power, attack) => power + attack.attacker.power, 0) >= 5
            || group.some(({ defender }) => powerByDefender.get(defender.seat) >= defender.life))
            yield { actor: seat, affectedSeats: [...powerByDefender.keys()], attacks: group };
    }
}
