import { type GrammarKey,resolveAbilityGrammar } from "@engine/abilities";
import { RegisterAbilityPart } from "@engine/abilities/registry";
import type { OneShotEffect } from "@engine/effects/EffectSystem";
import { change,Layer } from "@engine/effects/Layers";
import { GameEvent_ChangeCardZone } from "@engine/events/GameEvent_ChangeCardZone";
import gameEventManager from "@engine/events/GameEventManager";
import { CardChoiceVisibility } from "@engine/events/GameEvent_ResolutionChoice";
import { GameRecordType } from "@engine/events/GameRecord";
import { game } from "@engine/Game";
import { type CardObject,Permanent } from "@engine/GameObject";
import { Battlefield,Graveyard } from "@engine/Zone";
import { type AbilityDef,AttachmentSubtype } from "~/defs";
import type Player from "@engine/Player";
import { AbilityPart_Effect } from "../effect/AbilityPart_Effect";

@RegisterAbilityPart
export class AbilityPart_Takklemaggot_Reattach extends AbilityPart_Effect {
    creature: GrammarKey;

    perform(effect: OneShotEffect) {
        const { source } = this.ability;
        const enchanted = resolveAbilityGrammar(this.creature, this.ability);
        if (!(enchanted instanceof Permanent)) return;

        // CR 400.7d: Recover the Aura object placed in the graveyard, even if its old card had other incarnations.
        const death = gameEventManager.records.thisTurn(GameRecordType.ZoneChanged)
            .find(record => record.oldObject === source && record.newZone instanceof Graveyard);
        const card = death?.newObject;
        if (!card || !(card.zone instanceof Graveyard)) return;
        const controller = death.before.controller ?? source.owner;
        const chooser = enchanted.controller;
        const eligible = (host: CardObject) => host.zone instanceof Battlefield && card.canAttachTo(host);
        const options = game.remainingPlayers.flatMap(player => player.battlefield.objects).filter(eligible);
        const returnWithAttachment = ([attachment]: readonly CardObject[]) => {
            if (!(card.zone instanceof Graveyard)) return;
            effect.emit(new GameEvent_ChangeCardZone(card, controller.battlefield, {
                controller, attachedTo: attachment,
                entryLayerChanges: attachment ? undefined : permanent => this.nonAuraChanges(permanent, chooser),
            }));
        };
        if (options.length === 0) return returnWithAttachment([]);
        // CR 608.2d: The instruction requires a choice when a legal creature exists.
        game.requestResolutionChoice({
            player: chooser, sourceName: source.name, prompt: "Choose a creature for Takklemaggot to enchant.",
            options, count: 1, visibility: CardChoiceVisibility.Public, earlierChoices: [],
        }, returnWithAttachment, eligible);
    }

    private nonAuraChanges(permanent: Permanent, chooser: Player) {
        const curse: AbilityDef = {
            initialSlate: { CURSED_PLAYER: [chooser] },
            rulesText: "At the beginning of that player's upkeep, this enchantment deals 1 damage to that player.",
            parts: {
                AbilityPart_Trigger_StepStart: { step: "Upkeep", player: "CURSED_PLAYER" },
                AbilityPart_Effect_DealDamage: { source: "THIS", assignments: [{ target: "CURSED_PLAYER", amount: 1 }] },
            },
        };
        // CR 707.2: The returning permanent retains the Aura's printed copiable values.
        const ability = permanent.createAbility(curse);
        return [
            change(Layer.Type, () => [] as const, state => {
                state.subtypes = state.subtypes.filter(type => type !== AttachmentSubtype.Aura);
            }),
            change(Layer.Ability, () => [ability] as const, (state, curseAbility) => {
                state.abilities = [...state.abilities.filter(ability => !ability.originalDefinition.parts?.SimpleAura), curseAbility];
            }),
        ];
    }
}
