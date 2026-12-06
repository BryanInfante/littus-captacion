import { assertEquals, assertRejects } from "../dev_deps.ts";
import { FileStorageUnavailableError } from "../../_shared/ports/fileStorage.ts";
import { createNextcloudFileStorage } from "../../_shared/adapters/nextcloud/fileStorage.ts";

const config = {
  webdavUrl: "https://cloud.example.invalid/remote.php/dav/files/user",
  username: "fixture-user",
  appPassword: "fixture-password",
  rootDirectory: "Littus Root",
};

const davResource = (href: string, properties: string) =>
  new Response(
    `<?xml version="1.0"?><d:multistatus xmlns:d="DAV:" xmlns:oc="http://owncloud.org/ns" xmlns:s="http://sabredav.org/ns"><d:response><d:href>${href}</d:href><d:propstat><d:prop>${properties}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response></d:multistatus>`,
    {
      status: 207,
      headers: { "Content-Type": "application/xml; charset=utf-8" },
    },
  );
const fileEvidence = (href: string, type = "image/jpeg", length = 1) =>
  davResource(
    href,
    `<d:resourcetype/><d:getcontenttype>${type}</d:getcontenttype><d:getcontentlength>${length}</d:getcontentlength>`,
  );
const collectionEvidence = (href: string) =>
  davResource(href, "<d:resourcetype><d:collection/></d:resourcetype>");

Deno.test("Nextcloud storage creates directories accepting 201 and 405, then uploads and deletes with Basic auth", async () => {
  const calls: { url: string; method: string; authorization: string | null }[] =
    [];
  const storage = createNextcloudFileStorage(config, (input, init) => {
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      authorization: new Headers(init?.headers).get("authorization"),
    });
    if (init?.method === "MKCOL") {
      return Promise.resolve(
        new Response(null, { status: calls.length === 2 ? 405 : 201 }),
      );
    }
    if (init?.method === "PROPFIND") {
      const href = new URL(String(input)).pathname;
      return Promise.resolve(
        href.endsWith("foto.jpg")
          ? fileEvidence(href, "image/jpeg", 3)
          : collectionEvidence(href),
      );
    }
    return Promise.resolve(new Response(null, { status: 204 }));
  });
  const path =
    "inscripciones/ultrasonido-nivel-ii/MUNOZ PENA JOSE LUIS - 0912345678/foto.jpg";
  await storage.upload(path, new Uint8Array([0xff, 0xd8, 0xff]), "image/jpeg");
  await storage.delete(path);
  assertEquals(calls[0].method, "MKCOL");
  assertEquals(calls[1].method, "MKCOL");
  assertEquals(calls.some((call) => call.method === "PUT"), true);
  assertEquals(calls.at(-1)?.method, "DELETE");
  assertEquals(
    calls.every((call) =>
      call.authorization === `Basic ${btoa("fixture-user:fixture-password")}`
    ),
    true,
  );
  assertEquals(calls.some((call) => call.url.includes("0912345678")), true);
});

Deno.test("Nextcloud storage rejects unsafe relative paths and unexpected WebDAV statuses", async () => {
  const storage = createNextcloudFileStorage(
    config,
    () => Promise.resolve(new Response(null, { status: 500 })),
  );
  await assertRejects(
    () =>
      storage.upload("../outside/photo.jpg", new Uint8Array([1]), "image/jpeg"),
    Error,
    "Unsafe WebDAV path",
  );
  await assertRejects(
    () =>
      storage.upload(
        "inscripciones/event/PEREZ ANA - AB123456/foto.jpg",
        new Uint8Array([1]),
        "image/jpeg",
      ),
    Error,
    "File storage directory unavailable",
  );
});

