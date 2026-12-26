// getSettings() 交给界面的那份：大块存档拿掉，key、密码、指纹一律不出去。
export function visibleSettings(settings) {
    const { key, ...vision } = settings.api.vision;
    const { visionCache, imageVerdicts, lives, brain, brainKnowledge, localCards, spareIdentities, privacyLock: lockSettings,
        account: _account, faceSalt: _faceSalt, feats: _feats, usage: _usage, visionLines: _lines, visionLineId: _line, ...rest } = settings;
    const { credential, recovery, ...publicLock } = lockSettings;
    return { ...rest, privacyLock: publicLock, api: { ...settings.api, vision: { ...vision, hasKey: !!key } } };
}
