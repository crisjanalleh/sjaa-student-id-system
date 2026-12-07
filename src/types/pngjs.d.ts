declare module 'pngjs' {
  export class PNG {
    static sync: {
      read(buffer: Buffer, options?: any): PNG;
      write(png: PNG, options?: any): Buffer;
    };
    width: number;
    height: number;
    data: Buffer;
    channels: number;
    colorType: number;
    constructor(options?: { width?: number; height?: number; data?: Buffer });
    parse(data: Buffer, callback?: (error: Error | null, png: PNG) => void): this;
    pack(): this;
  }
}