Deno.test("Nextcloud storage keeps accepting the legacy photo layout", async () => {
  const urls: string[] = [];
  const storage = createNextcloudFileStorage(config, (input, init) => {
    urls.push(String(input));
    if (init?.method === "PROPFIND") {
      return Promise.resolve(fileEvidence(new URL(String(input)).pathname));
    }
    return Promise.resolve(new Response(null, { status: 201 }));
  });
  await storage.upload(
    "inscripciones/event/fotos/AB123456_11111111-1111-4111-8111-111111111111.jpg",
    new Uint8Array([1]),
    "image/jpeg",
  );
  assertEquals(
    urls.at(-1)?.endsWith("/AB123456_11111111-1111-4111-8111-111111111111.jpg"),
    true,
  );
});

Deno.test("Nextcloud storage encodes the participant folder and rejects unsafe folders or filenames", async () => {
  const urls: string[] = [];
  const storage = createNextcloudFileStorage(config, (input, init) => {
    urls.push(String(input));
    if (init?.method === "PROPFIND") {
      return Promise.resolve(
        fileEvidence(new URL(String(input)).pathname, "image/png"),
      );
    }
    return Promise.resolve(new Response(null, { status: 201 }));
  });
  await storage.upload(
    "inscripciones/event/MUNOZ PENA - AB123456/foto.png",
    new Uint8Array([1]),
    "image/png",
  );
  assertEquals(
    urls.at(-1)?.endsWith(
      "/inscripciones/event/MUNOZ%20PENA%20-%20AB123456/foto.png",
    ),
    true,
  );
  const calls = urls.length;
  for (
    const path of [
      "inscripciones/event/MUNOZ PENA - AB123456/foto.gif",
      "inscripciones/event/MUNOZ PENA - AB123456/foto.jpg.png",
      "inscripciones/event/MUNOZ PENA - AB123456/otra.jpg",
      "inscripciones/event/MUNOZ PENA - AB123456/../foto.jpg",
      "inscripciones/event/MUNOZ  PENA - AB123456/foto.jpg",
      "inscripciones/event/MUNOZ PENA - AB123456 /foto.jpg",
      "inscripciones/event/muñoz pena - AB123456/foto.jpg",
      "inscripciones/event/MUNOZ.PENA - AB123456/foto.jpg",
      "inscripciones/event/MUNOZ/PENA - AB123456/foto.jpg",
      "inscripciones/event/MUNOZ_PENA - AB123456/foto.jpg",
      "inscripciones/event/MUNOZ PENA - AB123456/",
      "inscripciones/event//foto.jpg",
    ]
  ) {
    await assertRejects(
      () => storage.upload(path, new Uint8Array([1]), "image/jpeg"),
      Error,
      "Unsafe WebDAV path",
    );
  }
  assertEquals(urls.length, calls);
});

const photoPath = "inscripciones/event/PEREZ ANA - AB123456/foto.jpg";
const failure = async (
  fn: () => Promise<void>,
): Promise<FileStorageUnavailableError> => {
  try {
    await fn();
  } catch (error) {
    if (error instanceof FileStorageUnavailableError) return error;
    throw error;
  }
  throw new Error("expected FileStorageUnavailableError");
};
const upload = (fetcher: typeof fetch) =>
  createNextcloudFileStorage(config, fetcher).upload(
    photoPath,
    new Uint8Array([1]),
    "image/jpeg",
  );

Deno.test("Nextcloud storage rejects a 200 HTML response instead of accepting a PUT", async () => {
  const error = await failure(() =>
    upload((_input, init) =>
      Promise.resolve(
        new Response("<html>login</html>", {
          status: init?.method === "PUT" ? 200 : 201,
          headers: { "Content-Type": "text/html" },
        }),
      )
    )
  );
  assertEquals([error.operation, error.status], ["upload", 200]);
});

Deno.test("Nextcloud storage disables redirects and rejects a redirected MKCOL", async () => {
  const requests: RequestInit[] = [];
  const error = await failure(() =>
    upload((_input, init) => {
      requests.push(init ?? {});
      return Promise.resolve(
        new Response(null, { status: init?.method === "MKCOL" ? 302 : 201 }),
      );
    })
  );
  assertEquals([error.operation, error.status], ["directory", 302]);
  assertEquals(
    requests.every((request) => request.redirect === "manual"),
    true,
  );
});

