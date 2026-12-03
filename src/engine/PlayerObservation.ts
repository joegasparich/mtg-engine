import { CombatManager } from "@engine/CombatManager";
import type Game from "@engine/Game";
import { CardObject,Permanent,Spell,StackAbility } from "@engine/GameObject";
import Player from "@engine/Player";
import type { ActionTarget } from "@engine/actions/PlayerActionManager";
import type { ManaAmount } from "@engine/mana";
import { ZoneKind } from "@engine/Zone";
import { Step,StepIndex } from "@engine/Step";
import { type GameRecord,GameRecordType } from "@engine/events/GameRecord";
import { CombatDeclarationKind,SummoningSicknessAction } from "@engine/events/GameEvent_CardInteractionChecks";
import { GameEvent_CheckCardRevealed } from "@engine/events/GameEvent_CheckCardRevealed";
import gameEventManager from "@engine/events/GameEventManager";
import { keywordRemindersFor } from "~/keywordReminders";
import { spellModeText } from "~/rulesWords";

export enum SubjectKind { Player = "player", Object = "object" }

export function subject(target: ActionTarget) {
    return { kind: target instanceof Player ? SubjectKind.Player : SubjectKind.Object, id: target.id };
}

export function targetName(target: ActionTarget) {
    if (target instanceof Player) return target.name;
    return target instanceof CardObject ? target.displayName : "Stack ability";
}

function publicTarget(target: ActionTarget) {
    if (target instanceof Player) return { ...subject(target), name: target.name };
    if (!target.zone || target.zone.kind === ZoneKind.Hand || target.zone.kind === ZoneKind.Library)
        return { name: "Unknown object" };
    const name = target instanceof StackAbility ? "Stack ability" : target instanceof CardObject ? target.displayName : undefined;
    return { ...subject(target), name };
}

// Snapshot public choices at announcement so later zone changes cannot rewrite their names or targets.
export function publicAction(record: GameRecord) {
    switch (record.type) {
        case GameRecordType.SpellCast:
            return { type: record.type, player: record.player.id, source: publicTarget(record.spell), targets: record.spell.targets.map(publicTarget) };
        case GameRecordType.SpellCopied:
            return { type: record.type, player: record.copy.caster.id, source: publicTarget(record.copy), targets: record.copy.targets.map(publicTarget) };
        case GameRecordType.AbilityActivated:
            return { type: record.type, player: record.player.id, source: { ...subject(record.ability.source), name: record.sourceName },
                ability: record.ability.activateString || record.ability.getRulesText(), targets: record.targets.map(publicTarget) };
        case GameRecordType.TriggerTargetsChosen:
            return { type: record.type, player: record.trigger.controller.id, source: publicTarget(record.trigger.source),
                ability: record.trigger.ability.getRulesText(), targets: record.trigger.targets.map(publicTarget) };
        case GameRecordType.LandPlayed:
            return { type: record.type, player: record.player.id, source: publicTarget(record.land) };
        case GameRecordType.CardRevealed:
            return { type: record.type, player: record.card.owner.id, source: { ...subject(record.card), name: record.name } };
    }
}

// CR 400.2, 402.3, 708.5 and 724.4: Looking permissions depend on the viewer.
export function canInspect(game: Game, viewer: Player | null, player: Player | undefined) {
    return !!viewer && !!player && (viewer === player || player.lossReason === undefined && game.decisionMakerFor(player) === viewer);
}

// CR 401.2, 402.3: A private look grants access only to the specified objects.
export function canSeeCard(game: Game, viewer: Player | null, card: CardObject, zone = card.zone?.kind) {
    if (zone !== ZoneKind.Hand && zone !== ZoneKind.Library) return true;
    if (zone === ZoneKind.Hand && canInspect(game, viewer, card.owner)) return true;
    if (isPubliclyRevealed(card, zone)) return true;
    const look = game.pendingResolutionChoice;
    return !!look?.lookAtOptions && canInspect(game, viewer, look.player) && look.options.includes(card);
}

export function isPubliclyRevealed(card: CardObject, zone = card.zone?.kind): boolean {
    if ((zone !== ZoneKind.Hand && zone !== ZoneKind.Library) || zone !== card.zone?.kind) return false;
    const check = new GameEvent_CheckCardRevealed(card, zone);
    gameEventManager.checkEvent(check);
    return check.revealed;
}

