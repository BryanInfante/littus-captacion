import { assertEquals, assertRejects } from "../dev_deps.ts";
import { createNextcloudFileStorage } from "../../_shared/adapters/nextcloud/fileStorage.ts";

const config = {
  webdavUrl: "https://cloud.example.invalid/remote.php/dav/files/user",
  username: "fixture-user",
  appPassword: "fixture-password",
  rootDirectory: "Littus Root",
};

Deno.test("Nextcloud FileReader reads only validated certificate signature paths", async () => {
  const calls: {
    url: string;
    method: string;
    authorization: string | null;
  }[] = [];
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
    await storage.read("firmas/ana-perez.png"),
    new Uint8Array([1, 2, 3]),
  );
  assertEquals(calls, [{
    url:
      "https://cloud.example.invalid/remote.php/dav/files/user/Littus%20Root/firmas/ana-perez.png",
    method: "GET",
    authorization: `Basic ${btoa("fixture-user:fixture-password")}`,
  }]);
});

Deno.test("signature path validation is read-only and does not widen uploads", async () => {
  const calls: string[] = [];
  const storage = createNextcloudFileStorage(config, (input, init) => {
    calls.push(`${init?.method}:${String(input)}`);
    return Promise.resolve(new Response(null, { status: 200 }));
  });
  for (
    const path of [
      "firmas/../ana.png",
      "firmas/ana.jpg",
      "firmas/a.b.png",
      "firmas/ana-perez.png/extra",
    ]
  ) {
    await assertRejects(() => storage.read(path), Error, "Unsafe WebDAV path");
  }
  await assertRejects(
    () =>
      storage.upload("firmas/ana-perez.png", new Uint8Array([1]), "image/png"),
    Error,
    "Unsafe WebDAV path",
  );
  assertEquals(calls.length, 0);
});
