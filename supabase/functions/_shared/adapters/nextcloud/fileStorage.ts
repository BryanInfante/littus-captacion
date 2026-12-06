import {
  type FileReader,
  type FileStorage,
  type FileStorageOperation,
  FileStorageUnavailableError,
} from "../../ports/fileStorage.ts";

export type WebDavConfig = {
  readonly webdavUrl: string;
  readonly username: string;
  readonly appPassword: string;
  readonly rootDirectory: string;
};

const SAFE_SEGMENT = /^[A-Za-z0-9_-]+( [A-Za-z0-9_-]+)*$/;
const LEGACY_PHOTO_FILENAME =
  /^[0-9A-Z-]+_[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.(jpg|png)$/;
const PHOTO_FILENAME = /^foto\.(jpg|png)$/;
// Participant folder: `<SURNAMES NAMES> - <DOCUMENT>` or just `<DOCUMENT>`.
const PARTICIPANT_FOLDER = /^([A-Z0-9]+( [A-Z0-9]+)* - )?[0-9A-Z-]+$/;
// Issued certificates are `certificados/<event>/<year>/<CODE>.pdf`; event
// templates are `plantillas/<event>.pdf`. Only the filename may carry a dot.
const CERTIFICATE_FILENAME = /^[A-Z]{2,8}-[A-Z0-9]{2,6}-[0-9A-F]{8}\.pdf$/;
const CERTIFICATE_YEAR = /^\d{4}$/;
const TEMPLATE_FILENAME = /^[A-Za-z0-9_-]+\.pdf$/;
const DAV_RESPONSE_LIMIT = 64 * 1024;

const segments = (path: string, allowSignatureRead = false): string[] => {
  const values = path.split("/");
  const last = values.length - 1;
  // The participant layout is exactly inscripciones/<event>/<folder>/foto.<ext>.
  const participantPhoto = values.length === 4 &&
    values[0] === "inscripciones" && PHOTO_FILENAME.test(values[3]) &&
    PARTICIPANT_FOLDER.test(values[2]);
  const certificatePdf = values.length === 4 && values[0] === "certificados" &&
    CERTIFICATE_YEAR.test(values[2]) && CERTIFICATE_FILENAME.test(values[3]);
  const templatePdf = values.length === 2 && values[0] === "plantillas" &&
    TEMPLATE_FILENAME.test(values[1]);
  const signaturePng = allowSignatureRead && values.length === 2 &&
    values[0] === "firmas" && /^[A-Za-z0-9_-]+\.png$/.test(values[1]);
  if (
    values.some((segment, index) => {
      if (
        index === last &&
        (participantPhoto || certificatePdf || templatePdf || signaturePng)
      ) {
        return false;
      }
      if (index === last && LEGACY_PHOTO_FILENAME.test(segment)) return false;
      return !SAFE_SEGMENT.test(segment);
    })
  ) {
    throw new Error("Unsafe WebDAV path");
  }
  return values;
};

// Network failures carry no status, and the caught error text is dropped
// because it may echo the request URL or credentials.
const send = async (
  operation: FileStorageOperation,
  fetcher: typeof fetch,
  input: string,
  init: RequestInit,
): Promise<Response> => {
  try {
    return await fetcher(input, { ...init, redirect: "manual" });
  } catch {
    throw new FileStorageUnavailableError(operation);
  }
};

type DavResource = {
  readonly href: string;
  readonly collection: boolean;
  readonly contentType?: string;
  readonly contentLength?: number;
};

const escapeRegExp = (value: string): string =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const xmlText = (value: string): string | undefined => {
  if (/<|&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i.test(value)) {
    return undefined;
  }
  return value.replace(
    /&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos);/gi,
    (entity, name: string) => {
      if (name === "amp") return "&";
      if (name === "lt") return "<";
      if (name === "gt") return ">";
      if (name === "quot") return '"';
      if (name === "apos") return "'";
      const code = name.startsWith("#x")
        ? Number.parseInt(name.slice(2), 16)
        : Number.parseInt(name.slice(1), 10);
      return Number.isSafeInteger(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : entity;
    },
  );
};

// Accept only the DAV multistatus subset needed for one resource. Namespace
// declarations belong on the root; descendant rebinding and XML wrappers fail
// closed rather than being interpreted as DAV.
const parseDavResource = (body: string): DavResource | undefined => {
  if (body.length > DAV_RESPONSE_LIMIT || /<!DOCTYPE|<!ENTITY/i.test(body)) {
    return undefined;
  }
  let document = body.trim().replace(/^\uFEFF/, "");
  document = document.replace(/^<\?xml\b[^?]*\?>\s*/i, "");
  const root = document.match(/^<([A-Za-z_][\w.-]*:)?multistatus\b([^>]*)>/i);
  if (!root) return undefined;
  const prefix = root[1] ?? "";
  const namespace = prefix
    ? new RegExp(
      `\\bxmlns:${escapeRegExp(prefix.slice(0, -1))}\\s*=\\s*(["'])DAV:\\1`,
      "i",
    )
    : /\bxmlns\s*=\s*(["'])DAV:\1/i;
  if (!namespace.test(root[2])) return undefined;
  const rootClose = new RegExp(
    `</${escapeRegExp(prefix)}multistatus\\s*>$`,
    "i",
  );
  const closing = document.match(rootClose);
  if (!closing || closing.index === undefined) return undefined;
  const rootContent = document.slice(root[0].length, closing.index);
  const tag = (name: string) => `${escapeRegExp(prefix)}${name}`;
  const responseMatch = rootContent.match(
    new RegExp(
      `^\\s*<${tag("response")}\\b[^>]*>([\\s\\S]*?)<\\/${
        tag("response")
      }\\s*>\\s*$`,
      "i",
    ),
  );
  if (!responseMatch) return undefined;
  const responseBody = responseMatch[1];
  if (
    /<[A-Za-z_][\w.-]*(?::[\w.-]+)?\b[^>]*\sxmlns(?::[\w.-]+)?\s*=/i.test(
      rootContent,
    )
  ) return undefined;
  const hrefMatch = responseBody.match(
    new RegExp(`<${tag("href")}\\b[^>]*>([\\s\\S]*?)<\\/${tag("href")}>`, "i"),
  );
  const href = hrefMatch && xmlText(hrefMatch[1].trim());
  const propstatMatch = responseBody.match(
    new RegExp(
      `<${tag("propstat")}\\b[^>]*>([\\s\\S]*?)<\\/${tag("propstat")}>`,
      "i",
    ),
  );
  if (!href || !propstatMatch) return undefined;
  const propstat = propstatMatch[1];
  const statusMatch = propstat.match(
    new RegExp(
      `<${
        tag("status")
      }\\b[^>]*>\\s*HTTP/1\\.[01] 2\\d\\d(?:\\s[^<]*)?\\s*<\\/${
        tag("status")
      }>`,
      "i",
    ),
  );
  if (!statusMatch) return undefined;
  const propMatch = propstat.match(
    new RegExp(`<${tag("prop")}\\b[^>]*>([\\s\\S]*?)<\\/${tag("prop")}>`, "i"),
  );
  if (!propMatch) return undefined;
  const properties = propMatch[1];
  const collection = new RegExp(
    `<${tag("resourcetype")}\\b[^>]*>[\\s\\S]*?<${
      tag("collection")
    }\\b[^>]*/?>[\\s\\S]*?<\\/${tag("resourcetype")}>`,
    "i",
  ).test(properties);
  const value = (name: string): string | undefined => {
    const match = properties.match(
      new RegExp(`<${tag(name)}\\b[^>]*>([\\s\\S]*?)<\\/${tag(name)}>`, "i"),
    );
    return match ? xmlText(match[1].trim()) : undefined;
  };
  const rawLength = value("getcontentlength");
  const contentLength = rawLength && /^\d+$/.test(rawLength)
    ? Number(rawLength)
    : undefined;
  return {
    href,
    collection,
    contentType: value("getcontenttype"),
    contentLength: Number.isSafeInteger(contentLength)
      ? contentLength
      : undefined,
  };
};

async function propfind(
  operation: FileStorageOperation,
  fetcher: typeof fetch,
  href: string,
  authorization: string,
): Promise<DavResource>;
// With `missingIsNull`, a 404 means the resource is absent instead of failing.
async function propfind(
  operation: FileStorageOperation,
  fetcher: typeof fetch,
  href: string,
  authorization: string,
  missingIsNull: true,
): Promise<DavResource | null>;
async function propfind(
  operation: FileStorageOperation,
  fetcher: typeof fetch,
  href: string,
  authorization: string,
  missingIsNull = false,
): Promise<DavResource | null> {
  const response = await send(operation, fetcher, href, {
    method: "PROPFIND",
    headers: { Authorization: authorization, Depth: "0" },
  });
  if (missingIsNull && response.status === 404) return null;
  if (response.status !== 207) {
    throw new FileStorageUnavailableError(operation, response.status);
  }
  let body: string;
  try {
    body = await response.text();
  } catch {
    throw new FileStorageUnavailableError(operation, response.status);
  }
  const resource = parseDavResource(body);
  if (!resource) {
    throw new FileStorageUnavailableError(operation, response.status);
  }
  const requested = new URL(href);
  let returned: URL;
  try {
    returned = new URL(resource.href, requested);
  } catch {
    throw new FileStorageUnavailableError(operation, response.status);
  }
  if (
    returned.origin !== requested.origin ||
    (returned.pathname !== requested.pathname &&
      !(resource.collection && !requested.pathname.endsWith("/") &&
        returned.pathname === `${requested.pathname}/`)) ||
    returned.search !== "" || returned.hash !== ""
  ) {
    throw new FileStorageUnavailableError(operation, response.status);
  }
  return resource;
}

export const createNextcloudFileStorage = (
  config: WebDavConfig,
  fetcher: typeof fetch = fetch,
): FileStorage & FileReader => {
  const authorization = `Basic ${
    btoa(`${config.username}:${config.appPassword}`)
  }`;
  const basePath = segments(config.rootDirectory);
  const url = (path: string, allowSignatureRead = false): string =>
    `${config.webdavUrl.replace(/\/$/, "")}/${
      [...basePath, ...segments(path, allowSignatureRead)].map(
        encodeURIComponent,
      ).join("/")
    }`;
  const ensureDirectory = async (path: string): Promise<void> => {
    const all = [...basePath, ...segments(path)];
    for (let index = 1; index <= all.length; index++) {
      const target = `${config.webdavUrl.replace(/\/$/, "")}/${
        all.slice(0, index).map(encodeURIComponent).join("/")
      }`;
      const response = await send(
        "directory",
        fetcher,
        target,
        {
          method: "MKCOL",
          headers: { Authorization: authorization },
        },
      );
      if (response.status === 405) {
        const resource = await propfind(
          "directory",
          fetcher,
          target,
          authorization,
        );
        if (!resource.collection) {
          throw new FileStorageUnavailableError("directory", response.status);
        }
      } else if (response.status !== 201) {
        throw new FileStorageUnavailableError("directory", response.status);
      }
    }
  };
  return {
    upload: async (path, bytes, contentType) => {
      const parts = segments(path);
      await ensureDirectory(parts.slice(0, -1).join("/"));
      const response = await send("upload", fetcher, url(path), {
        method: "PUT",
        headers: { Authorization: authorization, "Content-Type": contentType },
        body: new Blob([new Uint8Array(bytes).buffer as ArrayBuffer], {
          type: contentType,
        }),
      });
      if (response.status !== 201 && response.status !== 204) {
        throw new FileStorageUnavailableError("upload", response.status);
      }
      const resource = await propfind(
        "upload",
        fetcher,
        url(path),
        authorization,
      );
      const expectedType = contentType.toLowerCase();
      if (
        resource.collection ||
        resource.contentType?.toLowerCase() !== expectedType ||
        resource.contentLength !== bytes.byteLength
      ) {
        throw new FileStorageUnavailableError("upload", 207);
      }
    },
    uploadIfAbsent: async (path, bytes, contentType) => {
      const parts = segments(path);
      await ensureDirectory(parts.slice(0, -1).join("/"));
      const response = await send("upload", fetcher, url(path), {
        method: "PUT",
        headers: {
          Authorization: authorization,
          "Content-Type": contentType,
          "If-None-Match": "*",
        },
        body: new Blob([new Uint8Array(bytes).buffer as ArrayBuffer], {
          type: contentType,
        }),
      });
      if (response.status === 412) return false;
      if (response.status !== 201 && response.status !== 204) {
        throw new FileStorageUnavailableError("upload", response.status);
      }
      const resource = await propfind(
        "upload",
        fetcher,
        url(path),
        authorization,
      );
      if (
        resource.collection ||
        resource.contentType?.toLowerCase() !== contentType.toLowerCase() ||
        resource.contentLength !== bytes.byteLength
      ) {
        throw new FileStorageUnavailableError("upload", 207);
      }
      return true;
    },
    read: async (path) => {
      const response = await send("read", fetcher, url(path, true), {
        method: "GET",
        headers: { Authorization: authorization },
      });
      if (response.status !== 200) {
        throw new FileStorageUnavailableError("read", response.status);
      }
      try {
        return new Uint8Array(await response.arrayBuffer());
      } catch {
        throw new FileStorageUnavailableError("read", response.status);
      }
    },
    exists: async (path) => {
      const resource = await propfind(
        "read",
        fetcher,
        url(path),
        authorization,
        true,
      );
      if (resource === null) return false;
      // A folder at the path is not the file the caller is asking about.
      if (resource.collection) {
        throw new FileStorageUnavailableError("read", 207);
      }
      return true;
    },
    delete: async (path) => {
      const response = await send("delete", fetcher, url(path), {
        method: "DELETE",
        headers: { Authorization: authorization },
      });
      if (!response.ok && response.status !== 404) {
        throw new FileStorageUnavailableError("delete", response.status);
      }
    },
  };
};