export function observeCard(game: Game, viewer: Player | null, card: CardObject, includeArtwork = false) {
    if (!canSeeCard(game, viewer, card)) return;
    // CR 708.9: Face-down spells and permanents are revealed at the end of the game.
    const revealAtEnd = card.zone?.kind === ZoneKind.Battlefield || card.zone?.kind === ZoneKind.Stack;
    const inspectFace = card.faceDown && (revealAtEnd && game.isOver || canInspect(game, viewer, card.controller));
    const state = card.characteristics;
    const reminders = keywordRemindersFor(state);
    const permanent = card instanceof Permanent ? card : undefined;
    const spell = card instanceof Spell ? card : undefined;
    return {
        id: card.id, name: card.displayName, owner: card.owner.id, controller: state.controller?.id,
        zone: card.zone?.kind, kind: card.card.kind, faceDown: card.faceDown,
        commander: game.commander?.isCommander(card.card) || undefined,
        faceDownDescription: card.faceDown ? card.faceDownInfo?.description : undefined,
        inspectedName: inspectFace ? card.card.def.name : undefined,
        saltScore: card.faceDown ? (inspectFace ? card.card.def.saltScore ?? null : undefined) : state.definition.saltScore ?? null,
        ...includeArtwork ? {
            printing: card.faceDown ? undefined : state.definition.printing?.set,
            image: card.faceDown ? undefined : state.definition.image_url,
            printedName: card.faceDown ? (inspectFace ? card.card.def.name : undefined) : card.card.def.name,
            faceName: card.faceDown ? undefined : permanent?.printedFace.name,
            renderAbilities: state.abilities.map(ability => ({
                keyword: ability.def.keyword, text: ability.getRulesText(state.wordReplacements),
            })),
            basePower: state.basePower, baseToughness: state.baseToughness,
            phasedOut: card.phasedOut || undefined,
            sickness: permanent && Object.values(SummoningSicknessAction).filter(action => permanent.hasSummoningSickness(action)),
        } : {},
        types: [...state.types], supertypes: [...state.supertypes], subtypes: [...state.subtypes], colours: [...state.colours],
        printedManaCost: state.definition.cost, manaCost: state.cost && [...state.cost], power: state.power, toughness: state.toughness,
        rules: state.abilities.map(ability => ability.getRulesText(state.wordReplacements)).filter(Boolean),
        modes: state.definition.spellModes?.map(mode => spellModeText(mode, state.wordReplacements)),
        keywords: state.abilities.flatMap(ability => ability.def.keyword ? [ability.def.keyword] : []),
        keywordReminders: reminders.size ? Object.fromEntries(reminders) : undefined,
        aiTips: state.definition.aiTips?.slice(),
        counters: Object.fromEntries(card.counters), tapped: permanent?.tapped, damage: permanent?.damageTaken,
        attachedTo: permanent?.attachedTo?.id, controlledSinceTurnStart: permanent?.controlledSinceTurnStart,
        chosenX: spell?.chosenX, chosenMode: spell?.chosenMode, targets: spell?.targets.map(subject),
    };
}

export function observeGame(game: Game, viewer: Player | null, includeArtwork = false) {
    if (viewer !== null && !game.players.includes(viewer)) throw new Error("Observer must be a player in this game");
    const card = (object: CardObject) => observeCard(game, viewer, object, includeArtwork);
    const stackEntry = (object: Spell | StackAbility) => object instanceof StackAbility
        ? { id: object.id, source: object.source.id, name: object.source.displayName, controller: object.controller.id,
            rules: object.ability.getRulesText(), targets: object.targets.map(subject), zone: ZoneKind.Stack,
            sourceCard: includeArtwork && object.source.physicalZone ? card(object.source) : undefined }
        : card(object);
    const look = game.pendingResolutionChoice;
    const looking = look?.lookAtOptions && canInspect(game, viewer, look.player) ? look.options : [];
    const commanderRules = game.commander;
    return {
        lookingAt: looking.map(card),
        recentPublicActions: structuredClone(game.recentPublicActions),
        viewer: viewer?.id ?? null, winner: game.winner?.id, turn: game.turnNumber, step: game.currentStepIndex, stepName: Step.toString(game.currentStepIndex), turnPlayer: game.currentTurnPlayer()?.id,
        declaredAttackers: CombatManager.declaredAnyAttackers,
        declarationLimit: includeArtwork && game.declarationPlayer ? CombatManager.declarationLimit(
            game.currentStepIndex === StepIndex.DeclareAttackers ? CombatDeclarationKind.Attack : CombatDeclarationKind.Block) : undefined,
        priorityPlayer: game.priorityPlayer?.id, declarationPlayer: game.declarationPlayer?.id,
        chooser: game.hasDecisionFor(viewer) ? viewer.id : game.decisionPlayer?.id, isOver: game.isOver,
        players: game.players.map(player => {
            const inspect = canInspect(game, viewer, player);
            const hand = inspect ? player.hand.objects : player.hand.objects.filter(object => isPubliclyRevealed(object));
            const top = player.library.getTopCard();
            const commander = commanderRules?.commanderFor(player);
            return {
                id: player.id, name: player.name, life: player.life, lossReason: player.lossReason, counters: Object.fromEntries(player.counters),
                manaPool: [...player.manaPool] as ManaAmount, handSize: player.hand.objects.length, librarySize: player.library.objects.length,
                hand: inspect || hand.length ? hand.map(card) : undefined,
                libraryTop: top && isPubliclyRevealed(top) ? card(top) : undefined,
                battlefield: (includeArtwork ? player.battlefield.includePhasedOut() : player.battlefield.objects).map(card), graveyard: player.graveyard.objects.map(card),
                commander: commander && { name: commander.def.name, tax: commanderRules.tax(commander) },
                commanderDamageTaken: commanderRules?.damageTo(player),
            };
        }),
        commandZone: commanderRules?.zone.objects.map(card),
        exile: game.exile.objects.map(card), stack: game.stack.objects.map(stackEntry),
        resolving: game.stack.resolvingObject && stackEntry(game.stack.resolvingObject),
        attackers: Array.from(CombatManager.attackingCreatures, ([attacker, defender]) =>
            ({ attacker: attacker.id, defender: defender.id, blocked: CombatManager.isBlocked(attacker) })),
        blocks: Array.from(CombatManager.blockRelationships(), ([blocker, attacker]) => ({ blocker: blocker.id, attacker: attacker.id })),
        blockAssignments: includeArtwork ? [...CombatManager.blockingCreatures].flatMap(([blocker, attackers]) =>
            [...attackers].map(attacker => ({ blocker: blocker.id, attacker: attacker.id }))) : undefined,
        bands: CombatManager.attackingBands.map(band => Array.from(band, member => member.id)),
        combatLabels: Array.from(CombatManager.labels, group => Array.from(group, ([object, label]) => ({ id: object.id, label }))).flat(),
    };
}
