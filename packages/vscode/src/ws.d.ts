/** The parts of the `ws` package the extension uses (bundled; no @types needed). */
declare module 'ws' {
  import { EventEmitter } from 'node:events';
  export default class WebSocket extends EventEmitter {
    constructor(url: string);
    terminate(): void;
    close(): void;
  }
}