Deno.test("Nextcloud storage rejects MKCOL 405 without verified collection evidence", async () => {
  const methods: string[] = [];
  const error = await failure(() =>
    upload((_input, init) => {
      methods.push(init?.method ?? "GET");
      if (init?.method === "PROPFIND") {
        return Promise.resolve(
          new Response("<html>not DAV</html>", { status: 207 }),
        );
      }
      return Promise.resolve(
        new Response(null, { status: init?.method === "MKCOL" ? 405 : 201 }),
      );
    })
  );
  assertEquals([error.operation, error.status], ["directory", 207]);
  assertEquals(methods.includes("PUT"), false);
});

Deno.test("Nextcloud storage rejects an uploaded file missing from DAV verification", async () => {
  const methods: string[] = [];
  const error = await failure(() =>
    upload((_input, init) => {
      methods.push(init?.method ?? "GET");
      if (init?.method === "MKCOL") {
        return Promise.resolve(new Response(null, { status: 201 }));
      }
      if (init?.method === "PUT") {
        return Promise.resolve(new Response(null, { status: 204 }));
      }
      return Promise.resolve(new Response(null, { status: 404 }));
    })
  );
  assertEquals([error.operation, error.status], ["upload", 404]);
  assertEquals(methods.at(-1), "PROPFIND");
});

Deno.test("Nextcloud storage verifies each named directory and the exact uploaded file", async () => {
  const calls: { url: string; method: string; headers: Headers }[] = [];
  const uploaded = new Set<string>();
  const expectedSuffix =
    "/Littus%20Root/inscripciones/event/PEREZ%20ANA%20-%20AB123456/foto.jpg";
  const storage = createNextcloudFileStorage(config, (input, init) => {
    const call = {
      url: String(input),
      method: init?.method ?? "GET",
      headers: new Headers(init?.headers),
    };
    calls.push(call);
    if (call.method === "MKCOL") {
      return Promise.resolve(new Response(null, { status: 405 }));
    }
    if (call.method === "PROPFIND" && call.headers.get("depth") === "0") {
      const href = new URL(call.url).pathname;
      if (href.endsWith("foto.jpg")) {
        return Promise.resolve(
          uploaded.has(call.url)
            ? fileEvidence(href)
            : new Response(null, { status: 404 }),
        );
      }
      return Promise.resolve(collectionEvidence(`${href}/`));
    }
    if (call.method === "PUT") {
      uploaded.add(call.url);
      return Promise.resolve(new Response(null, { status: 201 }));
    }
    throw new Error(`Unexpected method ${call.method}`);
  });
  await storage.upload(photoPath, new Uint8Array([1]), "image/jpeg");
  const directoryChecks = calls.filter((call) => call.method === "PROPFIND");
  assertEquals(directoryChecks.length, 5);
  assertEquals(
    directoryChecks.every((call) => call.headers.get("depth") === "0"),
    true,
  );
  assertEquals(
    directoryChecks.some((call) =>
      new URL(call.url).pathname === "/remote.php/dav/files/user/Littus%20Root"
    ),
    true,
  );
  assertEquals(
    directoryChecks.some((call) =>
      new URL(call.url).pathname.endsWith(
        "/PEREZ%20ANA%20-%20AB123456",
      )
    ),
    true,
  );
  assertEquals(calls.some((call) => call.url.endsWith(expectedSuffix)), true);
  assertEquals(calls.at(-1)?.method, "PROPFIND");
  assertEquals(
    calls.every((call) =>
      call.headers.get("authorization") ===
        `Basic ${btoa("fixture-user:fixture-password")}`
    ),
    true,
  );
});

