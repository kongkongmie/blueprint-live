export const LINE_TEST_LIMIT = 16;
export const CHAT_VISION_TEST_LIMIT = 512;
export const AUTO_VISION_TEST_LIMIT = 2048;
export const VISION_TEST_LIMIT = 896;

/** Claude 源必须带上限；Gemini 2.5 用它折算酒馆的思考强度。 */
export function replyLimit(source, model) {
    const name = String(model ?? '');
    if (['makersuite', 'vertexai'].includes(source) && /gemini-2\.5-(?!.*image)/i.test(name)) return 65_535;
    if (source !== 'claude') return undefined;
    if (/claude-3-(?:opus|sonnet|haiku)/i.test(name)) return 4_096;
    if (/claude-3-5/i.test(name)) return 8_192;
    if (/opus-4(?:-[01])?(?:-\d{8}|$)/i.test(name)) return 32_000;
    if (/claude-3-7|sonnet-4(?:-0)?(?:-\d{8}|$)|-4-5/i.test(name)) return 64_000;
    return 128_000;
}
