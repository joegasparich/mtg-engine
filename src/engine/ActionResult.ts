// Rules actions normally finish synchronously. When a player must choose, their
// caller resumes with the same success/failure result after the choice commits.
type Finish = (success: boolean) => void;
export type ActionResult = boolean | ((finish: Finish) => void);

export function observeResult(result: ActionResult, finish: Finish) {
    if (typeof result === "boolean") finish(result);
    else result(finish);
}

export function actionResult(start: (finish: Finish) => void): ActionResult {
    let value: boolean | undefined;
    const observers: Finish[] = [];
    start(success => {
        value = success;
        for (const observer of observers) observer(success);
    });
    return value ?? (finish => {
        if (value !== undefined) finish(value);
        else observers.push(finish);
    });
}

export function afterSuccess(result: ActionResult, next: () => ActionResult): ActionResult {
    if (typeof result === "boolean") return result && next();
    return actionResult(finish => result(success => observeResult(success && next(), finish)));
}

export function performEach<T>(items: readonly T[], perform: (item: T) => ActionResult): ActionResult {
    let index = 0;
    const next = (): ActionResult => {
        while (index < items.length) {
            const result = perform(items[index++]);
            if (result !== true) return afterSuccess(result, next);
        }
        return true;
    };
    return next();
}