Deno.test("Nextcloud storage rejects wrapped, malformed, or namespace-spoofed DAV XML", async () => {
  const validResponse = `<d:response><d:href>${
    new URL(config.webdavUrl).pathname
  }/Littus%20Root/inscripciones/event/PEREZ%20ANA%20-%20AB123456/foto.jpg</d:href><d:propstat><d:prop><d:resourcetype/><d:getcontenttype>image/jpeg</d:getcontenttype><d:getcontentlength>1</d:getcontentlength></d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
  const cases = [
    `<html><d:multistatus xmlns:d="DAV:">${validResponse}</d:multistatus></html>`,
    `<d:multistatus xmlns:d="DAV:">${validResponse}`,
    `<x:multistatus xmlns:x="urn:not-dav">${
      validResponse.replaceAll("d:", "x:")
    }</x:multistatus>`,
    `<d:multistatus xmlns:d="DAV:"><d:response xmlns:d="urn:not-dav">${
      validResponse.slice("<d:response>".length, -"</d:response>".length)
    }</d:response></d:multistatus>`,
    `<d:multistatus xmlns:d="DAV:"><html><body>${validResponse}</body></html></d:multistatus>`,
  ];
  for (const body of cases) {
    const error = await failure(() =>
      upload((_input, init) =>
        Promise.resolve(
          init?.method === "MKCOL"
            ? new Response(null, { status: 201 })
            : init?.method === "PUT"
            ? new Response(null, { status: 204 })
            : new Response(body, { status: 207 }),
        )
      )
    );
    assertEquals([error.operation, error.status], ["upload", 207]);
  }
});

Deno.test("Nextcloud storage reports the WebDAV status of a failed MKCOL", async () => {
  const error = await failure(() =>
    upload(() => Promise.resolve(new Response(null, { status: 401 })))
  );
  assertEquals([error.operation, error.status], ["directory", 401]);
});

Deno.test("Nextcloud storage reports the WebDAV status of a failed PUT", async () => {
  const error = await failure(() =>
    upload((_input, init) =>
      Promise.resolve(
        new Response(null, { status: init?.method === "PUT" ? 507 : 201 }),
      )
    )
  );
  assertEquals([error.operation, error.status], ["upload", 507]);
});

Deno.test("Nextcloud storage reports the WebDAV status of a failed DELETE", async () => {
  const storage = createNextcloudFileStorage(
    config,
    () => Promise.resolve(new Response(null, { status: 403 })),
  );
  const error = await failure(() => storage.delete(photoPath));
  assertEquals([error.operation, error.status], ["delete", 403]);
});

Deno.test("Nextcloud storage omits status and the cause text on network failures", async () => {
  const error = await failure(() =>
    upload(() => Promise.reject(new Error("connect fixture-password")))
  );
  assertEquals([error.operation, error.status], ["directory", undefined]);
  assertEquals(error.message.includes("fixture-password"), false);
  assertEquals(error.cause, undefined);
});

Deno.test("Nextcloud storage uploads an issued certificate PDF under the configured root and verifies it", async () => {
  const calls: {
    url: string;
    method: string;
    contentType: string | null;
    ifNoneMatch: string | null;
  }[] = [];
  const storage = createNextcloudFileStorage(config, (input, init) => {
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      contentType: new Headers(init?.headers).get("content-type"),
      ifNoneMatch: new Headers(init?.headers).get("if-none-match"),
    });
    if (init?.method === "MKCOL") {
      return Promise.resolve(new Response(null, { status: 201 }));
    }
    if (init?.method === "PROPFIND") {
      const href = new URL(String(input)).pathname;
      return Promise.resolve(
        href.endsWith(".pdf")
          ? fileEvidence(href, "application/pdf", 4)
          : collectionEvidence(href),
      );
    }
    return Promise.resolve(new Response(null, { status: 201 }));
  });
  await storage.upload(
    "certificados/ultrasonido-industrial-scan-a/2026/ECCIA-UT1-0A1B2C3D.pdf",
    new Uint8Array([0x25, 0x50, 0x44, 0x46]),
    "application/pdf",
  );
  const put = calls.find((call) => call.method === "PUT");
  assertEquals(
    put?.url,
    "https://cloud.example.invalid/remote.php/dav/files/user/Littus%20Root/certificados/ultrasonido-industrial-scan-a/2026/ECCIA-UT1-0A1B2C3D.pdf",
  );
  assertEquals(put?.contentType, "application/pdf");
  assertEquals(put?.ifNoneMatch, null);
  assertEquals(calls.filter((call) => call.method === "MKCOL").length, 4);
});

Deno.test("Nextcloud conditional upload creates once and maps 412 to conflict", async () => {
  let putStatus = 201;
  const puts: Headers[] = [];
  const storage = createNextcloudFileStorage(config, (input, init) => {
    if (init?.method === "MKCOL") {
      return Promise.resolve(new Response(null, { status: 201 }));
    }
    if (init?.method === "PUT") {
      puts.push(new Headers(init.headers));
      return Promise.resolve(new Response(null, { status: putStatus }));
    }
    if (init?.method === "PROPFIND") {
      return Promise.resolve(
        fileEvidence(new URL(String(input)).pathname, "application/pdf", 3),
      );
    }
    throw new Error(`Unexpected method ${init?.method}`);
  });
  const bytes = new Uint8Array([1, 2, 3]);
  assertEquals(
    await storage.uploadIfAbsent!(
      "plantillas/scan-a.pdf",
      bytes,
      "application/pdf",
    ),
    true,
  );
  assertEquals(puts[0].get("if-none-match"), "*");
  putStatus = 412;
  assertEquals(
    await storage.uploadIfAbsent!(
      "plantillas/scan-a.pdf",
      bytes,
      "application/pdf",
    ),
    false,
  );
  assertEquals(puts.length, 2);
  assertEquals(puts[1].get("if-none-match"), "*");
});

Deno.test("Nextcloud storage reads an event template with Basic auth", async () => {
  const calls: { url: string; method: string; authorization: string | null }[] =
    [];
  const storage = createNextcloudFileStorage(config, (input, init) => {
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      authorization: new Headers(init?.headers).get("authorization"),
    });
    return Promise.resolve(
      new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
    );
  });
  assertEquals(
    await storage.read("plantillas/ultrasonido-industrial-scan-a.pdf"),
    new Uint8Array([1, 2, 3]),
  );
  assertEquals(calls, [{
    url:
      "https://cloud.example.invalid/remote.php/dav/files/user/Littus%20Root/plantillas/ultrasonido-industrial-scan-a.pdf",
    method: "GET",
    authorization: `Basic ${btoa("fixture-user:fixture-password")}`,
  }]);
});

Deno.test("Nextcloud storage reports a failed read by status and drops the cause text on network failures", async () => {
  const missing = createNextcloudFileStorage(
    config,
    () => Promise.resolve(new Response(null, { status: 404 })),
  );
  const notFound = await assertRejects(
    () => missing.read("plantillas/scan-a.pdf"),
    FileStorageUnavailableError,
  );
  assertEquals([notFound.operation, notFound.status], ["read", 404]);
  const offline = createNextcloudFileStorage(
    config,
    () =>
      Promise.reject(
        new Error("https://cloud.example.invalid fixture-password"),
      ),
  );
  const unreachable = await assertRejects(
    () => offline.read("plantillas/scan-a.pdf"),
    FileStorageUnavailableError,
  );
  assertEquals([unreachable.operation, unreachable.status], [
    "read",
    undefined,
  ]);
  assertEquals(unreachable.message.includes("fixture-password"), false);
});

Deno.test("Nextcloud storage accepts only the certificate and template file layouts", async () => {
  const storage = createNextcloudFileStorage(
    config,
    () => Promise.resolve(new Response(null, { status: 500 })),
  );
  for (
    const path of [
      "certificados/scan-a/2026/evil.pdf",
      "certificados/scan-a/2026/eccia-ut1-0a1b2c3d.pdf",
      "certificados/scan-a/26/ECCIA-UT1-0A1B2C3D.pdf",
      "certificados/scan-a/2026/ECCIA-UT1-0A1B2C3D.pdf/extra",
      "certificados/scan-a/ECCIA-UT1-0A1B2C3D.pdf",
      "otros/scan-a/2026/ECCIA-UT1-0A1B2C3D.pdf",
      "certificados/../2026/ECCIA-UT1-0A1B2C3D.pdf",
      "plantillas/scan-a/extra.pdf",
      "plantillas/../scan-a.pdf",
      "plantillas/scan a.pdf.exe",
      "plantillas/.pdf",
    ]
  ) {
    await assertRejects(() => storage.read(path), Error, "Unsafe WebDAV path");
  }
});

const EXISTS_URL =
  "https://cloud.example.invalid/remote.php/dav/files/user/Littus%20Root/plantillas/scan-a.pdf";
const EXISTS_HREF =
  "/remote.php/dav/files/user/Littus%20Root/plantillas/scan-a.pdf";

const existsStorage = (answer: () => Response | Promise<Response>) => {
  const calls: { url: string; method: string; depth: string | null }[] = [];
  const storage = createNextcloudFileStorage(config, (input, init) => {
    calls.push({
      url: String(input),
      method: init?.method ?? "GET",
      depth: new Headers(init?.headers).get("depth"),
    });
    return Promise.resolve(answer());
  });
  return { storage, calls };
};

Deno.test("Nextcloud storage reports an existing file with one Depth 0 PROPFIND", async () => {
  const { storage, calls } = existsStorage(() =>
    fileEvidence(EXISTS_HREF, "application/pdf", 10)
  );
  assertEquals(await storage.exists("plantillas/scan-a.pdf"), true);
  assertEquals(calls, [{ url: EXISTS_URL, method: "PROPFIND", depth: "0" }]);
});

Deno.test("Nextcloud storage reports a missing file as false on 404", async () => {
  const { storage } = existsStorage(() => new Response(null, { status: 404 }));
  assertEquals(await storage.exists("plantillas/scan-a.pdf"), false);
});

Deno.test("Nextcloud storage does not guess when existence cannot be told", async () => {
  const failing = existsStorage(() => new Response(null, { status: 500 }));
  const error = await assertRejects(
    () => failing.storage.exists("plantillas/scan-a.pdf"),
    FileStorageUnavailableError,
  );
  assertEquals([error.operation, error.status], ["read", 500]);

  const collection = existsStorage(() => collectionEvidence(EXISTS_HREF));
  await assertRejects(
    () => collection.storage.exists("plantillas/scan-a.pdf"),
    FileStorageUnavailableError,
  );

  const mismatched = existsStorage(() =>
    fileEvidence(
      "/remote.php/dav/files/user/Littus%20Root/plantillas/other.pdf",
      "application/pdf",
      10,
    )
  );
  await assertRejects(
    () => mismatched.storage.exists("plantillas/scan-a.pdf"),
    FileStorageUnavailableError,
  );

  const offline = createNextcloudFileStorage(
    config,
    () =>
      Promise.reject(new Error("https://user:secret@cloud.example.invalid")),
  );
  const network = await assertRejects(
    () => offline.exists("plantillas/scan-a.pdf"),
    FileStorageUnavailableError,
  );
  assertEquals([network.operation, network.status], ["read", undefined]);
  assertEquals(network.message.includes("secret"), false);
});

Deno.test("Nextcloud storage checks existence only for safe paths", async () => {
  const { storage, calls } = existsStorage(() =>
    new Response(null, { status: 404 })
  );
  await assertRejects(
    () => storage.exists("../plantillas/scan-a.pdf"),
    Error,
    "Unsafe WebDAV path",
  );
  assertEquals(calls.length, 0);
});
