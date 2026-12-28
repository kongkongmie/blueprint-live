// Live 生成图单独存放；旧 user/files 图继续使用原地址。
export const DRAW_FOLDER = 'BlueprintLive';
export const DRAW_PATH = '/user/images/' + DRAW_FOLDER + '/';
export const DRAW_NAME = /^bp-live-img-life-draw-\d+-[a-z0-9]{1,8}\.(?:png|jpg|webp|gif)$/;
export const isDrawPath = src => src.startsWith(DRAW_PATH) && DRAW_NAME.test(src.slice(DRAW_PATH.length));
export const drawFileKey = src => isDrawPath(src) ? DRAW_FOLDER + '/' + src.slice(DRAW_PATH.length) : src.split('/').at(-1);
export const isDrawFileKey = name => name.startsWith(DRAW_FOLDER + '/') && DRAW_NAME.test(name.slice(DRAW_FOLDER.length + 1));
