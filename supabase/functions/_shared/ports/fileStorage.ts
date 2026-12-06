export type FileStorageOperation = "directory" | "upload" | "delete" | "read";

/**
 * The file store refused or could not be reached. Carries only the operation
 * and the remote HTTP status so diagnostics never echo paths, URLs, or
 * credentials.
 */
export class FileStorageUnavailableError extends Error {
  constructor(
    readonly operation: FileStorageOperation,
    readonly status?: number,
  ) {
    super(`File storage ${operation} unavailable`);
    this.name = "FileStorageUnavailableError";
  }
}

export interface FileStorage {
  upload(path: string, bytes: Uint8Array, contentType: string): Promise<void>;
  // Atomically creates a file without replacing one; false means it exists.
  uploadIfAbsent?(
    path: string,
    bytes: Uint8Array,
    contentType: string,
  ): Promise<boolean>;
  delete(path: string): Promise<void>;
}

// Reads are a separate capability: only the certificate flow needs them, and
// the callers that only write photos never gain a method they must not use.
export interface FileReader {
  // Rejects with FileStorageUnavailableError when the file cannot be read.
  read(path: string): Promise<Uint8Array>;
  // Whether a file exists at the path. Rejects with FileStorageUnavailableError
  // when that cannot be told (a missing file is `false`, not an error).
  exists(path: string): Promise<boolean>;
}
