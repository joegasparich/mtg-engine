import type { ManaAmount } from "@engine/mana";
import type { DamageAllocationAction } from "@engine/effects/DamagePrevention";
import type { CardObject } from "@engine/GameObject";
import type Player from "@engine/Player";
import type { BasicLandType,CardColour } from "~/defs";
import type { GameEvent_DealDamage } from "./GameEvent_DealDamage";
import { GameEvent,GameEventType } from "./GameEventManager";

export type PublicCardSelection = {
    readonly player: Player;
    readonly cards: readonly CardObject[];
    readonly label?: string;
};

export enum CardChoicePresentation {
    Board,
    Look,
    SingleCardList,
    MultiCardList,
    SingleCardOnBoard,
    ChaosOrbThrow,
}

export enum CardChoiceVisibility {
    Public = "public",
    Private = "private",
}

type CardChoiceDetails = {
    readonly lookAtOptions?: boolean;
    readonly cancellable?: boolean;
    readonly player: Player;
    readonly sourceName: string;
    readonly prompt: string;
    readonly options: readonly CardObject[];
    preview?(selection: readonly CardObject[]): void;
} & (
    { readonly count: number; readonly minCount?: number; readonly presentation?: CardChoicePresentation.Board | CardChoicePresentation.MultiCardList }
    | { readonly count: number; readonly minCount: 0; readonly presentation: CardChoicePresentation.ChaosOrbThrow; readonly source: CardObject }
    | { readonly count: 0; readonly minCount?: never; readonly presentation: CardChoicePresentation.Look }
    | { readonly count: 1; readonly minCount?: never; readonly presentation: CardChoicePresentation.SingleCardOnBoard }
    | { readonly count: 1; readonly minCount?: never; readonly presentation: CardChoicePresentation.SingleCardList; optionName?(card: CardObject): string }
);

export type CardChoice = CardChoiceDetails & (
    { readonly visibility: CardChoiceVisibility.Public; readonly earlierChoices: readonly PublicCardSelection[] }
    | { readonly visibility: CardChoiceVisibility.Private }
);

export enum ResolutionChoiceKind {
    Card,
    ManaPayment,
    ManaAmountPayment,
    ManaSpend,
    X,
    TargetCount,
    CounterCount,
    Mode,
    ReplacementOrder,
    DamagePreventionAllocation,
    Optional,
    Colour,
    BasicLandType,
    ManaAbility,
    Option,
}

export type OptionChoice = {
    readonly kind: ResolutionChoiceKind.Option;
    readonly player: Player;
    readonly sourceName: string;
    readonly prompt: string;
    readonly options: readonly string[];
    submit(player: Player, index: number): void;
};

export type ManaAbilityChoice = {
    readonly kind: ResolutionChoiceKind.ManaAbility;
    readonly player: Player;
    readonly sourceName: string;
    readonly options: readonly string[];
    submit(player: Player, index: number): void;
};

export type BasicLandTypeChoice = {
    readonly kind: ResolutionChoiceKind.BasicLandType;
    readonly player: Player;
    readonly sourceName: string;
    readonly prompt: string;
    readonly options: readonly BasicLandType[];
    submit(player: Player, type: BasicLandType): void;
};

export type ColourChoice = {
    readonly kind: ResolutionChoiceKind.Colour;
    readonly player: Player;
    readonly sourceName: string;
    readonly prompt: string;
    readonly options: readonly CardColour[];
    submit(player: Player, colour: CardColour): void;
};

export type CardResolutionChoice = CardChoice & {
    readonly kind: ResolutionChoiceKind.Card;
    canChoose(cards: readonly CardObject[]): boolean;
    cancel?(player: Player): void;
    submit(player: Player, cards: readonly CardObject[]): void;
};

export enum ManaPaymentDecision {
    Pay,
    Decline,
}

export type ManaPaymentChoice = {
    readonly kind: ResolutionChoiceKind.ManaPayment;
    readonly player: Player;
    readonly sourceName: string;
    readonly cost: string;
    submit(player: Player, decision: ManaPaymentDecision): void;
};

export type ManaAmountPaymentChoice = {
    readonly kind: ResolutionChoiceKind.ManaAmountPayment;
    readonly player: Player;
    readonly sourceName: string;
    readonly max: number;
    canChoose(value: number): boolean;
    submit(player: Player, amount: number): void;
};

export enum OptionalDecision {
    Accept,
    Decline,
}

export type OptionalChoiceDetails = {
    readonly player: Player;
    readonly sourceName: string;
    readonly prompt: string;
    readonly acceptLabel: string;
    readonly declineLabel: string;
};

export type OptionalResolutionChoice = OptionalChoiceDetails & {
    readonly kind: ResolutionChoiceKind.Optional;
    submit(player: Player, decision: OptionalDecision): void;
};

export type NumberResolutionChoice = {
    readonly required?: boolean;
    readonly player: Player;
    readonly sourceName: string;
    readonly prompt?: string;
    readonly min?: number;
    readonly max: number;
    canChoose(value: number): boolean;
    submit(player: Player, value: number | null): void;
} & ({ readonly kind: ResolutionChoiceKind.X } | { readonly kind: ResolutionChoiceKind.TargetCount }
    | { readonly kind: ResolutionChoiceKind.CounterCount });

export type ModeChoice = {
    readonly kind: ResolutionChoiceKind.Mode;
    readonly required?: boolean;
    readonly player: Player;
    readonly sourceName: string;
    readonly options: readonly { readonly text: string; readonly enabled: boolean }[];
    submit(player: Player, mode: number | null): void;
};

export type ReplacementOrderChoice = {
    readonly kind: ResolutionChoiceKind.ReplacementOrder;
    readonly player: Player;
    readonly sourceName: string;
    readonly options: readonly string[];
    submit(player: Player, index: number): void;
};

export type DamagePreventionAllocationChoice = {
    readonly kind: ResolutionChoiceKind.DamagePreventionAllocation;
    readonly player: Player;
    readonly sourceName: string;
    readonly hits: readonly GameEvent_DealDamage[];
    readonly total: number;
    readonly action: DamageAllocationAction;
    canAssign(amounts: readonly number[]): boolean;
    submit(player: Player, amounts: readonly number[]): void;
};

export type ReplacementChoice = ReplacementOrderChoice | DamagePreventionAllocationChoice;
export type ManaSpendChoice = {
    readonly kind: ResolutionChoiceKind.ManaSpend;
    readonly player: Player;
    readonly sourceName: string;
    readonly total: number;
    canPay(spend: ManaAmount): boolean;
    submit(actor: Player, spend: ManaAmount | null): void;
};

export type ResolutionChoice = ManaSpendChoice | CardResolutionChoice | BasicLandTypeChoice | ColourChoice | ManaAbilityChoice | ManaPaymentChoice | ManaAmountPaymentChoice | OptionalResolutionChoice | OptionChoice | NumberResolutionChoice | ModeChoice | ReplacementChoice;

export class GameEvent_RequestResolutionChoice extends GameEvent {
    type = GameEventType.RequestResolutionChoice;

    constructor(readonly choice: ResolutionChoice, readonly chooser: Player) {
        super();
        this.label = `Player ${chooser.id} must make a choice for ${choice.sourceName}`;
    }
}

export class GameEvent_SubmitResolutionChoice extends GameEvent {
    type = GameEventType.SubmitResolutionChoice;

    constructor(readonly choice: ResolutionChoice, readonly chooser: Player, private readonly accept: () => boolean) {
        super();
        this.label = `Player ${chooser.id} made a choice for ${choice.sourceName}`;
    }

    perform(): boolean {
        return this.accept();
    }
}
