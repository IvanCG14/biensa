// node --experimental-strip-types --test tests/session.test.ts
import test from "node:test";
import assert from "node:assert/strict";
import { cookieMaxAge, jwtExp, sameOrigin } from "../src/lib/server/session.ts";

const b64u = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url");
const jwt = (p: object) => `${b64u({ alg: "HS256" })}.${b64u(p)}.sig`;

test("sameOrigin: mismo host", () => assert.equal(sameOrigin("https://localhost", "localhost"), true));
test("sameOrigin: host distinto", () => assert.equal(sameOrigin("https://evil.example", "localhost"), false));
test("sameOrigin: sin Origin => rechazado", () => assert.equal(sameOrigin(null, "localhost"), false));
test("sameOrigin: Origin basura", () => assert.equal(sameOrigin("no-es-url", "localhost"), false));
test("jwtExp lee exp", () => assert.equal(jwtExp(jwt({ exp: 1800000000 })), 1800000000));
test("jwtExp tolera tokens inválidos", () => { assert.equal(jwtExp("x"), null); assert.equal(jwtExp(jwt({})), null); });
test("cookieMaxAge sigue exp del refresh", () => assert.equal(cookieMaxAge(jwt({ exp: 1000 + 604800 }), 1000), 604800));
test("cookieMaxAge nunca negativo", () => assert.equal(cookieMaxAge(jwt({ exp: 10 }), 1000), 0));
test("cookieMaxAge sin exp => 7 días", () => assert.equal(cookieMaxAge("basura"), 7 * 86400));
