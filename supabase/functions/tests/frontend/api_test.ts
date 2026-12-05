import { assertEquals, assertRejects } from "../dev_deps.ts";
import {
  CatalogUnavailableError,
  type ClaimError,
  createApiClient,
  type RegistrationError,
} from "../../../../public/js/core/api.js";
import {
  SUPABASE_PUBLISHABLE_KEY,
  SUPABASE_URL,
} from "../../../../public/js/core/config.js";

type Call = { url: URL; init: RequestInit | undefined };

const recordingFetch = (respond: () => Response | Promise<Response>) => {
  const calls: Call[] = [];
  const fetchFn = (input: string, init?: RequestInit): Promise<Response> => {
    calls.push({ url: new URL(input), init });
    return Promise.resolve(respond());
  };
  return { calls, fetchFn };
};

const CATALOG_ROW = {
  masterclass_codigo: "webinar-scan-a",
  event_title: "Webinar de ultrasonido",
  tipo: "webinar",
  resumen: "Un párrafo.",
  fecha_texto: "5 de noviembre de 2026",
  fecha_evento: "2026-11-05",
  duracion: "2 horas",
  inscripcion_abre_en: "2026-10-01T00:00:00+00:00",
  inscripcion_cierra_en: null,
  requiere_ficha_inspector: false,
};

Deno.test("fetchPublicEvent reads one row of the catalog view with the publishable key", async () => {
  const { calls, fetchFn } = recordingFetch(() => Response.json([CATALOG_ROW]));
  const event = await createApiClient(fetchFn).fetchPublicEvent(
    "webinar-scan-a",
  );

  assertEquals(event, {
    code: "webinar-scan-a",
    title: "Webinar de ultrasonido",
    type: "webinar",
    summary: "Un párrafo.",
    dateText: "5 de noviembre de 2026",
    date: "2026-11-05",
    duration: "2 horas",
    registrationOpensAt: new Date("2026-10-01T00:00:00Z"),
    registrationClosesAt: null,
    requiresInspectorProfile: false,
  });
  assertEquals(calls.length, 1);
  const [{ url, init }] = calls;
  assertEquals(
    `${url.origin}${url.pathname}`,
    `${SUPABASE_URL}/rest/v1/eccia_eventos_publicos`,
  );
  assertEquals(url.searchParams.get("masterclass_codigo"), "eq.webinar-scan-a");
  assertEquals(
    url.searchParams.get("select"),
    "masterclass_codigo,event_title,tipo,resumen,fecha_texto,fecha_evento,duracion,inscripcion_abre_en,inscripcion_cierra_en,requiere_ficha_inspector",
  );
  const headers = new Headers(init?.headers);
  assertEquals(headers.get("apikey"), SUPABASE_PUBLISHABLE_KEY);
  assertEquals(headers.get("authorization"), null);
  assertEquals(init?.method ?? "GET", "GET");
});

Deno.test("fetchPublicEvent encodes the code as a single eq filter value", async () => {
  const { calls, fetchFn } = recordingFetch(() => Response.json([]));
  await createApiClient(fetchFn).fetchPublicEvent("a&select=*,b");
  assertEquals(
    calls[0].url.searchParams.get("masterclass_codigo"),
    "eq.a&select=*,b",
  );
  assertEquals(calls[0].url.searchParams.getAll("select").length, 1);
});

Deno.test("fetchPublicEvent returns null when the catalog has no such active event", async () => {
  const { fetchFn } = recordingFetch(() => Response.json([]));
  assertEquals(
    await createApiClient(fetchFn).fetchPublicEvent("no-existe"),
    null,
  );
});

Deno.test("fetchPublicEvent keeps nullable catalog fields as null", async () => {
  const { fetchFn } = recordingFetch(() =>
    Response.json([{
      ...CATALOG_ROW,
      tipo: null,
      resumen: null,
      fecha_texto: null,
      fecha_evento: null,
      duracion: null,
      inscripcion_abre_en: null,
      requiere_ficha_inspector: true,
    }])
  );
  const event = await createApiClient(fetchFn).fetchPublicEvent(
    "webinar-scan-a",
  );
  assertEquals(event?.type, null);
  assertEquals(event?.summary, null);
  assertEquals(event?.registrationOpensAt, null);
  assertEquals(event?.requiresInspectorProfile, true);
});

