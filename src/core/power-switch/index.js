// 总开关的整套切换：内核、存档里的开关、存档层的监听与计时，三样一起换，一次只换一个。
// 关着时用户主动做的事（换回备份、清空）也排在同一条队里。

export function createPowerSwitch({ kernel, store, save = null, onEnabled, logger = console }) {
    let queue = Promise.resolve();
    const exclusive = task => {
        const run = queue.then(() => { kernel.guardSession(); return task(); });
        queue = run.catch(() => {});
        return run;
    };
    /** 存档层跟着内核走。关机方向要先把内存里排着的写完；返回的收尾不占队，断网时重新开机不用干等。 */
    let alignment = 0;
    function align() {
        const ticket = ++alignment;
        if (!save || kernel.isDisposed() || kernel.isFrozen()) return Promise.resolve();
        if (kernel.isEnabled()) { save.resume?.(); return Promise.resolve(); }
        return store.flush().then(() => {
            if (ticket === alignment && !kernel.isEnabled() && !kernel.isFrozen() && !kernel.isDisposed()) return save.suspend?.();
        }).catch(e => logger.warn?.('[蓝图Live] 关机收尾没做完', e));
    }
    async function turnOn() {
        await kernel.setEnabled(true);
        await onEnabled();
    }
    /** 存档自己变了（换回备份、别的设备同步来）：只让运行状态跟上，不改存档。要在队里调用。 */
    async function follow() {
        if (kernel.state === 'created' || kernel.isDisposed()) return { sealing: null };
        const on = !!store.getSettings().enabled;
        let sealing;
        try {
            if (on !== kernel.isEnabled()) {
                ++alignment;
                if (on) { save?.resume?.(); await turnOn(); }
                else await kernel.setEnabled(false);
            }
        } finally { sealing = align(); }
        return { sealing };
    }
    return {
        exclusive,
        follow,
        /** 开机读到的是关着：存档层也歇下。 */
        rest: () => (kernel.isEnabled() ? Promise.resolve() : align()),
        async set(on, opts = {}) {
            const { enabled, sealing } = await exclusive(async () => {
                ++alignment;
                let sealing;
                try {
                    if (on) {
                        save?.resume?.();
                        await store.patchSettings({ enabled: true });
                        await turnOn();
                    } else {
                        await kernel.setEnabled(false, opts);
                        await store.patchSettings({ enabled: false });
                    }
                } finally { sealing = align(); }
                return { enabled: kernel.isEnabled(), sealing };
            });
            await sealing;
            return enabled;
        },
        /** 别的设备或备份带来的变化：排队跟上。 */
        sync: () => exclusive(follow).then(out => out.sealing).catch(e => logger.warn?.('[蓝图Live] 开关状态没跟上存档', e)),
    };
}
