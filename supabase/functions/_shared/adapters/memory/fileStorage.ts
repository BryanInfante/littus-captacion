import type { FileReader, FileStorage } from "../../ports/fileStorage.ts";

export class MemoryFileStorage implements FileStorage, FileReader {
  readonly files = new Map<
    string,
    { readonly bytes: Uint8Array; readonly contentType: string }
  >();
  failUpload = false;
  failDelete = false;
  failRead = false;
  failExists = false;

  upload(
    path: string,
    bytes: Uint8Array,
    contentType: string,
  ): Promise<void> {
    if (this.failUpload) {
      return Promise.reject(new Error("Storage unavailable"));
    }
    this.files.set(path, { bytes: bytes.slice(), contentType });
    return Promise.resolve();
  }

  uploadIfAbsent(
    path: string,
    bytes: Uint8Array,
    contentType: string,
  ): Promise<boolean> {
    if (this.failUpload) {
      return Promise.reject(new Error("Storage unavailable"));
    }
    if (this.files.has(path)) return Promise.resolve(false);
    this.files.set(path, { bytes: bytes.slice(), contentType });
    return Promise.resolve(true);
  }

  read(path: string): Promise<Uint8Array> {
    const file = this.files.get(path);
    if (this.failRead || file === undefined) {
      return Promise.reject(new Error("Storage unavailable"));
    }
    return Promise.resolve(file.bytes.slice());
  }

  exists(path: string): Promise<boolean> {
    if (this.failExists) {
      return Promise.reject(new Error("Storage unavailable"));
    }
    return Promise.resolve(this.files.has(path));
  }

  delete(path: string): Promise<void> {
    if (this.failDelete) {
      return Promise.reject(new Error("Storage unavailable"));
    }
    this.files.delete(path);
    return Promise.resolve();
  }
}