Deno.test("fetchPublicEvent rejects a malformed inspector-profile flag", async () => {
  const { fetchFn } = recordingFetch(() =>
    Response.json([{ ...CATALOG_ROW, requiere_ficha_inspector: "true" }])
  );
  await assertRejects(
    () => createApiClient(fetchFn).fetchPublicEvent("webinar-scan-a"),
    CatalogUnavailableError,
  );
});

Deno.test("fetchPublicEvent fails closed on transport, status and shape errors", async (t) => {
  const failures: [string, () => Response | Promise<Response>][] = [
    ["network failure", () => Promise.reject(new TypeError("offline"))],
    ["server error", () => new Response("boom", { status: 503 })],
    [
      "permission denied",
      () => Response.json({ code: "42501" }, { status: 401 }),
    ],
    ["invalid JSON", () => new Response("<html>", { status: 200 })],
    ["object instead of rows", () => Response.json({ rows: [] })],
    ["two rows for one key", () => Response.json([CATALOG_ROW, CATALOG_ROW])],
    ["unknown type", () => Response.json([{ ...CATALOG_ROW, tipo: "taller" }])],
    [
      "missing title",
      () => Response.json([{ ...CATALOG_ROW, event_title: undefined }]),
    ],
    [
      "bad timestamp",
      () => Response.json([{ ...CATALOG_ROW, inscripcion_abre_en: "ayer" }]),
    ],
    [
      "another event",
      () => Response.json([{ ...CATALOG_ROW, masterclass_codigo: "otro" }]),
    ],
  ];
  for (const [name, respond] of failures) {
    await t.step(name, async () => {
      const { fetchFn } = recordingFetch(respond);
      await assertRejects(
        () => createApiClient(fetchFn).fetchPublicEvent("webinar-scan-a"),
        CatalogUnavailableError,
      );
    });
  }
});

const REGISTRATION = {
  eventCode: "webinar-scan-a",
  name: "Ana Pérez",
  email: "ana@example.com",
  marketingConsent: true,
  challengeToken: "token-1",
};

Deno.test("register posts the registration contract to public-api", async () => {
  const { calls, fetchFn } = recordingFetch(() =>
    Response.json({ id: "1", event_code: "webinar-scan-a" }, { status: 201 })
  );
  const result = await createApiClient(fetchFn).register(REGISTRATION);

  assertEquals(result, { ok: true });
  const [{ url, init }] = calls;
  assertEquals(
    url.href,
    `${SUPABASE_URL}/functions/v1/public-api/registrations`,
  );
  assertEquals(init?.method, "POST");
  const headers = new Headers(init?.headers);
  assertEquals(headers.get("content-type"), "application/json");
  // CORS on public-api allows only content-type, apikey and authorization;
  // the function does not verify a JWT, so no key travels with the request.
  assertEquals(headers.get("apikey"), null);
  assertEquals(headers.get("authorization"), null);
  assertEquals(JSON.parse(String(init?.body)), {
    event_code: "webinar-scan-a",
    nombre: "Ana Pérez",
    correo: "ana@example.com",
    marketing_consent: true,
    challenge_token: "token-1",
  });
});

