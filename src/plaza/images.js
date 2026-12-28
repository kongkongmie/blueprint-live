import {newId} from '../core/uuid.js';

const limit = 200*1024;
const types = ['image/webp','image/png','image/jpeg','image/gif'];

const toBlob = (canvas,type,quality) => new Promise(resolve=>canvas.toBlob(resolve,type,quality));
const unreadable = () => Object.assign(Error('无法读取这张图片'),{unreadable:true});

async function compress(win,src,avatar,signal) {
    const url = new URL(src,win.location.href);
    if (!['data:','blob:','https:'].includes(url.protocol) && url.origin!==win.location.origin)
        throw Error('图片地址无效');
    const response = await win.fetch(url.href,{referrerPolicy:'no-referrer',signal}).catch(() => { throw unreadable(); });
    if (!response.ok) throw unreadable();
    if (Number(response.headers.get('Content-Length'))>20*1024*1024) throw Error('图片格式或大小不合适');
    const blob = await response.blob();
    if (blob.size>20*1024*1024 || !types.includes(blob.type)) throw Error('图片格式或大小不合适');
    const bitmap = await win.createImageBitmap(blob);
    try {
        const {width,height} = bitmap;
        if (!width || !height || width*height>32000000) throw Error('图片尺寸过大');
        const edge = avatar ? 160 : 1280;
        if (blob.type==='image/gif' && blob.size<=limit && Math.max(width,height)<=edge && width*height<=8000000) return blob;
        const canvas = win.document.createElement('canvas');
        const ratio = Math.min(1,edge/Math.max(width,height));
        canvas.width = Math.max(1,Math.round(width*ratio));
        canvas.height = Math.max(1,Math.round(height*ratio));
        const pen = canvas.getContext('2d');
        pen.drawImage(bitmap,0,0,canvas.width,canvas.height);
        let format = 'image/webp';
        for (const quality of [0.85,0.7,0.55,0.4,0.25,0.1]) {
            const result = await toBlob(canvas,format,quality);
            // 苹果浏览器不会写 WebP，会交回 PNG：小的直接用（保住透明），大的铺白底改存 JPEG。
            if (result && result.size<=limit) return result;
            if (result && format==='image/webp' && result.type!==format) {
                format = 'image/jpeg';
                pen.globalCompositeOperation = 'destination-over';
                pen.fillStyle = 'white';
                pen.fillRect(0,0,canvas.width,canvas.height);
                const jpeg = await toBlob(canvas,format,quality);
                if (jpeg && jpeg.size<=limit) return jpeg;
            }
        }
        throw Error('图片压缩后仍太大');
    } finally { bitmap.close(); }
}

export function plazaImages(ctx,guard,send) {
    const win = ctx.host.window;
    const urls = win?.URL ?? URL;
    const downloads = new Map();
    let generation = 0;
    async function upload(src,avatar,cache) {
        const session = guard();
        const key = JSON.stringify([session.url,session.token,src,avatar]);
        let entry = cache.get(key);
        if (!entry) {
            entry = {request:newId()};
            cache.set(key,entry);
        }
        if (entry.id) return entry.id;
        if (!entry.pending) entry.pending = (async()=>{
            const controller = new AbortController();
            const release = ctx.kernel.requests.track(controller);
            const timer = ctx.kernel.timers.setTimeout(()=>controller.abort(),25000);
            try {
                entry.blob ??= await (ctx.compressImage ?? ((src,avatar,signal)=>compress(win,src,avatar,signal)))(src,avatar,controller.signal);
                controller.signal.throwIfAborted();
                if (guard().token!==session.token) throw Error('广场账号已变更');
                if (!types.includes(entry.blob?.type) || entry.blob.size>limit) throw Error('图片格式或大小不合适');
                const {id} = await send('/images',undefined,{blob:entry.blob,request:entry.request});
                if (!/^[a-f0-9]{32}$/.test(id ?? '')) throw Error('广场没有返回有效的图片编号');
                return entry.id = id;
            } catch (error) {
                if (error instanceof TypeError || controller.signal.aborted) throw Error('无法读取这张图片，请重试');
                throw error;
            } finally { release(); ctx.kernel.timers.clearTimeout(timer); }
        })().finally(()=>{entry.pending=null;});
        return entry.pending;
    }
    function releaseImages() {
        generation++;
        for (const entry of downloads.values()) if (entry.url) urls.revokeObjectURL(entry.url);
        downloads.clear();
    }
    async function image(id) {
        const session = guard();
        if (!/^[a-f0-9]{32}$/.test(id)) throw Error('图片编号有误');
        const key = JSON.stringify([session.url,session.token,id]);
        if (!downloads.has(key)) {
            const epoch = generation, entry = {};
            entry.promise = send('/images/'+id,undefined,{download:true}).then(blob=>{
                if (!types.includes(blob.type) || blob.size>limit) throw Error('广场返回的图片格式无效');
                if (epoch!==generation) throw Error('图片已释放');
                return entry.url = urls.createObjectURL(blob);
            }).catch(error=>{
                if (downloads.get(key)===entry) downloads.delete(key);
                throw error;
            });
            downloads.set(key,entry);
        }
        return downloads.get(key).promise;
    }
    return {image,releaseImages,upload};
}
