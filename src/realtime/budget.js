// 每日后台请求预算护栏：无副 API 一律锁死后台，发请求前先扣预算，默认上限 6（可调 0–30），按现实日历天自动归零。

export function clampBudgetLimit(getSettings) {
    const raw = Number(getSettings?.()?.rules?.dailyBackgroundBudget ?? 6);
    return Math.min(30, Math.max(0, Math.trunc(Number.isFinite(raw) ? raw : 6))); // 非数字回落默认 6，不是 0 也不是 NaN
}

export function getBudgetStatus({ phone, settings, dateStr }) {
    const limit = clampBudgetLimit(() => settings);
    const used = phone?.budget?.date === dateStr ? Math.max(0, Math.trunc(Number(phone.budget.usedCount) || 0)) : 0;
    return { date: dateStr, used, limit, remaining: Math.max(0, limit - used) };
}

export async function reserveBudget({ store, getSettings, subApi, kernel, dateStr }) {
    if (!kernel.isEnabled()) return { ok: false, reason: 'disabled' };
    if (!subApi.status({ manual: false }).backgroundAllowed) return { ok: false, reason: 'no_subapi' };
    const limit = clampBudgetLimit(getSettings);
    if (limit <= 0) return { ok: false, reason: 'exhausted', used: 0, limit: 0, remaining: 0 };

    let out = { ok: false, reason: 'exhausted', used: limit, limit, remaining: 0 };
    await store.mutatePhone(p => {
        p.budget ??= { date: '', usedCount: 0 };
        if (p.budget.date !== dateStr) {
            p.budget.date = dateStr;
            p.budget.usedCount = 0;
        }
        if (p.budget.usedCount < limit) {
            p.budget.usedCount += 1;
            out = { ok: true, date: dateStr, used: p.budget.usedCount, limit, remaining: Math.max(0, limit - p.budget.usedCount) };
        } else {
            out = { ok: false, reason: 'exhausted', date: dateStr, used: p.budget.usedCount, limit, remaining: 0 };
        }
    });
    return out;
}

/** 扣了数、请求却没发出去：退回去。 */
export async function refundBudget({ store, dateStr }) {
    await store.mutatePhone(p => {
        if (p.budget?.date === dateStr && p.budget.usedCount > 0) p.budget.usedCount -= 1;
    });
}