Deno.test("register sends inspector details as multipart without a content type header", async () => {
  const { calls, fetchFn } = recordingFetch(() =>
    Response.json({ id: "1" }, { status: 201 })
  );
  const photo = new File([new Uint8Array([0xff, 0xd8, 0xff])], "foto.jpg", {
    type: "image/jpeg",
  });
  const result = await createApiClient(fetchFn).register({
    ...REGISTRATION,
    inspectorProfile: {
      nombres: "Ana",
      apellidos: "Pérez",
      documento: "ABC12345",
      pais: "Ecuador",
      celular: "+51987654321",
      experienciaAnios: 8,
      empleadorDeclarado: "Empresa",
      sinEmpleador: false,
      consentimientoDatos: true,
      foto: photo,
    },
  });
  assertEquals(result, { ok: true });
  const [{ init }] = calls;
  const headers = new Headers(init?.headers);
  assertEquals(headers.get("content-type"), null);
  assertEquals(init?.body instanceof FormData, true);
  const body = init?.body as FormData;
  assertEquals(
    Object.fromEntries(
      [...body.entries()].filter(([key]) => key !== "foto"),
    ),
    {
      event_code: "webinar-scan-a",
      correo: "ana@example.com",
      challenge_token: "token-1",
      marketing_consent: "true",
      nombres: "Ana",
      apellidos: "Pérez",
      documento: "ABC12345",
      pais: "Ecuador",
      celular: "+51987654321",
      experiencia_anios: "8",
      empleador_declarado: "Empresa",
      sin_empleador: "false",
      consentimiento_datos: "true",
    },
  );
  const uploaded = body.get("foto") as File;
  assertEquals([uploaded.name, uploaded.type, uploaded.size], [
    photo.name,
    photo.type,
    photo.size,
  ]);
});

Deno.test("register maps each documented error to a typed result", async (t) => {
  const cases: [number, string, RegistrationError][] = [
    [400, "INVALID_INPUT", "INVALID_INPUT"],
    [403, "CHALLENGE_FAILED", "CHALLENGE_FAILED"],
    [404, "EVENT_NOT_FOUND", "EVENT_NOT_FOUND"],
    [409, "ALREADY_REGISTERED", "ALREADY_REGISTERED"],
    [409, "REGISTRATION_CLOSED", "REGISTRATION_CLOSED"],
    [400, "INSPECTOR_PROFILE_REQUIRED", "INSPECTOR_PROFILE_REQUIRED"],
    [400, "INSPECTOR_PROFILE_UNEXPECTED", "INSPECTOR_PROFILE_UNEXPECTED"],
    [409, "INSPECTOR_PROFILE_IN_PROGRESS", "INSPECTOR_PROFILE_IN_PROGRESS"],
    [413, "PAYLOAD_TOO_LARGE", "PAYLOAD_TOO_LARGE"],
    [502, "PHOTO_UPLOAD_FAILED", "PHOTO_UPLOAD_FAILED"],
    [500, "INTERNAL_ERROR", "INTERNAL_ERROR"],
  ];
  for (const [status, code, expected] of cases) {
    await t.step(`${status} ${code}`, async () => {
      const { fetchFn } = recordingFetch(() =>
        Response.json({ error: code }, { status })
      );
      assertEquals(await createApiClient(fetchFn).register(REGISTRATION), {
        ok: false,
        error: expected,
        retryAfterSeconds: null,
      });
    });
  }
});

Deno.test("register reads the retry wait of a rate-limited request", async (t) => {
  const cases: [string | null, number | null][] = [
    ["43", 43],
    ["3600", 3600],
    [null, null],
    ["0", null],
    ["-5", null],
    ["soon", null],
    ["Wed, 21 Oct 2026 07:28:00 GMT", null],
  ];
  for (const [header, expected] of cases) {
    await t.step(`retry-after ${header}`, async () => {
      const headers = new Headers();
      if (header !== null) headers.set("retry-after", header);
      const { fetchFn } = recordingFetch(() =>
        Response.json({ error: "RATE_LIMITED" }, { status: 429, headers })
      );
      assertEquals(await createApiClient(fetchFn).register(REGISTRATION), {
        ok: false,
        error: "RATE_LIMITED",
        retryAfterSeconds: expected,
      });
    });
  }
});

