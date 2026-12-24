/** Questions asked in an interactive terminal; hidden answers are never echoed. */
import { createInterface } from "node:readline/promises";
import { Writable } from "node:stream";

export interface Prompt {
  ask(question: string): Promise<string>;
  askHidden(question: string): Promise<string>;
}

export function openTerminal(): Prompt & { close(): void } {
  if (!process.stdin.isTTY) throw new Error("Run this in an interactive terminal.");
  let hidden = false;
  const output = new Writable({
    write(chunk, _encoding, done) {
      if (!hidden) process.stdout.write(chunk);
      done();
    },
  });
  const terminal = createInterface({ input: process.stdin, output, terminal: true });
  return {
    ask: async (question) => (await terminal.question(question)).trim(),
    askHidden: async (question) => {
      process.stdout.write(question);
      hidden = true;
      const answer = await terminal.question("");
      hidden = false;
      process.stdout.write("\n");
      return answer;
    },
    close: () => terminal.close(),
  };
}
