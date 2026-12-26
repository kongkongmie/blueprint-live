// 导入自己的字体：文件存进酒馆的用户文件夹，电脑和手机都读得到。字体有版权，不进仓库，也不随整机导出。
import { makeId } from '../storage/basics.js';

const MAX_MB = 50;
const HEADS = [[0, 1, 0, 0], [0x4f, 0x54, 0x54, 0x4f], [0x74, 0x72, 0x75, 0x65], [0x77, 0x4f, 0x46, 0x32], [0x77, 0x4f, 0x46, 0x46]];

export function createFontApi({ kernel, host }) {
    if (!host.saveFontFile) return {};
    return {
        /** 返回 { path, name }，由界面存进外观偏好。 */
        async importFont(file, old = null) {
            kernel.guard();
            const ext = /\.(ttf|otf|woff2?)$/i.exec(file?.name ?? '')?.[1].toLowerCase();
            if (!ext) throw Error('请选 ttf、otf 或 woff2 字体文件。压缩包要先解开');
            if (file.size > MAX_MB * 1024 * 1024) throw Error(`字体文件超过 ${MAX_MB} MB，换个小一点的`);
            const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
            if (!HEADS.some(h => h.every((b, i) => b === head[i]))) throw Error('这个文件不是能用的字体');
            const path = await host.saveFontFile(`bp-live-${makeId('font')}.${ext}`, file);
            if (old?.path && old.path !== path) await host.removeFontFile(old.path).catch(() => {});
            return { path, name: file.name.replace(/\.[^.]+$/, '').slice(0, 60) };
        },
    };
}