Deno.test("register classifies responses outside the contract", async (t) => {
  const cases: [
    string,
    () => Response | Promise<Response>,
    RegistrationError,
  ][] = [
    [
      "network failure",
      () => Promise.reject(new TypeError("offline")),
      "NETWORK_ERROR",
    ],
    [
      "gateway error without body",
      () => new Response("", { status: 502 }),
      "INTERNAL_ERROR",
    ],
    [
      "429 without body",
      () => new Response("", { status: 429 }),
      "RATE_LIMITED",
    ],
    [
      "unknown code",
      () => Response.json({ error: "NOPE" }, { status: 400 }),
      "UNEXPECTED_RESPONSE",
    ],
    [
      "code with the wrong status",
      () => Response.json({ error: "ALREADY_REGISTERED" }, { status: 400 }),
      "UNEXPECTED_RESPONSE",
    ],
    [
      "gateway 401",
      () => Response.json({ msg: "unauthorized" }, { status: 401 }),
      "UNEXPECTED_RESPONSE",
    ],
    [
      "success with another status",
      () => Response.json({ id: "1" }, { status: 200 }),
      "UNEXPECTED_RESPONSE",
    ],
  ];
  for (const [name, respond, expected] of cases) {
    await t.step(name, async () => {
      const { fetchFn } = recordingFetch(respond);
      assertEquals(await createApiClient(fetchFn).register(REGISTRATION), {
        ok: false,
        error: expected,
        retryAfterSeconds: null,
      });
    });
  }
});

const CLAIM = {
  eventCode: "webinar-scan-a",
  name: "Ana María Pérez",
  email: "ana@example.com",
  challengeToken: "token-1",
};

const CLAIM_BODY = {
  status: "issued",
  codigo_certificado: "UT1-0123ABCD",
  validation_url:
    "https://site.example/validar-certificado.html?code=UT1-0123ABCD",
  certificate_url:
    `${SUPABASE_URL}/functions/v1/download-certificate?code=UT1-0123ABCD`,
};

Deno.test("claimCertificate posts the claim contract to the certificates group", async () => {
  const { calls, fetchFn } = recordingFetch(() => Response.json(CLAIM_BODY));
  const result = await createApiClient(fetchFn).claimCertificate(CLAIM);

  assertEquals(result, {
    ok: true,
    status: "issued",
    code: "UT1-0123ABCD",
    validationUrl: CLAIM_BODY.validation_url,
    certificateUrl: CLAIM_BODY.certificate_url,
  });
  assertEquals(calls.length, 1);
  const [{ url, init }] = calls;
  assertEquals(url.href, `${SUPABASE_URL}/functions/v1/certificates/claims`);
  assertEquals(init?.method, "POST");
  const headers = new Headers(init?.headers);
  assertEquals(headers.get("content-type"), "application/json");
  // Same CORS and JWT posture as public-api: no key travels with the request.
  assertEquals(headers.get("apikey"), null);
  assertEquals(headers.get("authorization"), null);
  assertEquals(JSON.parse(String(init?.body)), {
    event_code: "webinar-scan-a",
    nombre_completo: "Ana María Pérez",
    correo: "ana@example.com",
    challenge_token: "token-1",
  });
});

Deno.test("claimCertificate accepts every documented status", async (t) => {
  for (
    const status of [
      "issued",
      "already_issued",
      "pending",
      "issued_email_delayed",
    ]
  ) {
    await t.step(status, async () => {
      const { fetchFn } = recordingFetch(() =>
        Response.json({ ...CLAIM_BODY, status })
      );
      const result = await createApiClient(fetchFn).claimCertificate(CLAIM);
      assertEquals(result.ok ? result.status : null, status);
    });
  }
});

Deno.test("claimCertificate allows a null download only for an already issued certificate", async () => {
  const body = { ...CLAIM_BODY, certificate_url: null };
  const issued = await createApiClient(
    recordingFetch(() => Response.json({ ...body, status: "already_issued" }))
      .fetchFn,
  ).claimCertificate(CLAIM);
  assertEquals(issued, {
    ok: true,
    status: "already_issued",
    code: "UT1-0123ABCD",
    validationUrl: CLAIM_BODY.validation_url,
    certificateUrl: null,
  });
  const other = await createApiClient(
    recordingFetch(() => Response.json({ ...body, status: "issued" })).fetchFn,
  ).claimCertificate(CLAIM);
  assertEquals(other, {
    ok: false,
    error: "UNEXPECTED_RESPONSE",
    retryAfterSeconds: null,
  });
});

