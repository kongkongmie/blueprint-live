import { isDrawPath } from '../../media/draw-path.js';
const flatImage = /^\/user\/files\/bp-live-(?:avatar|img|bg)-[\w.-]+\.(?:png|jpg|webp|gif)$/i;
export const portableImage = src => typeof src === 'string' && (flatImage.test(src) || isDrawPath(src));

export async function embedBackupImages(data, read, measure) {
    if (!read) return;
    const found = new Map();
    const scan = value => {
        if (!value || typeof value !== 'object') return;
        for (const [key, child] of Object.entries(value)) {
            if (typeof child === 'string' && portableImage(child)) {
                if (!found.has(child)) found.set(child, []);
                found.get(child).push([value, key]);
            } else scan(child);
        }
    };
    scan(data);
    let lost = 0;
    for (const [path, links] of found) {
        const image = measure ? await measure.image(path, links.length) : await read(path).catch(() => '');
        if (!image && !measure) lost++;
        for (const [owner, key] of links) owner[key] = image;
    }
    return lost;
}
