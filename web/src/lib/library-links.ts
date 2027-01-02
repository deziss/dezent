/** An address of the library that an agent wrote out reads as a short link. */
export const withLinks = (text: string) =>
  text.replace(/(?<!\]\(|[\w/.`])\/library\/media\/[\da-f]{8}-[\da-f-]{27}(?:\?at=(\d+))?/g, (address, at?: string) =>
    `[library${at ? `, ${Math.floor(+at / 60)}:${String(+at % 60).padStart(2, '0')}` : ''}](${address})`);
