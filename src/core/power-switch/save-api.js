// 「存档与备份」给版式包的动作。关着时也能用；换回备份后开关可能变了，要跟上。

export function createPowerSaveApi({ power, kernel, save, store, clearInspection = () => {} }) {
    return {
        status: save.status,
        flush: () => save.flush(),
        async restore(id) {
            const { sealing } = await power.exclusive(async () => {
                clearInspection();
                await save.restore(id);
                clearInspection();
                store?.invalidate();
                if (store?.getSettings().developerMode === true) await store.patchSettings({developerMode:false});
                return power.follow();
            });
            await sealing;
        },
        /** 清空整部手机，回到刚装好的样子。做完要刷新页面。 */
        async wipe({ confirm = false } = {}) {
            if (confirm !== true) throw new Error('清空需要明确确认');
            return power.exclusive(async () => {
                clearInspection();
                await kernel.setEnabled(false);
                return save.wipe();
            });
        },
    };
}
