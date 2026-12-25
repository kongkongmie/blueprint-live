export const portableImage = /^\/user\/files\/bp-live-(?:avatar|img|bg)-[\w.-]+\.(?:png|jpg|webp|gif)$/i;

export async function embedBackupImages(data, read, measure) {
    if (!read) return;
    const found = new Map();
    const scan = value => {
        if (!value || typeof value !== 'object') return;
        for (const [key, child] of Object.entries(value)) {
            if (typeof child === 'string' && portableImage.test(child)) {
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
