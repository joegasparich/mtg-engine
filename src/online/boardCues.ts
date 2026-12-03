import type { CoinSide } from "@engine/events/GameEvent_CoinFlipped";
import type { DamageKind } from "@engine/events/GameEvent_DealDamage";
import { GameRecordType } from "@engine/events/GameRecord";
import type { SubjectKind } from "@engine/PlayerObservation";
import type { ZoneKind } from "@engine/Zone";

export type BoardCue =
    | { type: GameRecordType.ZoneChanged; from: number; to: number }
    | { type: GameRecordType.TurnedFaceUp | GameRecordType.BecomesTapped | GameRecordType.BecomesUntapped; card: number }
    | { type: GameRecordType.PhasedIn | GameRecordType.PhasedOut; card: number; tapped: boolean }
    | { type: GameRecordType.Attacks; attacker: number; defender: number; combatNumber: number }
    | { type: GameRecordType.BecomesBlockedBy; attacker: number; blocker: number; combatNumber: number }
    | { type: GameRecordType.DamageDealt; source: number; recipient: { kind: SubjectKind; id: number };
        amount: number; damageKind: DamageKind }
    | { type: GameRecordType.CoinFlipped; player: number; sourceName: string; called: CoinSide; result: CoinSide }
    | { type: GameRecordType.CardRevealed; card: number; player: number; zone?: ZoneKind;
        name: string; faceDownDescription?: string };

export type BoardCueBatch = { id: number; cues: readonly BoardCue[] };
