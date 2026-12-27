// 预览只读当前页面已解码的图与内嵌图。用户保存时再尝试 CORS。
function snapshot(img) {
    const tile = document.createElement('canvas');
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
    const cached = [...page.parentElement.querySelectorAll('img')];
    let changed = false;
    await Promise.all([...urls].map(async url => {
        if (!url || assets.has(url)) return;
        const existing = cached.find(img => img.getAttribute('src')===url && img.naturalWidth);
        if (existing) {
            try { assets.set(url,snapshot(existing)); changed = true; return; } catch {}
        }
        if (!fetchMissing && !url.startsWith('data:')) return;
        const img = new Image();
        img.crossOrigin = 'anonymous';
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
