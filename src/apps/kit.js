// 给版式包用的小工具：都是纯函数和常量。版式包只准引用 src/apps 和 src/ui（scripts/verify-static.cjs 会查），
// 要用内核里的东西就在这里加一行；哪天内核挪了位置，只改这里。
export { STYLES, diceUrl, guessSex } from '../media/npc.js';
export { chatImageSrc, safeHttpUrl, safeImageSrc } from '../media/sanitize.js';
export { backgroundFor, parseGallery } from '../media/backgrounds.js';
export { describeMessagePlain, paymentStatus } from '../memory/message-format.js';
export { novelParas } from '../memory/novel-format.js';
export { defaultBookNames, loreRole } from '../memory/clean-selection.js';
export { CLEAN_SECTIONS } from '../memory/card-cleaner.js';
export { SCENES, describeBlock } from '../memory/prompt-layout.js';
export { messageTokens } from '../memory/request.js';
export { memoryFor } from '../memory/memory-map.js';
export { TIERS } from '../core/feat-list.js';
export { makeId } from '../storage/basics.js';
export { clockOf, readStoryTime } from '../realtime/story-time.js';
export { weatherSourceLabel } from '../realtime/story-weather.js';
export { BACKUP_WARNING } from '../core/image-cleanup/backup-size.js';
export { NO_FRAME, OWN, PLAIN_LOOKS, bubbleOn, cleanDress, lookFor, pickBubble, pickFrame } from '../ui/looks/choice.js';
export { cleanBubbleCss, cleanOwn, readShare, writeShare } from '../ui/looks/own-css.js';
export { BUBBLE_MARKS, BUBBLE_STYLE_LIMIT, cleanBubbleRecipe, cleanBubbleDesign, cleanBubbleStyles, cleanBubbleSticker, isBubbleStyle, readDesignShare, writeDesignShare } from '../ui/looks/bubble-recipe.js';
export { nameBook, nameMatches, realNameLine, shownInitial, shownMessage, shownName } from '../core/names.js';
export { isPlotBlock, resolveNovelBlocks } from '../memory/novel-blocks.js';
export { relationGraph } from '../core/dossier/relation-graph.js';
