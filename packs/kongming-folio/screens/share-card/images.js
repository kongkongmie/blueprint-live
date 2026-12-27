// 预览补载本站与内嵌图。跨域图未解码时，等用户保存再尝试 CORS。
function snapshot(img) {
    const tile = img.ownerDocument.createElement('canvas');
    const scale = Math.min(1,800/Math.max(img.naturalWidth,img.naturalHeight));
    tile.width = Math.max(1,Math.round(img.naturalWidth*scale));
    tile.height = Math.max(1,Math.round(img.naturalHeight*scale));
    const g = tile.getContext('2d');
    g.drawImage(img,0,0,tile.width,tile.height);
    g.getImageData(0,0,1,1);
    return tile;
}
export async function collect(local,assets,page,fetchMissing) {
    const urls = new Set(local.rows?.flatMap(m => [m.avatar,m.photo]) ?? [local.avatar,...local.photos.map(p => p.src)]);
    const doc = page.ownerDocument;
    const cached = [...(page.parentElement?.querySelectorAll('img') ?? [])];
    let changed = false;
    await Promise.all([...urls].map(async url => {
        if (!url || assets.has(url)) return;
        const existing = cached.find(img => img.getAttribute('src')===url && img.naturalWidth);
        if (existing) {
            try { assets.set(url,snapshot(existing)); changed = true; return; } catch {}
        }
        const target = new URL(url,doc.baseURI);
        const local = target.protocol === 'data:' || target.origin === doc.location.origin;
        if (!fetchMissing && !local) return;
        const img = doc.createElement('img');
        if (!local) img.crossOrigin = 'anonymous';
        img.referrerPolicy = 'no-referrer';
        img.src = url;
        let timer;
        try {
            await Promise.race([img.decode(),new Promise((_,reject) => { timer = setTimeout(reject,4500); })]);
            assets.set(url,snapshot(img));
            changed = true;
        } catch { img.removeAttribute('src'); }
        finally { clearTimeout(timer); }
    }));
    return changed;
}