Deno.test("claimCertificate rejects a malformed success body", async (t) => {
  const bodies: [string, unknown][] = [
    ["unknown status", { ...CLAIM_BODY, status: "done" }],
    ["missing code", { ...CLAIM_BODY, codigo_certificado: undefined }],
    ["empty code", { ...CLAIM_BODY, codigo_certificado: "" }],
    ["relative validation url", { ...CLAIM_BODY, validation_url: "/validar" }],
    [
      "script validation url",
      { ...CLAIM_BODY, validation_url: "javascript:alert(1)" },
    ],
    ["numeric download url", { ...CLAIM_BODY, certificate_url: 5 }],
    ["not an object", ["issued"]],
  ];
  for (const [name, body] of bodies) {
    await t.step(name, async () => {
      const { fetchFn } = recordingFetch(() => Response.json(body));
      assertEquals(await createApiClient(fetchFn).claimCertificate(CLAIM), {
        ok: false,
        error: "UNEXPECTED_RESPONSE",
        retryAfterSeconds: null,
      });
    });
  }
});

Deno.test("claimCertificate maps each documented error to a typed result", async (t) => {
  const cases: [string, number][] = [
    ["INVALID_INPUT", 400],
    ["CHALLENGE_FAILED", 403],
    ["NOT_REGISTERED", 403],
    ["EVENT_NOT_FOUND", 404],
    ["CERTIFICATE_NOT_OFFERED", 409],
    ["RATE_LIMITED", 429],
    ["INTERNAL_ERROR", 500],
    ["CERTIFICATE_GENERATION_FAILED", 502],
  ];
  for (const [code, status] of cases) {
    await t.step(code, async () => {
      const { fetchFn } = recordingFetch(() =>
        Response.json({ error: code }, { status })
      );
      assertEquals(await createApiClient(fetchFn).claimCertificate(CLAIM), {
        ok: false,
        error: code as ClaimError,
        retryAfterSeconds: null,
      });
    });
  }
});

Deno.test("claimCertificate reads retry-after only for a rate-limited claim", async () => {
  const limited = recordingFetch(() =>
    Response.json({ error: "RATE_LIMITED" }, {
      status: 429,
      headers: { "retry-after": "90" },
    })
  );
  assertEquals(
    await createApiClient(limited.fetchFn).claimCertificate(CLAIM),
    { ok: false, error: "RATE_LIMITED", retryAfterSeconds: 90 },
  );
  const other = recordingFetch(() =>
    Response.json({ error: "NOT_REGISTERED" }, {
      status: 403,
      headers: { "retry-after": "90" },
    })
  );
  assertEquals(
    await createApiClient(other.fetchFn).claimCertificate(CLAIM),
    { ok: false, error: "NOT_REGISTERED", retryAfterSeconds: null },
  );
});

Deno.test("claimCertificate classifies responses outside the contract", async (t) => {
  const cases: [string, () => Response | Promise<Response>, ClaimError][] = [
    [
      "network failure",
      () => Promise.reject(new TypeError("offline")),
      "NETWORK_ERROR",
    ],
    [
      "gateway error",
      () => new Response("", { status: 502 }),
      "INTERNAL_ERROR",
    ],
    [
      "code with the wrong status",
      () => Response.json({ error: "NOT_REGISTERED" }, { status: 400 }),
      "UNEXPECTED_RESPONSE",
    ],
    [
      "registration-only code",
      () => Response.json({ error: "ALREADY_REGISTERED" }, { status: 409 }),
      "UNEXPECTED_RESPONSE",
    ],
    [
      "body that is not json",
      () => new Response("ok", { status: 200 }),
      "UNEXPECTED_RESPONSE",
    ],
  ];
  for (const [name, respond, error] of cases) {
    await t.step(name, async () => {
      const { fetchFn } = recordingFetch(respond);
      const result = await createApiClient(fetchFn).claimCertificate(CLAIM);
      assertEquals(result.ok, false);
      assertEquals(!result.ok && result.error, error);
    });
  }
});

Deno.test("register keeps ignoring error codes that belong to claims", async () => {
  const { fetchFn } = recordingFetch(() =>
    Response.json({ error: "NOT_REGISTERED" }, { status: 403 })
  );
  assertEquals(await createApiClient(fetchFn).register(REGISTRATION), {
    ok: false,
    error: "UNEXPECTED_RESPONSE",
    retryAfterSeconds: null,
  });
});
