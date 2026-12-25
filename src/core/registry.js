// 四大注册表：apps / widgets / layoutPacks / stickers。内置与第三方走同一个口。

const PACK_API_VERSION = 1;

export function createRegistry({ bus }) {
    const tables = { app: new Map(), widget: new Map(), pack: new Map() };
    const stickers = new Set();

    function put(kind, def, validate) {
        if (!def || typeof def.id !== 'string' || !def.id) throw new TypeError(`${kind} 需要字符串 id`);
        validate?.(def);
        tables[kind].set(def.id, def);
        bus.emit(`${kind}:registered`, { [`${kind}Id`]: def.id, appId: def.id });
        return () => unregister(kind, def.id);
    }
    function unregister(kind, id) {
        if (!tables[kind].delete(id)) return false;
        bus.emit(`${kind}:uninstalled`, { appId: id });
        return true;
    }

    return {
        registerApp: def => put('app', def, d => {
            if (!['public', 'private', 'relationship'].includes(d.visibility)) throw new TypeError(`App ${d.id} 必须声明 visibility`);
            if (typeof d.render !== 'function') throw new TypeError(`App ${d.id} 缺 render`);
        }),
        registerWidget: def => put('widget', def, d => { if (typeof d.render !== 'function') throw new TypeError(`Widget ${d.id} 缺 render`); }),
        registerLayoutPack: def => put('pack', def, d => {
            if (d.apiVersion !== PACK_API_VERSION) throw new Error(`版式包 ${d.id} apiVersion=${d.apiVersion}，内核只接受 ${PACK_API_VERSION}`);
            for (const key of ['renderShell', 'screens', 'parts', 'layoutCodec']) if (!d[key]) throw new TypeError(`版式包 ${d.id} 缺 ${key}`);
        }),
        registerSticker(name) { stickers.add(String(name)); return () => stickers.delete(String(name)); },
        unregisterApp: id => unregister('app', id),
        getApp: id => tables.app.get(id) ?? null,
        getPack: id => tables.pack.get(id) ?? null,
        listApps: () => [...tables.app.values()],
        listWidgets: () => [...tables.widget.values()],
        listPacks: () => [...tables.pack.values()],
        listStickers: () => [...stickers],
        hasSticker: name => stickers.has(name),
    };
}
