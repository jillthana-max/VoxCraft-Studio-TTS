/** Pure credit display helpers (no Firebase import, so they load in node tests). */
export function formatCredits(n: number): string {
  return `${Math.round(n).toLocaleString('en-US')} เครดิต`;
}

/** First sentence for the cheap "ทดลองฟังประโยคแรก" button (≤ 200 chars). */
export function firstSentence(text: string): string {
  const t = (text ?? '').trim();
  const m = t.match(/^[\s\S]*?(?:[.!?。]|(?=\n)|(?<=[฀-๿])(?= ))/);
  const cut = (m ? m[0] : t).trim();
  return cut.slice(0, 200);
}
