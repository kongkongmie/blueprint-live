// 只采集诊断所需的停止原因和字数，适配器没拿到的字段保持空缺。
export function readReplyMetadata(result) {
    const choice = result?.choices?.[0];
    const finish = result?.finishReason ?? result?.finish_reason ?? choice?.finish_reason;
    const reasoning = result?.reasoning ?? result?.reasoning_content ?? choice?.message?.reasoning_content;
    const count = result?.reasoningChars;
    return {
        finishReason: typeof finish === 'string' && /^[a-z0-9_-]{1,48}$/i.test(finish) ? finish : undefined,
        reasoningChars: Number.isSafeInteger(count) && count >= 0 ? count
            : typeof reasoning === 'string' ? reasoning.length : undefined,
    };
}
