import { collectReferences, isImageFile, isOwnedImage, imageBaseName, readJson } from './refs.js';

export function createImageCleanup({ host, store, now = Date.now }) {
    const storage = host.imageCleanup;
    let plan, busy = false;

    async function inspect(backups, cancelled) {
        const stopped = () => { if (cancelled()) throw new Error('已取消'); };
        if (!storage) return { files: [], uncertain: 0 };
        if (store.getPending('settings') || host.save.status().error) throw new Error('有存档还没保存好，先不清理');
        const settings = store.getSettings(), refs = collectReferences();
        const snapshot = await storage.snapshot();
        try {
            return await inspectSnapshot(snapshot, settings, refs, backups, stopped);
        } finally { await snapshot.close?.(); }
    }

    async function inspectSnapshot(snapshot, settings, refs, backups, stopped) {
        stopped();
        refs.add(settings);
        for (const file of backups) {
            stopped();
            refs.add(readJson(await file.text(), '选中的旧备份'));
        }
        const disk = await snapshot.readSaves(refs.add, stopped);
        const all = snapshot.files.filter(file => isImageFile(file.name));
        // 旧生图与发进楼层的图同名制。只有已随人生图册落档的专用文件能证明归属。
        const owned = ({ name, mtime }) => isOwnedImage(name) && Number.isFinite(disk.owned[name])
            && disk.owned[name] === settings.drawImageFiles?.[name] && Math.max(mtime, disk.owned[name]) <= now() - 10 * 60_000;
        if (all.some(owned)) await snapshot.readChats(refs.add, stopped);
        refs.add(storage.currentChat());
        await refs.readShards(async ref => { stopped(); return snapshot.readShard(ref); });
        await disk.check();
        stopped();
        if (store.getSettings() !== settings) throw new Error('存档刚有变动，请重新扫描');
        const unused = all.filter(file => !refs.images.has(imageBaseName(file.name)));
        return {
            files: unused.filter(owned), uncertain: unused.filter(file => !owned(file)).length,
            async check(file) {
                await disk.check();
                if (store.getSettings() !== settings) throw new Error('存档刚有变动');
                const current = collectReferences();
                current.add(storage.currentChat());
                if (current.images.has(imageBaseName(file.name))) throw new Error('有图片刚被聊天引用');
            },
        };
    }

    return {
        async scan({ backups = [], cancelled = () => false } = {}) {
            if (busy) throw new Error('正在检查图片，请稍等');
            busy = true;
            plan = undefined;
            try {
                const { files, uncertain } = await inspect(backups, cancelled);
                plan = { files, backups: [...backups] };
                return { count: files.length, bytes: files.reduce((total, file) => total + file.size, 0), uncertain };
            } finally { busy = false; }
        },
        async remove({ confirm, cancelled = () => false } = {}) {
            if (confirm !== true || !plan || busy) throw new Error('请先扫描，再确认清理');
            const { files, backups } = plan;
            plan = undefined;
            busy = true;
            let deleted = 0, error = '';
            try {
                if (!cancelled() && files.length) {
                    const fresh = await inspect(backups, cancelled);
                    const matches = new Map(fresh.files.map(file => [file.name, file]));
                    for (const file of files) {
                        if (cancelled()) break;
                        const next = matches.get(file.name);
                        if (file.size !== next?.size || file.mtime !== next.mtime) continue;
                        await fresh.check(file);
                        if (cancelled()) break;
                        await storage.remove(file.name);
                        deleted++;
                    }
                }
            } catch (cause) { if (!cancelled()) error = cause.message || '清理中断'; }
            finally { busy = false; }
            return { deleted, remaining: files.length - deleted, cancelled: cancelled(), error };
        },
    };
}
