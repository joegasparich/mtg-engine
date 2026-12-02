import type Player from "@engine/Player";
import type { Ability,ManaOutput } from "@engine/abilities/Ability";
import type { ResolutionPreview } from "@engine/abilities/ResolutionPreview";
import type { CastingCost } from "@engine/CastingCost";
import type { GameEvent } from "@engine/events/GameEventManager";
import type { Characteristics,LayerEffect } from "@engine/effects/Layers";
import type { CardObject,Permanent,Spell } from "@engine/GameObject";

// 616.1c: Copy replacements precede ordinary battlefield entry replacements.
export enum EntryReplacementOrder {
    Copy,
    Other,
}

export type FinishEntryReplacement = (instruction?: GameEvent | (() => void) | {
    readonly beforeEntry: readonly GameEvent[];
    apply(): void;
}) => void;

export abstract class AbilityPart {
    ability: Ability;

    layerEffect?(): LayerEffect;
    reconcileLayers?(states: ReadonlyMap<CardObject, Characteristics>): void;
    continuousValues?(key: string): readonly unknown[] | undefined;
    previewResolution?(signal: string, preview: ResolutionPreview): void;

    resolvePermanentSpell?(spell: Spell): GameEvent;
    readonly entryReplacementOrder: EntryReplacementOrder = EntryReplacementOrder.Other;
    replaceEntry?(permanent: Permanent, resume: FinishEntryReplacement, resolvingSpell?: Spell): void;
    checkState?(actions: GameEvent[]): void;
    meetsCondition?(): boolean;
    canAttachTo?(target: CardObject): boolean;
    manaOutputs?(player: Player, signal: string): ManaOutput[];
    getCastingCost?(): CastingCost;
    canCast?(): boolean;

    setup(ability: Ability) {
        this.ability = ability;
    }

    cleanup(_ability: Ability) {}

    onSignalFired(_signal: string) {}
}
